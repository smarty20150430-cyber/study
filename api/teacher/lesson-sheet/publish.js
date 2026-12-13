const { json, body, db, dbError, verifySession } = require('../../_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  const session = verifySession(req);
  if (!session) return json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  let payload;
  try { payload = await body(req, 1000); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const id = typeof payload.id === 'string' ? payload.id : '';
  if (!/^[a-f0-9]{24}$/.test(id)) return json(res, 400, { error: '공개할 학습지를 찾을 수 없어요.' });
  try {
    const rows = await db(`lesson_sheets?id=eq.${encodeURIComponent(id)}&created_by=eq.${encodeURIComponent(session.sid)}&is_published=eq.false&select=id,title,questions`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ is_published: true, published_at: new Date().toISOString() })
    });
    const sheet = rows?.[0];
    if (!sheet) return json(res, 404, { error: '공개할 학습지 초안이 없거나 이미 공개됐어요.' });
    return json(res, 200, { published: true, title: sheet.title, questionCount: sheet.questions.length });
  } catch (error) { return dbError(res, error); }
};
