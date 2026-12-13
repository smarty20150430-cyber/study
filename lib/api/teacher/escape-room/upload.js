const crypto = require('node:crypto');
const path = require('node:path');
const { json, body, db, storageRequest, dbError, verifySession, rateLimit } = require('../../_lib');

const MAX_FILE_BYTES = 3 * 1024 * 1024;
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
  try { payload = await body(req, 4_400_000); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }

  const sourceName = typeof payload.fileName === 'string' ? path.basename(payload.fileName).slice(0, 120) : '';
  const extension = path.extname(sourceName).toLowerCase();
  const type = TYPES[extension];
  const encoded = typeof payload.fileBase64 === 'string' ? payload.fileBase64 : '';
  if (!type) return json(res, 400, { error: 'TXT, Markdown, CSV, JSON, PDF, DOCX 파일만 올릴 수 있어요.' });
  if (!encoded || encoded.length > 4_300_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    return json(res, 400, { error: '파일을 읽을 수 없어요. 3MB 이하 파일인지 확인해 주세요.' });
  }
  const file = Buffer.from(encoded, 'base64');
  if (!file.length || file.length > MAX_FILE_BYTES) return json(res, 413, { error: '파일은 3MB 이하만 저장할 수 있어요.' });
  if (type.text && file.length > 20 * 1024) return json(res, 413, { error: 'TXT·Markdown·CSV·JSON 파일은 20KB 이하만 올릴 수 있어요.' });
  if (extension === '.pdf' && file.subarray(0, 5).toString() !== '%PDF-') return json(res, 400, { error: '올바른 PDF 파일이 아니에요.' });
  if (extension === '.docx' && file.subarray(0, 2).toString('hex') !== '504b') return json(res, 400, { error: '올바른 DOCX 파일이 아니에요.' });

  try {
    if (!(await rateLimit('lesson-upload', req, 10, 60))) return json(res, 429, { error: '파일 업로드는 1분에 10개까지 가능해요.' });
    const id = crypto.randomUUID();
    const storagePath = `${session.sid}/${id}${extension}`;
    await storageRequest(`object/lesson-files/${storagePath.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': type.mime, 'x-upsert': 'false' },
      body: file
    });
    const rows = await db('lesson_files', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id,
        storage_path: storagePath,
        source_name: sourceName,
        content_type: type.mime,
        size_bytes: file.length,
        uploaded_by: session.sid
      })
    });
    const row = rows?.[0];
    if (!row) throw new Error('FILE_METADATA_NOT_SAVED');
    return json(res, 201, { fileId: row.id, fileName: row.source_name, sizeBytes: row.size_bytes, stored: true, storage: 'Supabase Storage' });
  } catch (error) {
    if (error.message === 'SUPABASE_NOT_CONFIGURED' || error.status === 404 || error.status === 400) return dbError(res, error);
    if (error.message === 'FILE_METADATA_NOT_SAVED') return json(res, 502, { error: '파일 정보 저장을 완료하지 못했어요. 다시 시도해 주세요.' });
    return json(res, 502, { error: 'Supabase Storage에 파일을 저장하지 못했어요. 버킷 설정을 확인해 주세요.' });
  }
};
