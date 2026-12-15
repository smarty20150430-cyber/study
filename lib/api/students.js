// 학생 등록(학번·이름)과 3자리 입장 코드: 교사용 관리 API + 학생 입장 API
const crypto = require('node:crypto');
const { json, body, db, dbError, verifySession, rateLimit } = require('./_lib');

const NO_RE = /^[0-9A-Za-z-]{1,20}$/;
const CODE_RE = /^[0-9]{3}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

function requireTeacher(req, res) {
  if (verifySession(req)) return true;
  json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  return false;
}
async function readBody(req, res, limit = 200_000) {
  try { return await body(req, limit); } catch (error) { json(res, error.status || 400, { error: error.message }); return null; }
}
const cleanNo = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '').slice(0, 20);
const cleanName = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 30);
const cleanCode = value => {
  const digits = String(value ?? '').normalize('NFKC').replace(/\D/g, '');
  return digits ? digits.padStart(3, '0').slice(-3) : '';
};

async function listAll() {
  return (await db('study_students?select=id,student_no,name,entry_code,created_at,updated_at,last_login_at&order=student_no.asc&limit=2000')) || [];
}

// 이미 쓰인 코드와 겹치지 않는 3자리 코드를 무작위로 고릅니다(000~999).
function makeCodePicker(used) {
  const taken = new Set(used);
  return () => {
    if (taken.size >= 1000) throw Object.assign(new Error('3자리 입장 코드 1000개를 모두 사용했어요.'), { status: 409 });
    let code;
    do { code = String(crypto.randomInt(0, 1000)).padStart(3, '0'); } while (taken.has(code));
    taken.add(code);
    return code;
  };
}

// GET /api/teacher/students
async function list(req, res) {
  if (!requireTeacher(req, res)) return;
  try { return json(res, 200, { students: await listAll() }); } catch (error) { return dbError(res, error); }
}

// POST /api/teacher/students/save — 한 명 또는 일괄 등록(학번 기준 덮어쓰기)
async function save(req, res) {
  if (!requireTeacher(req, res)) return;
  const payload = await readBody(req, res);
  if (!payload) return;
  const input = Array.isArray(payload.students) ? payload.students.slice(0, 1000) : [];
  if (!input.length) return json(res, 400, { error: '등록할 학생이 없어요.' });
  const errors = [];
  const rows = [];
  const seenNo = new Set(), seenCode = new Set();
  input.forEach((item, index) => {
    const line = item?.line || index + 1;
    const studentNo = cleanNo(item?.student_no);
    const name = cleanName(item?.name);
    const code = cleanCode(item?.entry_code);
    if (!NO_RE.test(studentNo)) return errors.push(`${line}번째 줄: 학번을 확인해 주세요.`);
    if (!name) return errors.push(`${line}번째 줄(${studentNo}): 이름이 비어 있어요.`);
    if (seenNo.has(studentNo)) return errors.push(`${line}번째 줄: 학번 ${studentNo}가 파일에 두 번 있어요.`);
    if (code && seenCode.has(code)) return errors.push(`${line}번째 줄: 입장 코드 ${code}가 파일에 두 번 있어요.`);
    seenNo.add(studentNo); if (code) seenCode.add(code);
    rows.push({ student_no: studentNo, name, entry_code: code });
  });
  if (errors.length) return json(res, 400, { error: errors.slice(0, 8).join('\n'), errors });
  try {
    const existing = await listAll();
    const byNo = new Map(existing.map(s => [s.student_no, s]));
    // 다른 학생이 이미 쓰는 코드는 쓸 수 없어요.
    for (const row of rows) {
      if (!row.entry_code) continue;
      const owner = existing.find(s => s.entry_code === row.entry_code);
      if (owner && owner.student_no !== row.student_no) return json(res, 409, { error: `입장 코드 ${row.entry_code}는 이미 ${owner.student_no} ${owner.name} 학생이 쓰고 있어요.` });
    }
    const keepCodes = existing.filter(s => !seenNo.has(s.student_no)).map(s => s.entry_code);
    const pick = makeCodePicker([...keepCodes, ...rows.map(r => r.entry_code).filter(Boolean)]);
    let created = 0, updated = 0;
    const upserts = rows.map(row => {
      const prev = byNo.get(row.student_no);
      if (prev) updated++; else created++;
      return { student_no: row.student_no, name: row.name, entry_code: row.entry_code || prev?.entry_code || pick(), updated_at: new Date().toISOString() };
    });
    await db('study_students?on_conflict=student_no', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(upserts)
    });
    return json(res, 200, { created, updated, students: await listAll() });
  } catch (error) {
    if (error.status === 409) return json(res, 409, { error: error.message });
    if (/duplicate key|23505/.test(String(error.detail || error.message))) return json(res, 409, { error: '이미 다른 학생이 쓰는 입장 코드가 있어요. 코드를 바꾸거나 비워 두면 자동으로 만들어요.' });
    return dbError(res, error);
  }
}

