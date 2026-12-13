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
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', text: false },
  '.png': { mime: 'image/png', text: false },
  '.jpg': { mime: 'image/jpeg', text: false },
  '.jpeg': { mime: 'image/jpeg', text: false },
  '.webp': { mime: 'image/webp', text: false }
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
  if (!type) return json(res, 400, { error: 'TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, JPG, WEBP 파일만 올릴 수 있어요.' });
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_FILE_BYTES) return json(res, 413, { error: '파일은 10MB 이하만 올릴 수 있어요.' });
  if (extension === '.png' && file.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return json(res, 400, { error: '올바른 PNG 파일이 아니에요.' });
  if (['.jpg', '.jpeg'].includes(extension) && file.subarray(0, 3).toString('hex') !== 'ffd8ff') return json(res, 400, { error: '올바른 JPG 파일이 아니에요.' });
  if (extension === '.webp' && (file.subarray(0, 4).toString() !== 'RIFF' || file.subarray(8, 12).toString() !== 'WEBP')) return json(res, 400, { error: '올바른 WEBP 파일이 아니에요.' });

  let step = 'file metadata';
  try {
    if (!(await rateLimit('lesson-upload', req, 10, 60))) return json(res, 429, { error: '파일 업로드는 1분에 10개까지 가능해요.' });
    const id = crypto.randomUUID();
    const storagePath = `${session.sid}/${id}${extension}`;
    step = 'storage bucket check';
    await storageRequest('bucket/lesson-files', { method: 'GET' });
    step = 'file metadata';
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
    step = 'signed upload URL';
    const signedResponse = await storageRequest(`object/upload/sign/lesson-files/${storagePath.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upsert: false })
    });
    const signed = await signedResponse.json();
    let signedUrl = signed.signedUrl || signed.signedURL || signed.url;
    if (typeof signedUrl !== 'string' || !signedUrl) {
      const error = new Error('SIGNED_UPLOAD_URL_NOT_CREATED');
      error.providerMessage = 'Supabase 응답에 signedUrl 또는 url 항목이 없습니다.';
      throw error;
    }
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
    if (error.message === 'SUPABASE_NOT_CONFIGURED' || error.message.startsWith('SUPABASE_HTTP_') || (!error.message.startsWith('SUPABASE_STORAGE_HTTP_') && (error.status === 404 || error.status === 400))) return dbError(res, error);
    if (error.message === 'FILE_METADATA_NOT_SAVED') return json(res, 502, { error: '파일 업로드 정보를 저장하지 못했어요. 다시 시도해 주세요.' });
    if (error.message === 'SIGNED_UPLOAD_URL_INVALID' || error.message === 'SIGNED_UPLOAD_URL_NOT_CREATED') {
      return json(res, 502, { error: 'Supabase Storage가 일회용 업로드 주소를 발급하지 못했어요. 업로드 버킷과 Storage 설정을 확인해 주세요.', stage: step, detail: error.providerMessage || error.message });
    }
    if (error.message === 'SUPABASE_STORAGE_HTTP_404') {
      return json(res, 503, { error: 'Supabase에 lesson-files 비공개 버킷이 없습니다. 최신 supabase-schema.sql을 Supabase SQL Editor에서 다시 실행해 주세요.', stage: step, detail: error.providerMessage || '' });
    }
    if (error.message === 'SUPABASE_STORAGE_HTTP_413') {
      return json(res, 413, { error: 'Supabase Storage의 파일 용량 제한이 10MB보다 낮습니다. 최신 SQL을 다시 실행하고 Storage 버킷의 File size limit이 10MB인지 확인해 주세요.', stage: step, detail: error.providerMessage || '' });
    }
    if (error.message === 'SUPABASE_STORAGE_HTTP_401' || error.message === 'SUPABASE_STORAGE_HTTP_403') {
      return json(res, 502, { error: 'Supabase Storage 권한이 거부됐어요. Vercel의 SUPABASE_SERVICE_ROLE_KEY가 서버 전용 secret/service_role 키인지 확인해 주세요.', stage: step, detail: error.providerMessage || '' });
    }
    if (error.message === 'SUPABASE_STORAGE_HTTP_400') {
      return json(res, 502, { error: 'Supabase Storage 설정에서 파일 업로드를 거부했어요. lesson-files 버킷이 비공개이고 허용 파일 형식과 용량이 최신 SQL과 일치하는지 확인해 주세요.', stage: step, detail: error.providerMessage || '' });
    }
    if (error.message.startsWith('SUPABASE_STORAGE_HTTP_')) {
      return json(res, 502, { error: `Supabase Storage 요청이 실패했어요 (HTTP ${error.status}).`, stage: step, detail: error.providerMessage || '' });
    }
    console.error(`Lesson upload setup failed at ${step}: ${error.message || error.name || 'Error'}`);
    return json(res, 502, { error: `Supabase 파일 업로드 준비 중 문제가 생겼어요 (${step}).`, detail: error.providerMessage || error.message || '' });
  }
};
