const { json, db, dbError, createStorageSignedUrl } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'GET' });
  try {
    const rows = await db(`lesson_sheets?is_published=eq.true${require('./materials').idFilter(req)}&select=id,title,intro,notice,source_name,source_file_id,source_mime_type,questions,published_at&order=published_at.desc&limit=1`);
    const sheet = rows?.[0];
    if (!sheet) return json(res, 200, { sheet: null });
    let sourcePreviewUrl = '';
    if (sheet.source_file_id && ((sheet.source_mime_type || '').startsWith('image/') || sheet.source_mime_type === 'application/pdf')) {
      const files = await db(`lesson_files?id=eq.${encodeURIComponent(sheet.source_file_id)}&select=storage_path&limit=1`);
      if (files?.[0]?.storage_path) sourcePreviewUrl = await createStorageSignedUrl(files[0].storage_path).catch(() => '');
    }
    return json(res, 200, {
      sheet: {
        id: sheet.id,
        title: sheet.title,
        intro: sheet.intro,
        notice: sheet.notice,
        sourceName: sheet.source_name,
        sourceMimeType: sheet.source_mime_type || '',
        sourcePreviewUrl,
        publishedAt: sheet.published_at,
        questions: sheet.questions.map(({ answer, explanation, ...question }) => question)
      }
    });
  } catch (error) { return dbError(res, error); }
};
