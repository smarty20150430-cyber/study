// 만든 자료(학습지·방탈출·개념 정리·진로 자료) 목록·미리보기·학생 공개 여부 관리
const { json, body, db, dbError, verifySession, createStorageSignedUrl } = require('./_lib');

const KINDS = {
  sheet: { table: 'lesson_sheets', items: 'questions', intro: 'intro', client: 'worksheet' },
  escape: { table: 'escape_rooms', items: 'rooms', intro: 'story', client: 'escape-room' },
  concept: { table: 'concept_notes', items: 'concepts', intro: 'intro', client: 'concept' },
  career: { table: 'career_missions', items: 'careers', intro: 'intro', client: 'career' }
};
const ID_RE = /^[a-f0-9]{24}$/;

function teacher(req, res) {
  if (verifySession(req)) return true;
  json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  return false;
}
async function payloadOf(req, res, limit = 20_000) {
  try { return await body(req, limit); } catch (error) { json(res, error.status || 400, { error: error.message }); return null; }
}
function kindOf(payload, res) {
  const kind = KINDS[payload?.kind];
  if (!kind) json(res, 400, { error: '자료 종류를 확인해 주세요.' });
  return kind;
}
async function previewUrl(fileId) {
  if (!fileId) return { url: '', mime: '' };
  const files = await db(`lesson_files?id=eq.${encodeURIComponent(fileId)}&select=storage_path,content_type&limit=1`);
  const f = files?.[0];
  if (!f) return { url: '', mime: '' };
  return { url: await createStorageSignedUrl(f.storage_path).catch(() => ''), mime: f.content_type || '' };
}

// POST /api/teacher/materials {kind}
async function list(req, res) {
  if (!teacher(req, res)) return;
  const payload = await payloadOf(req, res); if (!payload) return;
  const kind = kindOf(payload, res); if (!kind) return;
  try {
    const rows = await db(`${kind.table}?select=id,title,source_name,is_published,created_at,published_at,${kind.items}&order=created_at.desc&limit=100`);
    return json(res, 200, { items: (rows || []).map(r => ({ id: r.id, title: r.title, sourceName: r.source_name, isPublished: r.is_published, createdAt: r.created_at, publishedAt: r.published_at, count: Array.isArray(r[kind.items]) ? r[kind.items].length : 0 })) });
  } catch (error) { return dbError(res, error); }
}

// POST /api/teacher/materials/get {kind,id} — 정답 포함 전체(교사 미리보기용)
async function get(req, res) {
  if (!teacher(req, res)) return;
  const payload = await payloadOf(req, res); if (!payload) return;
  const kind = kindOf(payload, res); if (!kind) return;
  if (!ID_RE.test(String(payload.id || ''))) return json(res, 400, { error: '자료를 찾을 수 없어요.' });
  try {
    const row = (await db(`${kind.table}?id=eq.${payload.id}&select=*&limit=1`))?.[0];
    if (!row) return json(res, 404, { error: '자료를 찾을 수 없어요.' });
    const { url, mime } = await previewUrl(row.source_file_id);
    const draft = { id: row.id, kind: kind.client, title: row.title, intro: row.intro, story: row.story, notice: row.notice || '', sourceName: row.source_name, sourcePreviewUrl: url, sourceMimeType: row.source_mime_type || mime, isPublished: row.is_published };
    draft[kind.items] = row[kind.items] || [];
    return json(res, 200, { draft });
  } catch (error) { return dbError(res, error); }
}

// POST /api/teacher/materials/visibility {kind, changes:[{id,visible}]}
async function visibility(req, res) {
  if (!teacher(req, res)) return;
  const payload = await payloadOf(req, res); if (!payload) return;
  const kind = kindOf(payload, res); if (!kind) return;
  const changes = (Array.isArray(payload.changes) ? payload.changes : []).filter(c => ID_RE.test(String(c?.id || ''))).slice(0, 200);
  if (!changes.length) return json(res, 400, { error: '바뀐 내용이 없어요.' });
  try {
    const now = new Date().toISOString();
    for (const c of changes) {
      await db(`${kind.table}?id=eq.${c.id}`, { method: 'PATCH', body: JSON.stringify(c.visible ? { is_published: true, published_at: now } : { is_published: false }) });
    }
    return json(res, 200, { updated: changes.length });
  } catch (error) { return dbError(res, error); }
}

// POST /api/teacher/materials/delete {kind,id}
async function remove(req, res) {
  if (!teacher(req, res)) return;
  const payload = await payloadOf(req, res); if (!payload) return;
  const kind = kindOf(payload, res); if (!kind) return;
  if (!ID_RE.test(String(payload.id || ''))) return json(res, 400, { error: '자료를 찾을 수 없어요.' });
  try { await db(`${kind.table}?id=eq.${payload.id}`, { method: 'DELETE' }); return json(res, 200, { deleted: true }); }
  catch (error) { return dbError(res, error); }
}

// GET /api/student/materials — 학생에게 보이는 자료 목록
async function studentList(req, res) {
  try {
    const out = {};
    for (const [key, kind] of Object.entries(KINDS)) {
      const rows = await db(`${kind.table}?is_published=eq.true&select=id,title,source_name,published_at&order=published_at.desc&limit=50`);
      out[key] = (rows || []).map(r => ({ id: r.id, title: r.title, sourceName: r.source_name }));
    }
    return json(res, 200, out);
  } catch (error) { return dbError(res, error); }
}

// 학생용 GET 엔드포인트가 ?id= 로 특정 자료를 고를 수 있게 하는 필터
function idFilter(req) {
  try {
    const outer = new URL(req.url, 'https://x.invalid');
    const inner = new URL(outer.searchParams.get('action') || req.url, 'https://x.invalid');
    const id = inner.searchParams.get('id') || outer.searchParams.get('id') || '';
    return ID_RE.test(id) ? `&id=eq.${id}` : '';
  } catch { return ''; }
}

module.exports = { list, get, visibility, remove, studentList, idFilter };
