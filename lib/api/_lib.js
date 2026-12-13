const crypto = require('node:crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://iajeejdkocoiegztatex.supabase.co').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function json(res, status, data, headers = {}) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  if (typeof res.status === 'function' && typeof res.send === 'function') return res.status(status).send(JSON.stringify(data));
  res.writeHead(status);
  res.end(JSON.stringify(data));
}

async function body(req, limit = 1_000_000) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error('요청 파일이 너무 큽니다.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('요청 형식을 확인해 주세요.'), { status: 400 }); }
}

async function db(resource, options = {}) {
  if (!SERVICE_KEY) throw Object.assign(new Error('SUPABASE_NOT_CONFIGURED'), { status: 503 });
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${resource}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(options.timeout || 12_000)
  });
  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    let providerMessage = '';
    try {
      const parsed = JSON.parse(raw);
      providerMessage = String(parsed.message || parsed.error_description || parsed.error || '').slice(0, 180);
    } catch {
      providerMessage = raw.replace(/[\r\n]+/g, ' ').slice(0, 160);
    }
    console.error(`Supabase database returned HTTP ${response.status}${providerMessage ? `: ${providerMessage}` : ''}`);
    throw Object.assign(new Error(`SUPABASE_HTTP_${response.status}`), { status: response.status, providerMessage });
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function storageRequest(path, options = {}) {
  if (!SERVICE_KEY) throw Object.assign(new Error('SUPABASE_NOT_CONFIGURED'), { status: 503 });
  const response = await fetch(`${SUPABASE_URL}/storage/v1/${path}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      ...(options.headers || {})
    },
    signal: options.signal || AbortSignal.timeout(options.timeout || 20_000)
  });
  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    let providerMessage = '';
    try {
      const parsed = JSON.parse(raw);
      providerMessage = String(parsed.message || parsed.error || parsed.msg || '').slice(0, 240);
    } catch {
      providerMessage = raw.replace(/[\r\n]+/g, ' ').slice(0, 180);
    }
    console.error(`Supabase Storage returned HTTP ${response.status}${providerMessage ? `: ${providerMessage}` : ''}`);
    throw Object.assign(new Error(`SUPABASE_STORAGE_HTTP_${response.status}`), { status: response.status, providerMessage });
  }
  return response;
}

function dbError(res, error) {
  if (error.message === 'SUPABASE_NOT_CONFIGURED') {
    return json(res, 503, { error: 'Vercel에 Supabase 서버 키를 설정해 주세요.' });
  }
  if (error.status === 401 || error.status === 403) {
    if (/permission denied|not authorized|insufficient privilege/i.test(error.providerMessage || '')) {
      return json(res, 503, { error: 'Supabase가 테이블 접근 권한을 거부했어요. 최신 supabase-schema.sql을 SQL Editor에서 다시 실행해 서버 역할 권한을 추가해 주세요.', detail: error.providerMessage });
    }
    return json(res, 502, { error: 'Supabase 인증이 거부됐어요. Vercel의 SUPABASE_SERVICE_ROLE_KEY를 확인해 주세요. 공개용 anon/publishable 키가 아니라 서버 전용 secret/service_role 키를 넣어야 합니다.', detail: error.providerMessage || '', action: 'Vercel 환경 변수에서 키를 올바른 서버 키로 교체한 뒤 Production 배포를 다시 실행하세요.' });
  }
  if (error.status === 404 || error.status === 400) {
    return json(res, 503, { error: 'Supabase 테이블 설정이 필요합니다. supabase-schema.sql을 SQL Editor에서 실행해 주세요.' });
  }
  return json(res, 502, { error: '데이터베이스 연결을 확인해 주세요.' });
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  return (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : req.socket?.remoteAddress) || 'unknown';
}

function ipHash(req) {
  return crypto.createHash('sha256').update(clientIp(req)).digest('hex');
}

function cookieSecret() {
  return process.env.TEACHER_SESSION_SECRET || SERVICE_KEY || process.env.TEACHER_PASSWORD || '';
}

function sign(value) {
  return crypto.createHmac('sha256', cookieSecret()).update(value).digest('base64url');
}

function createSession() {
  const secret = cookieSecret();
  if (!secret) throw new Error('SESSION_SECRET_NOT_CONFIGURED');
  const data = Buffer.from(JSON.stringify({ sid: crypto.randomBytes(18).toString('hex'), exp: Date.now() + 8 * 60 * 60 * 1000 })).toString('base64url');
  return `${data}.${sign(data)}`;
}

function verifySession(req) {
  const token = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('mathquest_teacher_session='))?.slice('mathquest_teacher_session='.length);
  if (!token || !cookieSecret()) return null;
  const [data, signature] = token.split('.');
  if (!data || !signature) return null;
  const expected = Buffer.from(sign(data));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const session = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    return session.sid && session.exp > Date.now() ? session : null;
  } catch { return null; }
}

function setSessionCookie(req, res, token, maxAge) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const secure = req.socket?.encrypted || forwardedProto === 'https';
  const flags = [`mathquest_teacher_session=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
  if (secure) flags.push('Secure');
  res.setHeader('Set-Cookie', flags.join('; '));
}

async function rateLimit(scope, req, max, windowSeconds) {
  const now = Date.now();
  const windowStart = Math.floor(now / (windowSeconds * 1000)) * windowSeconds;
  const key = crypto.createHash('sha256').update(`${scope}:${clientIp(req)}`).digest('hex');
  const filter = `scope=eq.${encodeURIComponent(scope)}&ip_hash=eq.${key}&window_start=eq.${new Date(windowStart * 1000).toISOString()}&select=count`;
  const rows = await db(`api_rate_limits?${filter}`);
  const count = rows?.[0]?.count || 0;
  if (count >= max) return false;
  await db('api_rate_limits?on_conflict=scope,ip_hash,window_start', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ scope, ip_hash: key, window_start: new Date(windowStart * 1000).toISOString(), count: count + 1 })
  });
  return true;
}

module.exports = { json, body, db, storageRequest, dbError, clientIp, ipHash, verifySession, createSession, setSessionCookie, rateLimit, SUPABASE_URL };
