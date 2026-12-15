// 파일 기반 진로 탐험: 교사 공개 + 학생 조회·미션 채점
const { json, body, db, dbError, verifySession, rateLimit } = require('./_lib');
const { sameAnswer } = require('./twins');

async function publish(req, res) {
  const session = verifySession(req);
  if (!session) return json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  let payload;
  try { payload = await body(req, 1000); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const id = typeof payload.id === 'string' ? payload.id : '';
  if (!/^[a-f0-9]{24}$/.test(id)) return json(res, 400, { error: '공개할 진로 탐험 자료를 찾을 수 없어요.' });
  try {
    const rows = await db(`career_missions?id=eq.${encodeURIComponent(id)}&is_published=eq.false&select=id,title,careers`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ is_published: true, published_at: new Date().toISOString() })
    });
    if (!rows?.[0]) return json(res, 404, { error: '공개할 초안이 없거나 이미 공개됐어요.' });
    return json(res, 200, { published: true, title: rows[0].title });
  } catch (error) { return dbError(res, error); }
}

async function latest(req) {
  const rows = await db(`career_missions?is_published=eq.true${req ? require('./materials').idFilter(req) : ''}&select=id,title,intro,source_name,careers,published_at&order=published_at.desc&limit=1`);
  return rows?.[0] || null;
}

async function show(req, res) {
  try {
    const set = await latest(req);
    if (!set) return json(res, 200, { set: null });
    return json(res, 200, { set: {
      id: set.id, title: set.title, intro: set.intro, sourceName: set.source_name,
      careers: (set.careers || []).map(c => ({ id: c.id, name: c.name, field: c.field, description: c.description, usage: c.usage || [c.concept, c.connection].filter(Boolean).join(' — '), example: c.example || '', majors: c.majors || [], activities: c.activities || c.next_steps || [] }))
    } });
  } catch (error) { return dbError(res, error); }
}

async function check(req, res) {
  let payload;
  try { payload = await body(req, 1500); } catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const setId = String(payload.setId || ''), careerId = String(payload.careerId || '').slice(0, 30), answer = String(payload.answer || '').slice(0, 200);
  if (!/^[a-f0-9]{24}$/.test(setId) || !answer.trim()) return json(res, 400, { error: '답을 입력해 주세요.' });
  try {
    if (!(await rateLimit('career-check', req, 40, 60))) return json(res, 429, { error: '잠시 뒤 다시 확인해 주세요.' });
    const rows = await db(`career_missions?id=eq.${encodeURIComponent(setId)}&is_published=eq.true&select=careers&limit=1`);
    const career = rows?.[0]?.careers?.find(item => item.id === careerId);
    if (!career) return json(res, 404, { error: '미션을 찾지 못했어요.' });
    const correct = sameAnswer(answer, career.mission.answer);
    return json(res, 200, correct ? { correct, answer: career.mission.answer, explanation: career.mission.explanation } : { correct });
  } catch (error) { return dbError(res, error); }
}

async function status(req, res) {
  try {
    const set = await latest();
    return json(res, 200, { set: set ? { title: set.title, sourceName: set.source_name, count: (set.careers || []).length } : null });
  } catch (error) { return dbError(res, error); }
}

module.exports = { publish, show, check, status };