// POST /api/teacher/students/update — 학번·이름·입장 코드 수정
async function update(req, res) {
  if (!requireTeacher(req, res)) return;
  const payload = await readBody(req, res, 2000);
  if (!payload) return;
  const id = String(payload.id || '');
  if (!UUID_RE.test(id)) return json(res, 400, { error: '수정할 학생을 찾을 수 없어요.' });
  const patch = { updated_at: new Date().toISOString() };
  if (payload.student_no !== undefined) {
    const no = cleanNo(payload.student_no);
    if (!NO_RE.test(no)) return json(res, 400, { error: '학번은 숫자·영문·하이픈 20자 이내로 입력해 주세요.' });
    patch.student_no = no;
  }
  if (payload.name !== undefined) {
    const name = cleanName(payload.name);
    if (!name) return json(res, 400, { error: '이름을 입력해 주세요.' });
    patch.name = name;
  }
  if (payload.entry_code !== undefined) {
    const raw = String(payload.entry_code).trim();
    if (!CODE_RE.test(raw)) return json(res, 400, { error: '입장 코드는 숫자 3자리(000~999)로 입력해 주세요.' });
    patch.entry_code = raw;
  }
  try {
    const all = await listAll();
    if (patch.entry_code) {
      const owner = all.find(s => s.entry_code === patch.entry_code && s.id !== id);
      if (owner) return json(res, 409, { error: `입장 코드 ${patch.entry_code}는 이미 ${owner.student_no} ${owner.name} 학생이 쓰고 있어요.` });
    }
    if (patch.student_no) {
      const owner = all.find(s => s.student_no === patch.student_no && s.id !== id);
      if (owner) return json(res, 409, { error: `학번 ${patch.student_no}는 이미 ${owner.name} 학생으로 등록돼 있어요.` });
    }
    const rows = await db(`study_students?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(patch) });
    if (!rows?.[0]) return json(res, 404, { error: '학생을 찾을 수 없어요.' });
    return json(res, 200, { student: rows[0] });
  } catch (error) { return dbError(res, error); }
}

// POST /api/teacher/students/regenerate — 선택 학생 코드 새로 만들기
async function regenerate(req, res) {
  if (!requireTeacher(req, res)) return;
  const payload = await readBody(req, res, 60_000);
  if (!payload) return;
  const ids = (Array.isArray(payload.ids) ? payload.ids : []).filter(id => UUID_RE.test(String(id))).slice(0, 1000);
  if (!ids.length) return json(res, 400, { error: '학생을 선택해 주세요.' });
  try {
    const all = await listAll();
    const targets = new Set(ids);
    const pick = makeCodePicker(all.map(s => s.entry_code));
    for (const id of ids) {
      await db(`study_students?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ entry_code: pick(), updated_at: new Date().toISOString() }) });
    }
    return json(res, 200, { students: await listAll(), changed: targets.size });
  } catch (error) { return error.status === 409 ? json(res, 409, { error: error.message }) : dbError(res, error); }
}

// POST /api/teacher/students/delete
async function remove(req, res) {
  if (!requireTeacher(req, res)) return;
  const payload = await readBody(req, res, 60_000);
  if (!payload) return;
  const ids = (Array.isArray(payload.ids) ? payload.ids : []).filter(id => UUID_RE.test(String(id))).slice(0, 1000);
  if (!ids.length) return json(res, 400, { error: '삭제할 학생을 선택해 주세요.' });
  try {
    await db(`study_students?id=in.(${ids.join(',')})`, { method: 'DELETE' });
    return json(res, 200, { students: await listAll() });
  } catch (error) { return dbError(res, error); }
}

// POST /api/student/login — 학번 + 3자리 입장 코드
async function login(req, res) {
  const payload = await readBody(req, res, 1000);
  if (!payload) return;
  const studentNo = cleanNo(payload.student_no);
  const code = String(payload.entry_code || '').trim();
  if (!NO_RE.test(studentNo) || !CODE_RE.test(code)) return json(res, 400, { error: '학번과 숫자 3자리 입장 코드를 입력해 주세요.' });
  try {
    // 교실은 한 IP를 같이 쓰므로, 학번별로 1분에 6번까지만 시도할 수 있게 합니다.
    if (!(await rateLimit(`student-login:${studentNo}`, req, 6, 60))) return json(res, 429, { error: '여러 번 틀려서 1분 동안 입장할 수 없어요. 잠시 뒤 다시 시도해 주세요.' });
    if (!(await rateLimit('student-login-ip', req, 200, 60))) return json(res, 429, { error: '입장 요청이 많아요. 잠시 뒤 다시 시도해 주세요.' });
    const rows = await db(`study_students?student_no=eq.${encodeURIComponent(studentNo)}&select=id,student_no,name,entry_code&limit=1`);
    const student = rows?.[0];
    const ok = student && crypto.timingSafeEqual(Buffer.from(student.entry_code), Buffer.from(code));
    if (!ok) return json(res, 401, { error: '학번 또는 입장 코드가 맞지 않아요. 선생님께 확인해 주세요.' });
    await db(`study_students?id=eq.${student.id}`, { method: 'PATCH', body: JSON.stringify({ last_login_at: new Date().toISOString() }) });
    return json(res, 200, { student: { student_no: student.student_no, name: student.name } });
  } catch (error) { return dbError(res, error); }
}

module.exports = { list, save, update, regenerate, remove, login };
