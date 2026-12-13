const crypto = require('node:crypto');
const { json, body, db, dbError, ipHash, createSession, setSessionCookie } = require('../_lib');

function safeCompare(left, right) {
  const a = Buffer.from(left || '', 'utf8');
  const b = Buffer.from(right || '', 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  if (!process.env.TEACHER_PASSWORD) return json(res, 503, { error: 'Vercel에 교사 비밀번호를 설정해 주세요.' });
  const hash = ipHash(req);
  let payload;
  try { payload = await body(req, 1000); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const password = typeof payload.password === 'string' ? payload.password.slice(0, 128) : '';

  // A valid password should still let the teacher in if the optional lockout
  // table has not been created yet. Failed attempts remain database-backed.
  if (!safeCompare(password, process.env.TEACHER_PASSWORD)) {
    const filter = `ip_hash=eq.${hash}&select=failures,locked_until`;
    let attempt;
    try {
      const rows = await db(`teacher_login_attempts?${filter}`);
      attempt = rows?.[0] || { failures: 0, locked_until: null };
    } catch (error) { return dbError(res, error); }
    const lockedUntil = attempt.locked_until ? Date.parse(attempt.locked_until) : 0;
    if (lockedUntil > Date.now()) {
      return json(res, 429, { error: '비밀번호를 5회 틀려 1분간 로그인이 잠겼어요.', retryAfter: Math.ceil((lockedUntil - Date.now()) / 1000) });
    }
    const failures = (Number(attempt.failures) || 0) + 1;
    const locked = failures >= 5;
    const row = { ip_hash: hash, failures: locked ? 0 : failures, locked_until: locked ? new Date(Date.now() + 60_000).toISOString() : null };
    try {
      await db('teacher_login_attempts?on_conflict=ip_hash', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(row)
      });
    } catch (error) { return dbError(res, error); }
    return locked
      ? json(res, 429, { error: '비밀번호를 5회 틀려 1분간 로그인이 잠겼어요.', retryAfter: 60 })
      : json(res, 401, { error: `비밀번호가 맞지 않아요. ${5 - failures}회 더 시도할 수 있어요.`, attemptsLeft: 5 - failures });
  }

  try {
    // Reset old failure counters when the optional lock table exists, but do
    // not block a correct-password login just because the table is missing.
    try { await db(`teacher_login_attempts?ip_hash=eq.${hash}`, { method: 'DELETE' }); }
    catch (error) {
      console.error('Could not clear teacher login attempts; continuing valid login.');
    }
    const token = createSession();
    setSessionCookie(req, res, token, 8 * 60 * 60);
    return json(res, 200, { authenticated: true });
  } catch (error) { return dbError(res, error); }
};
