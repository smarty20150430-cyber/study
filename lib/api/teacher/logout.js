const { json, setSessionCookie } = require('../_lib');

module.exports = (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  setSessionCookie(req, res, '', 0);
  json(res, 200, { authenticated: false });
};
