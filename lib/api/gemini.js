const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest';
const apiUrl = model => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

class GeminiError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.code = code;
  }
}

function getApiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError(503, 'Vercel 환경 변수 GEMINI_API_KEY에 Google AI Studio 키를 등록해 주세요.', 'KEY_MISSING');
  if (!/^[\x21-\x7e]+$/.test(key)) throw new GeminiError(503, 'GEMINI_API_KEY에 공백이나 지원되지 않는 문자가 있어요. AI Studio에서 키를 다시 복사해 등록해 주세요.', 'KEY_FORMAT');
  return key;
}

// Gemini가 혼잡(503·500·429)하면 시간이 남아 있을 때 예비 모델로 한 번 더 시도합니다.
async function generateGemini(options) {
  const started = Date.now();
  try {
    return await callGemini(MODEL, options);
  } catch (error) {
    const busy = error instanceof GeminiError && [429, 500, 503].includes(error.status);
    if (!busy || !FALLBACK_MODEL || FALLBACK_MODEL === MODEL || options.signal || Date.now() - started > 15_000) throw error;
    await new Promise(resolve => setTimeout(resolve, 1500));
    return callGemini(FALLBACK_MODEL, { ...options, timeoutMs: Math.max(20_000, 55_000 - (Date.now() - started)) });
  }
}

async function callGemini(model, { systemPrompt, userPrompt, userParts = [], temperature = 0.2, maxOutputTokens = 2048, json = false, signal, timeoutMs = 50_000 }) {
  const key = getApiKey();
  let response;
  try {
    response = await fetch(apiUrl(model), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }, ...userParts] }],
        generationConfig: {
          temperature,
          maxOutputTokens,
          ...(json ? { responseMimeType: 'application/json' } : {})
        }
      }),
      signal: signal || AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw new GeminiError(504, 'AI 응답 시간이 초과됐어요. 파일을 나누거나 다시 시도해 주세요.', 'TIMEOUT');
    }
    // Never relay the request URL or headers because they are secret-bearing.
    throw new GeminiError(502, 'Google AI Studio에 연결하지 못했어요. 서버 연결 상태를 확인해 주세요.', 'NETWORK');
  }

  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    let providerMessage = '';
    try { providerMessage = String(JSON.parse(raw)?.error?.message || '').slice(0, 260); } catch {}
    const code = response.status === 400 || response.status === 403
      ? 'KEY_OR_PROJECT'
      : response.status === 401 ? 'KEY_INVALID'
        : response.status === 429 ? 'QUOTA'
          : response.status >= 500 ? 'PROVIDER' : 'REQUEST';
    const message = response.status === 401
      ? 'Google AI Studio API 키가 유효하지 않아요. AI Studio에서 새 키를 발급해 Vercel의 GEMINI_API_KEY에 등록해 주세요.'
      : response.status === 403
        ? 'Google AI Studio 요청이 거부됐어요. 키가 생성된 Google 프로젝트와 API 사용 권한을 확인해 주세요.'
        : response.status === 429
          ? 'Google AI Studio 사용 한도에 도달했어요. 잠시 후 다시 시도해 주세요.'
          : response.status === 400
            ? 'Gemini 요청 형식이나 모델 설정을 확인해 주세요.'
            : 'Google AI Studio에서 응답을 받지 못했어요. 잠시 뒤 다시 시도해 주세요.';
    throw new GeminiError(response.status, providerMessage ? `${message} (${providerMessage})` : message, code);
  }

  let result;
  try { result = await response.json(); }
  catch { throw new GeminiError(502, 'Google AI Studio 응답을 읽지 못했어요.', 'BAD_RESPONSE'); }
  const candidate = result?.candidates?.[0];
  const text = candidate?.content?.parts?.map(part => part.text || '').join('') || '';
  if (!text.trim()) {
    const blockReason = result?.promptFeedback?.blockReason;
    const finishReason = candidate?.finishReason;
    if (blockReason) throw new GeminiError(422, '파일 내용이 AI 안전 필터에 걸려 분석할 수 없어요. 필요한 부분만 발췌한 파일로 다시 시도해 주세요.', `BLOCKED_${blockReason}`);
    if (finishReason === 'MAX_TOKENS') throw new GeminiError(502, 'AI 답변이 길이 제한으로 잘렸어요. 파일 일부만 추려 다시 시도해 주세요.', 'MAX_TOKENS');
    throw new GeminiError(502, 'Google AI Studio가 비어 있는 응답을 보냈어요. 다시 시도해 주세요.', 'EMPTY_RESPONSE');
  }
  return { text: text.trim(), finishReason: candidate?.finishReason || 'STOP', model };
}

module.exports = { generateGemini, GeminiError, MODEL };
