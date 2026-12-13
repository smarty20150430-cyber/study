const { json, db, dbError } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'GET' });
  try {
    const rows = await db('lesson_sheets?is_published=eq.true&select=id,title,intro,notice,source_name,questions,published_at&order=published_at.desc&limit=1');
    const sheet = rows?.[0];
    if (!sheet) return json(res, 200, { sheet: null });
    return json(res, 200, {
      sheet: {
        id: sheet.id,
        title: sheet.title,
        intro: sheet.intro,
        notice: sheet.notice,
        sourceName: sheet.source_name,
        publishedAt: sheet.published_at,
        questions: sheet.questions.map(({ answer, explanation, ...question }) => question)
      }
    });
  } catch (error) { return dbError(res, error); }
};
