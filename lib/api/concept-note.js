const { json, db, dbError, createStorageSignedUrl } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'GET' });
  try {
    const rows = await db(`concept_notes?is_published=eq.true${require('./materials').idFilter(req)}&select=id,title,intro,notice,source_name,source_file_id,source_mime_type,concepts,published_at&order=published_at.desc&limit=1`);
    const note = rows?.[0];
    if (!note) return json(res, 200, { note: null });
    let sourcePreviewUrl = '';
    if (note.source_file_id) {
      const files = await db(`lesson_files?id=eq.${encodeURIComponent(note.source_file_id)}&select=storage_path&limit=1`);
      if (files?.[0]?.storage_path) sourcePreviewUrl = await createStorageSignedUrl(files[0].storage_path).catch(() => '');
    }
    return json(res, 200, {
      note: {
        id: note.id,
        title: note.title,
        intro: note.intro,
        notice: note.notice,
        sourceName: note.source_name,
        sourceMimeType: note.source_mime_type || '',
        sourcePreviewUrl,
        concepts: note.concepts,
        publishedAt: note.published_at
      }
    });
  } catch (error) { return dbError(res, error); }
};
