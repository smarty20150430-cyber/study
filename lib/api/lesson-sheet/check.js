const { json, body, db, dbError } = require('../_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  let payload;
  try { payload = await body(req, 1500); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const sheetId = typeof payload.sheetId === 'string' ? payload.sheetId : '';
  const questionId = typeof payload.questionId === 'string' ? payload.questionId.slice(0, 40) : '';
  const answer = typeof payload.answer === 'string' ? payload.answer.trim().slice(0, 300) : '';
  if (!/^[a-f0-9]{24}$/.test(sheetId)) return json(res, 400, { error: '학습지를 찾을 수 없어요. 다시 열어 주세요.' });
  try {
    const rows = await db(`lesson_sheets?id=eq.${encodeURIComponent(sheetId)}&is_published=eq.true&select=id,questions&limit=1`);
    const sheet = rows?.[0];
    if (!sheet) return json(res, 404, { error: '공개된 학습지를 찾을 수 없어요.' });
    const question = sheet.questions.find(item => item.id === questionId);
    if (!question) return json(res, 404, { error: '문항을 찾을 수 없어요.' });
    const normalize = value => String(value).normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/[\s.,!?·]/g, '');
    const accepted = question.type === 'multiple'
      ? normalize(answer) === normalize(question.answer) || normalize(answer) === normalize(question.choices.findIndex(choice => normalize(choice) === normalize(question.answer)) + 1)
      : normalize(answer) === normalize(question.answer);
    return json(res, 200, {
      correct: accepted,
      message: accepted ? '정답이에요! 자료 내용을 잘 찾았어요.' : '아직 답이 달라요. 업로드 자료의 관련 부분을 다시 읽어보세요.',
      explanation: accepted ? question.explanation : undefined
    });
  } catch (error) { return dbError(res, error); }
};
