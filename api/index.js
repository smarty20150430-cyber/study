const { json } = require('../lib/api/_lib');
const twins = require('../lib/api/twins');
const career = require('../lib/api/career');
const students = require('../lib/api/students');
const escapeSaved = require('../lib/api/escape-saved');
const files = require('../lib/api/files');
const materials = require('../lib/api/materials');

const routes = new Map([
  ['GET /api/status', require('../lib/api/status')],
  ['POST /api/hint', require('../lib/api/hint')],
  ['GET /api/teacher/session', require('../lib/api/teacher/session')],
  ['POST /api/teacher/login', require('../lib/api/teacher/login')],
  ['POST /api/teacher/logout', require('../lib/api/teacher/logout')],
  ['POST /api/teacher/escape-room/upload', require('../lib/api/teacher/escape-room/upload')],
  ['POST /api/teacher/escape-room/generate', require('../lib/api/teacher/escape-room/generate')],
  ['POST /api/teacher/escape-room/publish', require('../lib/api/teacher/escape-room/publish')],
  ['POST /api/teacher/problems/extract', require('../lib/api/teacher/problems/extract')],
  ['POST /api/teacher/problems/save', require('../lib/api/teacher/problems/save')],
  ['POST /api/teacher/lesson-sheet/publish', require('../lib/api/teacher/lesson-sheet/publish')],
  ['POST /api/teacher/concept-note/publish', require('../lib/api/teacher/concept-note/publish')],
  ['GET /api/escape-room', require('../lib/api/escape-room')],
  ['POST /api/escape-room/check', require('../lib/api/escape-room/check')],
  ['GET /api/lesson-sheet', require('../lib/api/lesson-sheet')],
  ['POST /api/lesson-sheet/check', require('../lib/api/lesson-sheet/check')],
  ['GET /api/concept-note', require('../lib/api/concept-note')],
  ['GET /api/teacher/problems', twins.listProblems],
  ['POST /api/teacher/problems/twins', twins.listTwins],
  ['POST /api/teacher/problems/twins/generate', twins.generateTwins],
  ['POST /api/teacher/problems/twins/review', twins.reviewTwins],
  ['GET /api/twin-problems', twins.publicTwins],
  ['POST /api/twin-problems/check', twins.checkTwin],
  ['POST /api/teacher/career-mission/publish', career.publish],
  ['GET /api/career-mission', career.show],
  ['POST /api/career-mission/check', career.check],
  ['GET /api/teacher/students', students.list],
  ['POST /api/teacher/students/save', students.save],
  ['POST /api/teacher/students/update', students.update],
  ['POST /api/teacher/students/regenerate', students.regenerate],
  ['POST /api/teacher/students/delete', students.remove],
  ['POST /api/student/login', students.login],
  ['GET /api/teacher/escape-room/sources', escapeSaved.sources],
  ['POST /api/teacher/escape-room/from-saved', escapeSaved.fromSaved],
  ['GET /api/teacher/files', files.list],
  ['POST /api/teacher/materials', materials.list],
  ['POST /api/teacher/materials/get', materials.get],
  ['POST /api/teacher/materials/visibility', materials.visibility],
  ['POST /api/teacher/materials/delete', materials.remove],
  ['GET /api/student/materials', materials.studentList]
]);

module.exports = (req, res) => {
  const requestUrl = new URL(req.url, 'https://vercel.invalid');
  const routedPath = requestUrl.searchParams.get('action');
  const pathname = routedPath ? new URL(routedPath, 'https://vercel.invalid').pathname : requestUrl.pathname;
  const handler = routes.get(`${req.method} ${pathname}`);
  if (!handler) return json(res, 404, { error: '요청한 API를 찾을 수 없습니다.' });
  return handler(req, res);
};
