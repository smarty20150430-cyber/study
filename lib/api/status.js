const { json } = require('./_lib');

module.exports = (req, res) => {
  json(res, 200, {
    configured: Boolean(process.env.GEMINI_API_KEY),
    provider: 'Google AI Studio',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    databaseConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)
  });
};
