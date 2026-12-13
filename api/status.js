const { json } = require('./_lib');

module.exports = (req, res) => {
  json(res, 200, {
    configured: Boolean(process.env.UPSTAGE_API_KEY),
    provider: 'Upstage',
    model: 'solar-pro-4',
    databaseConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)
  });
};
