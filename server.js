const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const apiRoutes = new Map([
  ['GET /api/status', require('./api/status')],
  ['POST /api/hint', require('./api/hint')],
  ['GET /api/teacher/session', require('./api/teacher/session')],
  ['POST /api/teacher/login', require('./api/teacher/login')],
  ['POST /api/teacher/logout', require('./api/teacher/logout')],
  ['POST /api/teacher/escape-room/upload', require('./api/teacher/escape-room/upload')],
  ['POST /api/teacher/escape-room/generate', require('./api/teacher/escape-room/generate')],
  ['POST /api/teacher/escape-room/publish', require('./api/teacher/escape-room/publish')],
  ['POST /api/teacher/lesson-sheet/publish', require('./api/teacher/lesson-sheet/publish')],
  ['GET /api/escape-room', require('./api/escape-room')],
  ['POST /api/escape-room/check', require('./api/escape-room/check')],
  ['GET /api/lesson-sheet', require('./api/lesson-sheet')],
  ['POST /api/lesson-sheet/check', require('./api/lesson-sheet/check')]
]);

function serveStatic(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); }
  catch {
    res.writeHead(400);
    return res.end('Bad request');
  }
  const requested = decoded === '/' ? '/index.html' : decoded;
  const filePath = path.resolve(ROOT, `.${requested}`);
  if (!filePath.startsWith(`${ROOT}${path.sep}`) || requested.split('/').some(part => part.startsWith('.'))) {
    res.writeHead(404);
    return res.end('Not found');
  }
  fs.readFile(filePath, (error, contents) => {
    if (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500);
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=300'
    });
    if (req.method === 'HEAD') return res.end();
    res.end(contents);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const api = apiRoutes.get(`${req.method} ${url.pathname}`);
  if (api) return void api(req, res);
  if (url.pathname.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ error: '요청한 API를 찾을 수 없습니다.' }));
  }
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname);
  res.writeHead(405, { Allow: 'GET, HEAD' });
  res.end('Method not allowed');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`MathQuest preview listening on 0.0.0.0:${PORT}`);
  console.log(`Server integrations configured: Supabase=${Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)}, Upstage=${Boolean(process.env.UPSTAGE_API_KEY)}, teacher password=${Boolean(process.env.TEACHER_PASSWORD)}`);
});
