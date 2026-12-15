// 지금까지 올린 수업 파일 목록(같은 이름·크기의 중복 업로드는 최신 하나만)
const { json, db, dbError, verifySession } = require('./_lib');

async function list(req, res) {
  if (!verifySession(req)) return json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  try {
    const rows = await db('lesson_files?select=id,source_name,content_type,size_bytes,created_at&order=created_at.desc&limit=300');
    const seen = new Set();
    const files = [];
    for (const row of rows || []) {
      const key = `${row.source_name}|${row.size_bytes}`;
      if (seen.has(key)) continue;
      seen.add(key);
      files.push({ id: row.id, name: row.source_name, type: row.content_type, size: row.size_bytes, createdAt: row.created_at });
    }
    return json(res, 200, { files: files.slice(0, 80) });
  } catch (error) { return dbError(res, error); }
}

module.exports = { list };
