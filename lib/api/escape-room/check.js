const { json, body, db, dbError } = require('../_lib');
const { sameAnswer } = require('../twins');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  let payload;
  try { payload = await body(req, 1000); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const gameId = typeof payload.gameId === 'string' ? payload.gameId : '';
  const roomId = typeof payload.roomId === 'string' ? payload.roomId.slice(0, 30) : '';
  const answer = typeof payload.answer === 'string' ? payload.answer.trim().slice(0, 200) : '';
  if (!/^[a-f0-9]{24}$/.test(gameId)) return json(res, 400, { error: '게임을 찾을 수 없어요. 다시 시작해 주세요.' });
  try {
    const rows = await db(`escape_rooms?id=eq.${encodeURIComponent(gameId)}&is_published=eq.true&select=id,rooms&limit=1`);
    const game = rows?.[0];
    if (!game) return json(res, 404, { error: '아직 공개된 방탈출 게임이 없어요.' });
    const room = game.rooms.find(item => item.id === roomId);
    if (!room) return json(res, 404, { error: '현재 방을 찾을 수 없어요.' });
    const normalize = value => value.normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/[\s.,!?·]/g, '');
    const correct = normalize(answer) === normalize(room.answer) || sameAnswer(answer, room.answer);
    return json(res, 200, { correct, success: correct ? room.success : undefined, message: correct ? undefined : '아직 문이 열리지 않았어요. 단서를 다시 살펴봐요.' });
  } catch (error) { return dbError(res, error); }
};
