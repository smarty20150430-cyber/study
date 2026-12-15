// 이미 저장된 문제(문제 등록) 또는 개념 정리로 방탈출 초안 만들기
const crypto = require('node:crypto');
const { json, body, db, dbError, verifySession, rateLimit, createStorageSignedUrl } = require('./_lib');
const { generateGemini, GeminiError } = require('./gemini');
const { parseJson, sameAnswer } = require('./twins');

const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

function requireTeacher(req, res) {
  const session = verifySession(req);
  if (!session) json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  return session;
}

// GET /api/teacher/escape-room/sources — 고를 수 있는 저장된 문제·개념 정리 목록
async function sources(req, res) {
  if (!requireTeacher(req, res)) return;
  try {
    const [problems, notes] = await Promise.all([
      db('original_problems?select=id,unit,question,answer,difficulty,source_name,source_number,has_figure,created_at&order=created_at.desc&limit=200'),
      db('concept_notes?select=id,title,source_name,is_published,concepts,created_at&order=created_at.desc&limit=30')
    ]);
    return json(res, 200, {
      problems: problems || [],
      concepts: (notes || []).map(note => ({ id: note.id, title: note.title, sourceName: note.source_name, isPublished: note.is_published, count: (note.concepts || []).length, headings: (note.concepts || []).slice(0, 6).map(c => c.heading), createdAt: note.created_at }))
    });
  } catch (error) { return dbError(res, error); }
}

async function fileInfo(fileId) {
  if (!fileId) return { mime: '', url: '' };
  const files = await db(`lesson_files?id=eq.${encodeURIComponent(fileId)}&select=storage_path,content_type&limit=1`);
  const file = files?.[0];
  if (!file) return { mime: '', url: '' };
  const visual = (file.content_type || '').startsWith('image/') || file.content_type === 'application/pdf';
  return { mime: file.content_type || '', url: visual ? await createStorageSignedUrl(file.storage_path).catch(() => '') : '' };
}

