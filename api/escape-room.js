const { json, db, dbError } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'GET' });
  try {
    const rows = await db('escape_rooms?is_published=eq.true&select=id,title,story,source_name,rooms,published_at&order=published_at.desc&limit=1');
    const row = rows?.[0];
    if (!row) return json(res, 200, { game: null });
    return json(res, 200, { game: { id: row.id, title: row.title, story: row.story, sourceName: row.source_name, publishedAt: row.published_at, rooms: row.rooms.map(({ answer, ...room }) => room) } });
  } catch (error) { return dbError(res, error); }
};
