const crypto = require('node:crypto');
const path = require('node:path');
const { json, body, db, storageRequest, dbError, verifySession, rateLimit, SUPABASE_URL } = require('../../_lib');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const TYPES = {
  '.txt': { mime: 'text/plain', text: true },
  '.md': { mime: 'text/markdown', text: true },
  '.csv': { mime: 'text/csv', text: true },
  '.json': { mime: 'application/json', text: true },
  '.pdf': { mime: 'application/pdf', text: false },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', text: false }
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  const session = verifySession(req);
  if (!session) return json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  let payload;
  try { payload = await body(req, 8000); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }

  const sourceName = typeof payload.fileName === 'string' ? path.basename(payload.fileName).slice(0, 120) : '';
  const extension = path.extname(sourceName).toLowerCase();
  const type = TYPES[extension];
  const sizeBytes = Number(payload.sizeBytes);
  if (!type) return json(res, 400, { error: 'TXT, Markdown, CSV, JSON, PDF, DOCX 파일만 올릴 수 있어요.' });
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_FILE_BYTES) return json(res, 413, { error: '파일은 10MB 이하만 올릴 수 있어요.' });

  try {
    if (!(await rateLimit('lesson-upload', req, 10, 60))) return json(res, 429, { error: '파일 업로드는 1분에 10개까지 가능해요.' });
    const id = crypto.randomUUID();
    const storagePath = `${session.sid}/${id}${extension}`;
    const rows = await db('lesson_files', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id,
        storage_path: storagePath,
        source_name: sourceName,
        content_type: type.mime,
        size_bytes: sizeBytes,
        uploaded_by: session.sid
      })
    });
    const row = rows?.[0];
    if (!row) throw new Error('FILE_METADATA_NOT_SAVED');
    const signedResponse = await storageRequest(`object/upload/sign/lesson-files/${storagePath.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upsert: false })
    });
    const signed = await signedResponse.json();
    let signedUrl = signed.signedUrl || signed.signedURL || signed.url;
    if (typeof signedUrl !== 'string' || !signedUrl) throw new Error('SIGNED_UPLOAD_URL_NOT_CREATED');
    if (/^\/storage\/v1\//.test(signedUrl)) signedUrl = `${SUPABASE_URL}${signedUrl}`;
    else if (/^\/?object\//.test(signedUrl)) signedUrl = `${SUPABASE_URL}/storage/v1/${signedUrl.replace(/^\//, '')}`;
    else if (!/^https:\/\//.test(signedUrl)) throw new Error('SIGNED_UPLOAD_URL_INVALID');
    if (signed.token && !new URL(signedUrl).searchParams.has('token')) {
      const url = new URL(signedUrl);
      url.searchParams.set('token', signed.token);
      signedUrl = url.toString();
    }
    return json(res, 201, { fileId: row.id, fileName: row.source_name, sizeBytes: row.size_bytes, contentType: type.mime, uploadUrl: signedUrl, expiresIn: 7200, stored: false, storage: 'Supabase Storage' });
  } catch (error) {
    if (error.message === 'SUPABASE_NOT_CONFIGURED' || error.status === 404 || error.status === 400) return dbError(res, error);
    if (error.message === 'FILE_METADATA_NOT_SAVED') return json(res, 502, { error: '파일 업로드 정보를 저장하지 못했어요. 다시 시도해 주세요.' });
    return json(res, 502, { error: 'Supabase Storage에 파일을 저장하지 못했어요. 버킷 설정을 확인해 주세요.' });
  }
};
