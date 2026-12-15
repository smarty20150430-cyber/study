const { json, db, dbError, createStorageSignedUrl } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'GET' });
  try {
    const rows = await db(`escape_rooms?is_published=eq.true${require('./materials').idFilter(req)}&select=id,title,story,source_name,source_file_id,source_mime_type,rooms,published_at&order=published_at.desc&limit=1`);
    const row = rows?.[0];
    if (!row) return json(res, 200, { game: null });
    let sourcePreviewUrl = '';
    if (row.source_file_id && ((row.source_mime_type || '').startsWith('image/') || row.source_mime_type === 'application/pdf')) {
      const files = await db(`lesson_files?id=eq.${encodeURIComponent(row.source_file_id)}&select=storage_path&limit=1`);
      if (files?.[0]?.storage_path) sourcePreviewUrl = await createStorageSignedUrl(files[0].storage_path).catch(() => '');
    }
    return json(res, 200, { game: { id: row.id, title: row.title, story: row.story, sourceName: row.source_name, sourceMimeType: row.source_mime_type || '', sourcePreviewUrl, publishedAt: row.published_at, rooms: row.rooms.map(({ answer, ...room }) => room) } });
  } catch (error) { return dbError(res, error); }
};