// POST /api/teacher/escape-room/from-saved
async function fromSaved(req, res) {
  const session = requireTeacher(req, res);
  if (!session) return;
  if (!process.env.GEMINI_API_KEY) return json(res, 503, { error: 'Vercel 환경 변수 GEMINI_API_KEY를 등록해 주세요.' });
  let payload;
  try { payload = await body(req, 5000); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const source = payload.source === 'concept' ? 'concept' : 'problems';
  const theme = String(payload.theme || '').slice(0, 120);
  const started = Date.now();
  try {
    if (!(await rateLimit('escape-saved', req, 8, 60))) return json(res, 429, { error: '방탈출 생성은 1분에 8번까지 가능해요.' });
    const id = crypto.randomBytes(12).toString('hex');
    let rooms, title, story, sourceName, fileId = null, mime = '', previewUrl = '';

    if (source === 'problems') {
      const ids = (Array.isArray(payload.problemIds) ? payload.problemIds : []).map(String).filter(v => ID_RE.test(v)).slice(0, 6);
      if (!ids.length) return json(res, 400, { error: '방탈출에 넣을 문제를 1~6개 골라 주세요.' });
      const rows = await db(`original_problems?id=in.(${ids.join(',')})&select=*`);
      const problems = ids.map(pid => rows.find(row => row.id === pid)).filter(p => p && p.question && p.answer);
      if (!problems.length) return json(res, 404, { error: '정답이 확인된 저장 문제를 찾지 못했어요.' });
      // 정답은 저장된 문제의 정답을 그대로 씁니다. AI는 이야기·방 이름·힌트만 만듭니다.
      const generated = await generateGemini({
        systemPrompt: '당신은 고등학교 수학 수업용 방탈출 게임 작가입니다. 주어진 문제를 바꾸지 않고, 각 문제를 하나의 잠긴 방으로 배치합니다. 게임 제목, 짧은 이야기, 방마다 이름·연습 목표·힌트 3단계(정답을 직접 말하지 않음)·통과 문구만 씁니다. JSON만 출력합니다.',
        userPrompt: `분위기 요청: ${theme || '수학 비밀 연구실'}\n\n${problems.map((p, i) => `[방 ${i + 1}] 단원: ${p.unit}\n문제: ${p.question}\n정답(힌트에 직접 쓰지 말 것): ${p.answer}\n풀이 단계: ${(p.solution_steps || []).join(' / ')}`).join('\n\n')}\n\n형식: {"title":"게임 제목","story":"2~3문장 도입","rooms":[{"title":"방 이름","step_goal":"이 방에서 연습하는 개념","hints":["1단계 힌트","2단계 힌트","3단계 힌트"],"success":"통과 문구"}]}`,
        temperature: 0.8, maxOutputTokens: 2500, json: true, timeoutMs: 35_000
      });
      const plan = parseJson(generated.text) || {};
      const planRooms = Array.isArray(plan.rooms) ? plan.rooms : [];
      const fileIds = [...new Set(problems.map(p => p.source_file_id).filter(Boolean))];
      if (fileIds.length === 1) { fileId = fileIds[0]; ({ mime, url: previewUrl } = await fileInfo(fileId)); }
      rooms = problems.map((p, index) => {
        const r = planRooms[index] || {};
        const hints = Array.isArray(r.hints) ? r.hints.map(h => String(h).slice(0, 200)).filter(Boolean) : [];
        return {
          id: `room-${index + 1}`,
          title: String(r.title || `잠긴 방 ${index + 1}`).slice(0, 80),
          source_number: p.source_number || String(index + 1),
          source_question: p.question,
          step_goal: String(r.step_goal || `${p.unit} 문제 해결`).slice(0, 200),
          question: `이 방의 자물쇠를 열려면 아래 문제의 답을 입력하세요.\n\n${p.question}`.slice(0, 2400),
          hint: (hints.length ? hints.join('\n') : (p.solution_steps || []).slice(0, 2).join('\n') || '문제의 조건을 하나씩 정리해 보세요.').slice(0, 600),
          answer: String(p.answer).trim().slice(0, 160),
          success: String(r.success || '문이 열렸어요! 다음 방으로 가요.').slice(0, 160),
          has_figure: Boolean(fileId && p.has_figure),
          visual_description: String(p.visual_description || '').slice(0, 500),
          source_page: p.source_page || null,
          figure_box: p.figure_box || null
        };
      });
      title = String(plan.title || '저장 문제 방탈출').slice(0, 100);
      story = String(plan.story || '선생님이 고른 문제를 풀어 문을 하나씩 열어 보세요.').slice(0, 500);
      sourceName = [...new Set(problems.map(p => p.source_name))].join(', ').slice(0, 200) || '저장된 문제';
    } else {
      const conceptId = String(payload.conceptId || '');
      if (!/^[a-f0-9]{24}$/.test(conceptId)) return json(res, 400, { error: '개념 정리를 골라 주세요.' });
      const notes = await db(`concept_notes?id=eq.${conceptId}&select=*&limit=1`);
      const note = notes?.[0];
      if (!note) return json(res, 404, { error: '개념 정리를 찾지 못했어요.' });
      const concepts = (note.concepts || []).slice(0, 10);
      const count = Math.min(5, Math.max(3, Number(payload.count) || 4));
      const generated = await generateGemini({
        systemPrompt: '당신은 고등학교 수학 수업용 방탈출 게임 작가입니다. 주어진 개념 정리에 나온 정의·공식·예시만 사용해 방마다 확인 문제 1개를 만듭니다. 각 문제는 숫자나 짧은 식 하나로 답할 수 있어야 하고, 정답은 직접 계산해 확인합니다. 개념 정리에 없는 내용은 쓰지 않습니다. JSON만 출력합니다.',
        userPrompt: `분위기 요청: ${theme || '수학 비밀 연구실'}\n개념 정리 제목: ${note.title}\n\n${concepts.map((c, i) => `[개념 ${i + 1}] ${c.heading}\n원문: ${c.source_excerpt || ''}\n정리: ${c.summary || ''}\n공식: ${c.formula || ''}\n예시: ${c.example || ''}`).join('\n\n')}\n\n방 ${count}개를 쉬운 개념부터 순서대로 만드세요. 형식: {"title":"게임 제목","story":"2~3문장 도입","rooms":[{"title":"방 이름","concept_index":1,"step_goal":"확인하는 개념","question":"확인 문제","answer":"짧은 정답","hints":["1단계 힌트","2단계 힌트"],"success":"통과 문구"}]}`,
        temperature: 0.6, maxOutputTokens: 3000, json: true, timeoutMs: 35_000
      });
      const plan = parseJson(generated.text) || {};
      let candidates = (Array.isArray(plan.rooms) ? plan.rooms : []).filter(r => r?.question && r?.answer).slice(0, count);
      if (!candidates.length) return json(res, 502, { error: 'AI가 방탈출 문제를 만들지 못했어요. 다시 시도해 주세요.' });
      // 정답 검증: 문제만 주고 다시 풀게 해서 정답이 다른 방은 뺍니다.
      if (Date.now() - started < 30_000) {
        try {
          const verify = await generateGemini({
            systemPrompt: '당신은 꼼꼼한 수학 채점자입니다. 각 문제를 직접 풀어 최종 답만 구합니다. JSON만 출력합니다.',
            userPrompt: `다음 문제들을 풀고 {"answers":["..."]} 형식으로 순서대로 답하세요.\n\n${candidates.map((r, i) => `[${i + 1}] ${r.question}`).join('\n\n')}`,
            temperature: 0, maxOutputTokens: 800, json: true,
            signal: AbortSignal.timeout(Math.max(8_000, 52_000 - (Date.now() - started)))
          });
          const answers = parseJson(verify.text)?.answers || [];
          const checked = candidates.filter((r, i) => answers[i] === undefined || sameAnswer(String(answers[i]), String(r.answer)));
          if (checked.length) candidates = checked;
        } catch (error) { console.error(`Escape verify skipped: ${error.code || error.name}`); }
      }
      fileId = note.source_file_id || null;
      ({ mime, url: previewUrl } = await fileInfo(fileId));
      rooms = candidates.map((r, index) => {
        const concept = concepts[Math.max(0, Math.min(concepts.length - 1, (Number(r.concept_index) || index + 1) - 1))] || {};
        const hints = Array.isArray(r.hints) ? r.hints.map(h => String(h).slice(0, 200)).filter(Boolean) : [];
        return {
          id: `room-${index + 1}`,
          title: String(r.title || `잠긴 방 ${index + 1}`).slice(0, 80),
          source_number: String(index + 1),
          source_question: `${concept.heading || ''}${concept.formula ? ` · ${concept.formula}` : ''}`.slice(0, 600),
          step_goal: String(r.step_goal || concept.heading || '개념 확인').slice(0, 200),
          question: String(r.question).slice(0, 1200),
          hint: (hints.join('\n') || concept.summary || '개념 정리를 다시 살펴보세요.').slice(0, 600),
          answer: String(r.answer).trim().slice(0, 160),
          success: String(r.success || '문이 열렸어요! 다음 방으로 가요.').slice(0, 160),
          has_figure: Boolean(previewUrl && concept.has_figure),
          visual_description: String(concept.visual_description || '').slice(0, 500),
          source_page: concept.source_page || null,
          figure_box: concept.figure_box || null
        };
      });
      title = String(plan.title || `${note.title} 방탈출`).slice(0, 100);
      story = String(plan.story || '개념 정리에서 배운 단서로 문을 열어 보세요.').slice(0, 500);
      sourceName = `개념 정리: ${note.title}`.slice(0, 200);
    }

    const saved = (await db('escape_rooms', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ id, title, story, source_name: sourceName, source_file_id: fileId, source_mime_type: mime, rooms, created_by: session.sid, is_published: false })
    }))?.[0];
    if (!saved) return json(res, 502, { error: '방탈출 초안을 저장하지 못했어요.' });
    return json(res, 200, { kind: 'escape-room', draft: { id: saved.id, title: saved.title, story: saved.story, sourceName: saved.source_name, sourcePreviewUrl: previewUrl, sourceMimeType: mime, createdAt: saved.created_at, rooms: saved.rooms } });
  } catch (error) {
    if (error instanceof GeminiError) return json(res, error.status || 502, { error: error.message, code: error.code });
    return dbError(res, error);
  }
}

module.exports = { sources, fromSaved };
