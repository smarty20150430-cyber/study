const { json, verifySession } = require('../_lib');

module.exports = (req, res) => {
  if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'GET' });
  json(res, 200, { authenticated: Boolean(verifySession(req)), configured: Boolean(process.env.TEACHER_PASSWORD) });
};
