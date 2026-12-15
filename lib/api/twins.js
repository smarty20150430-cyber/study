// 쌍둥이 문제: 교사용 생성·검토·승인 API와 학생용 공개·채점 API
const crypto = require('node:crypto');
const { json, body, db, dbError, verifySession, rateLimit } = require('./_lib');
const { generateGemini, GeminiError } = require('./gemini');

const newId = () => crypto.randomBytes(12).toString('hex');
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

function parseJson(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/^﻿/, '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const tryParse = value => { try { return JSON.parse(value); } catch { try { return JSON.parse(value.replace(/,\s*([}\]])/g, '$1')); } catch { return null; } } };
  return tryParse(cleaned) || tryParse(cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1));
}

// 학생 답과 정답 비교: 공백·전각·유니코드 마이너스·'x=' 접두어 차이를 무시합니다.
function normalizeAnswer(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[−–—]/g, '-').replace(/\s+/g, '').replace(/[.。]$/, '')
    .replace(/^[a-z]=/, '');
}
function sameAnswer(a, b) {
  const x = normalizeAnswer(a), y = normalizeAnswer(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const toNum = v => { const f = v.match(/^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/); return f ? Number(f[1]) / Number(f[2]) : Number(v); };
  const nx = toNum(x), ny = toNum(y);
  if (Number.isFinite(nx) && Number.isFinite(ny)) return Math.abs(nx - ny) < 1e-9;
  // 여러 답(쉼표 구분)은 순서 무관 비교
  const split = v => v.split(/[,，]/).filter(Boolean).sort().join(',');
  return split(x) === split(y);
}

function requireTeacher(req, res) {
  const session = verifySession(req);
  if (!session) { json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' }); return null; }
  return session;
}

function handleError(res, error, fallback) {
  if (error instanceof GeminiError) return json(res, error.status || 502, { error: error.message, code: error.code });
  if (error.message === 'SUPABASE_NOT_CONFIGURED' || error.status) return dbError(res, error);
  console.error(`Twin API error: ${error.name || 'Error'} ${String(error.message || '').slice(0, 160)}`);
  return json(res, 502, { error: fallback });
}

async function refreshCount(originalId) {
  const rows = await db(`twin_problems?original_id=eq.${encodeURIComponent(originalId)}&select=id,status`);
  const approved = rows.filter(row => row.status === 'approved').length;
  await db(`original_problems?id=eq.${encodeURIComponent(originalId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ twin_count: rows.length, is_approved: approved > 0 })
  });
  return { total: rows.length, approved, pending: rows.length - approved };
}

// GET /api/teacher/problems — 저장된 원본 문제와 쌍둥이 현황
async function listProblems(req, res) {
  if (!requireTeacher(req, res)) return;
  try {
    const [problems, twins] = await Promise.all([
      db('original_problems?select=id,unit,question,answer,difficulty,variable_rule,solution_steps,source_name,source_number,created_at&order=created_at.asc&limit=200'),
      db('twin_problems?select=original_id,status&limit=5000')
    ]);
    const counts = {};
    for (const twin of twins || []) {
      const entry = counts[twin.original_id] || (counts[twin.original_id] = { approved: 0, pending: 0 });
      entry[twin.status === 'approved' ? 'approved' : 'pending']++;
    }
    return json(res, 200, { problems: (problems || []).map(problem => ({ ...problem, twins: counts[problem.id] || { approved: 0, pending: 0 } })) });
  } catch (error) { return handleError(res, error, '문제 목록을 불러오지 못했어요.'); }
}

// POST /api/teacher/problems/twins — 한 원본 문제의 쌍둥이 목록
async function listTwins(req, res) {
  if (!requireTeacher(req, res)) return;
  let payload;
  try { payload = await body(req, 2000); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const problemId = String(payload.problemId || '');
  if (!ID_RE.test(problemId)) return json(res, 400, { error: '문제를 선택해 주세요.' });
  try {
    const [problems, twins] = await Promise.all([
      db(`original_problems?id=eq.${encodeURIComponent(problemId)}&select=*&limit=1`),
      db(`twin_problems?original_id=eq.${encodeURIComponent(problemId)}&select=*&order=created_at.asc`)
    ]);
    if (!problems?.[0]) return json(res, 404, { error: '원본 문제를 찾지 못했어요.' });
    return json(res, 200, { problem: problems[0], twins: twins || [] });
  } catch (error) { return handleError(res, error, '쌍둥이 문제를 불러오지 못했어요.'); }
}

// POST /api/teacher/problems/twins/generate — Gemini로 생성 후 독립 풀이로 정답 검증
async function generateTwins(req, res) {
  if (!requireTeacher(req, res)) return;
  if (!process.env.GEMINI_API_KEY) return json(res, 503, { error: 'Vercel 환경 변수 GEMINI_API_KEY를 등록해 주세요.' });
  let payload;
  try { payload = await body(req, 2000); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const problemId = String(payload.problemId || '');
  const count = Math.min(5, Math.max(1, Number.parseInt(payload.count, 10) || 3));
  const replace = payload.replace !== false;
  if (!ID_RE.test(problemId)) return json(res, 400, { error: '문제를 선택해 주세요.' });
  const started = Date.now();
  try {
    if (!(await rateLimit('twin-generate', req, 10, 60))) return json(res, 429, { error: '쌍둥이 생성은 1분에 10번까지 가능해요.' });
    const rows = await db(`original_problems?id=eq.${encodeURIComponent(problemId)}&select=*&limit=1`);
    const original = rows?.[0];
    if (!original) return json(res, 404, { error: '원본 문제를 찾지 못했어요.' });

    const generated = await generateGemini({
      systemPrompt: '당신은 한국 고등학교 수학 교사를 돕는 출제 도우미입니다. 원본 문제와 풀이 구조·개념·난이도·문장 형식이 같고 숫자(계수, 원소, 상수 등)만 바꾼 "쌍둥이 문제"를 만듭니다. 원본이 (1)(2)처럼 소문항으로 되어 있으면 같은 수의 소문항을 유지합니다. 답이 깔끔하게(정수·간단한 분수 등) 나오도록 숫자를 고르고, 원본과 똑같은 숫자 조합은 쓰지 않습니다. 그림이 필요한 문제는 그림 없이도 풀 수 있게 조건을 글로 씁니다. 수식은 x^2, |x|, √, ≤ 같은 일반 텍스트 표기로 씁니다. 각 문제의 정답은 직접 계산해 확인한 뒤 씁니다. 소문항이 여러 개면 정답을 "(1) … (2) …" 형식으로 씁니다. JSON만 출력합니다.',
      userPrompt: `원본 문제(단원: ${original.unit}, 난이도: ${original.difficulty}):\n${original.question}\n\n원본 정답: ${original.answer}\n원본 풀이 단계:\n${(original.solution_steps || []).join('\n')}\n숫자 바꾸기 조건: ${original.variable_rule || '원본과 같은 풀이 구조가 유지되는 범위'}\n\n쌍둥이 문제 ${count}개를 만드세요. 형식:\n{"twins":[{"question":"문제 전문","answer":"최종 정답","solution_steps":["1단계 개념/방향","2단계 식 세우기","3단계 계산 일부","4단계 최종 계산"]}]}`,
      temperature: 0.7,
      maxOutputTokens: 4096,
      json: true,
      timeoutMs: 30_000
    });
    const parsed = parseJson(generated.text);
    const items = (Array.isArray(parsed?.twins) ? parsed.twins : [])
      .map(item => ({
        question: String(item?.question || '').trim().slice(0, 2200),
        answer: String(item?.answer || '').trim().slice(0, 500),
        solution_steps: Array.isArray(item?.solution_steps) ? item.solution_steps.slice(0, 8).map(step => String(step).slice(0, 600)) : []
      }))
      .filter(item => item.question && item.answer && normalizeAnswer(item.question) !== normalizeAnswer(original.question))
      .slice(0, count);
    if (!items.length) return json(res, 502, { error: 'AI가 쌍둥이 문제를 만들지 못했어요. 다시 시도해 주세요.' });

    // 정답 검증: 다른 호출에서 문제만 주고 독립적으로 풀게 한 뒤 정답과 비교합니다.
    let checks = [];
    if (Date.now() - started < 32_000) {
      try {
        const verify = await generateGemini({
          systemPrompt: '당신은 꼼꼼한 수학 채점자입니다. 주어진 각 문제를 처음부터 직접 풀어 최종 답만 구합니다. 소문항이 여러 개면 "(1) … (2) …" 형식으로 씁니다. JSON만 출력합니다.',
          userPrompt: `다음 문제들을 풀고 {"answers":["...", ...]} 형식으로 순서대로 답하세요.\n\n${items.map((item, index) => `[${index + 1}] ${item.question}`).join('\n\n')}`,
          temperature: 0,
          maxOutputTokens: 1500,
          json: true,
          signal: AbortSignal.timeout(Math.max(8_000, 52_000 - (Date.now() - started)))
        });
        checks = parseJson(verify.text)?.answers || [];
      } catch (error) {
        console.error(`Twin verify skipped: ${error.code || error.name}`);
      }
    }

    const records = items.map((item, index) => {
      const solved = checks[index] !== undefined ? String(checks[index]).slice(0, 300) : '';
      const verified = solved ? sameAnswer(solved, item.answer) : false;
      return {
        id: newId(),
        original_id: original.id,
        unit: original.unit,
        difficulty: original.difficulty,
        question: item.question,
        answer: item.answer,
        solution_steps: item.solution_steps,
        verified,
        verify_note: !solved ? '자동 검증을 하지 못했어요. 정답을 직접 확인해 주세요.' : verified ? '독립 풀이 결과와 정답이 일치해요.' : `독립 풀이 결과(${solved})가 정답과 달라요. 꼭 확인해 주세요.`,
        status: 'pending'
      };
    });

    if (replace) await db(`twin_problems?original_id=eq.${encodeURIComponent(original.id)}&status=eq.pending`, { method: 'DELETE' });
    const saved = await db('twin_problems', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(records) });
    const counts = await refreshCount(original.id);
    const twins = await db(`twin_problems?original_id=eq.${encodeURIComponent(original.id)}&select=*&order=created_at.asc`);
    return json(res, 201, { created: saved?.length || records.length, counts, twins });
  } catch (error) { return handleError(res, error, '쌍둥이 문제를 만들지 못했어요.'); }
}

// POST /api/teacher/problems/twins/review — 수정·승인·승인취소·삭제
async function reviewTwins(req, res) {
  if (!requireTeacher(req, res)) return;
  let payload;
  try { payload = await body(req, 60_000); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const problemId = String(payload.problemId || '');
  const action = ['approve', 'unapprove', 'delete', 'save'].includes(payload.action) ? payload.action : '';
  const items = (Array.isArray(payload.items) ? payload.items : []).slice(0, 30).filter(item => ID_RE.test(String(item?.id || '')));
  if (!ID_RE.test(problemId) || !action || !items.length) return json(res, 400, { error: '검토할 쌍둥이 문제를 선택해 주세요.' });
  try {
    for (const item of items) {
      const target = `twin_problems?id=eq.${encodeURIComponent(item.id)}&original_id=eq.${encodeURIComponent(problemId)}`;
      if (action === 'delete') { await db(target, { method: 'DELETE' }); continue; }
      const patch = {};
      if (typeof item.question === 'string' && item.question.trim()) patch.question = item.question.trim().slice(0, 2200);
      if (typeof item.answer === 'string' && item.answer.trim()) patch.answer = item.answer.trim().slice(0, 500);
      if (patch.question || patch.answer) { patch.verified = true; patch.verify_note = '교사가 확인·수정했어요.'; }
      if (action === 'approve') { patch.status = 'approved'; patch.approved_at = new Date().toISOString(); }
      if (action === 'unapprove') { patch.status = 'pending'; patch.approved_at = null; }
      if (Object.keys(patch).length) await db(target, { method: 'PATCH', body: JSON.stringify(patch) });
    }
    const counts = await refreshCount(problemId);
    const twins = await db(`twin_problems?original_id=eq.${encodeURIComponent(problemId)}&select=*&order=created_at.asc`);
    return json(res, 200, { counts, twins });
  } catch (error) { return handleError(res, error, '검토 결과를 저장하지 못했어요.'); }
}

// GET /api/twin-problems — 학생에게 공개된 쌍둥이 문제(정답 제외)
async function publicTwins(req, res) {
  try {
    const rows = await db('twin_problems?status=eq.approved&select=id,unit,difficulty,question,solution_steps,approved_at&order=approved_at.asc&limit=60');
    const problems = (rows || []).map(row => {
      const steps = Array.isArray(row.solution_steps) ? row.solution_steps : [];
      // 마지막 단계는 답이 드러날 수 있어 힌트에서 제외합니다.
      const hints = steps.length > 1 ? steps.slice(0, -1) : [];
      return { id: row.id, unit: row.unit, difficulty: row.difficulty, question: row.question, hints };
    });
    return json(res, 200, { problems });
  } catch (error) { return handleError(res, error, '공개된 문제를 불러오지 못했어요.'); }
}

// POST /api/twin-problems/check — 학생 답 채점
async function checkTwin(req, res) {
  let payload;
  try { payload = await body(req, 2000); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const id = String(payload.id || '');
  const answer = String(payload.answer || '').slice(0, 300);
  if (!ID_RE.test(id) || !answer.trim()) return json(res, 400, { error: '문제와 답을 확인해 주세요.' });
  try {
    if (!(await rateLimit('twin-check', req, 40, 60))) return json(res, 429, { error: '잠시 뒤 다시 확인해 주세요.' });
    const rows = await db(`twin_problems?id=eq.${encodeURIComponent(id)}&status=eq.approved&select=answer,solution_steps&limit=1`);
    const twin = rows?.[0];
    if (!twin) return json(res, 404, { error: '공개된 문제를 찾지 못했어요.' });
    const correct = sameAnswer(answer, twin.answer);
    return json(res, 200, correct
      ? { correct: true, answer: twin.answer, solution: twin.solution_steps || [] }
      : { correct: false });
  } catch (error) { return handleError(res, error, '정답을 확인하지 못했어요.'); }
}

module.exports = { listProblems, listTwins, generateTwins, reviewTwins, publicTwins, checkTwin, sameAnswer, parseJson };
