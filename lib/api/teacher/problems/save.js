const { json, body, db, dbError, verifySession } = require('../../_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 요청입니다.' }, { Allow: 'POST' });
  const session = verifySession(req);
  if (!session) return json(res, 401, { error: '교사 로그인 후 다시 시도해 주세요.' });
  let payload;
  try { payload = await body(req, 40_000); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const fileId = typeof payload.fileId === 'string' ? payload.fileId : '';
  const problems = Array.isArray(payload.problems) ? payload.problems.slice(0, 20) : [];
  if (!/^[0-9a-f-]{36}$/i.test(fileId) || !problems.length) return json(res, 400, { error: '파일과 저장할 문제를 선택해 주세요.' });

  let stage = '원본 파일 확인';
  try {
    const files = await db(`lesson_files?id=eq.${encodeURIComponent(fileId)}&select=id,source_name&limit=1`);
    const file = files?.[0];
    if (!file) return json(res, 404, { error: '업로드한 원본 파일이 만료됐어요. 다시 올려 주세요.' });
    const clean = problems.map((problem, index) => ({
      id: `${Date.now().toString(36)}${index.toString(36)}${require('node:crypto').randomBytes(5).toString('hex')}`.slice(0, 24),
      source_file_id: fileId,
      source_name: file.source_name,
      source_number: String(problem.source_number || String(index + 1)).slice(0, 40),
      unit: String(problem.unit || '').trim().slice(0, 100),
      question: String(problem.question || '').trim().slice(0, 2200),
      answer: String(problem.answer || '').trim().slice(0, 500),
      solution_steps: Array.isArray(problem.solution_steps) ? problem.solution_steps.slice(0, 12).map(step => String(step).slice(0, 700)) : [],
      difficulty: ['하', '중', '상'].includes(problem.difficulty) ? problem.difficulty : '중',
      variable_rule: String(problem.variable_rule || '').trim().slice(0, 300),
      has_figure: Boolean(problem.has_figure),
      visual_description: String(problem.visual_description || '').trim().slice(0, 500),
      source_page: Number.isInteger(Number(problem.source_page)) && Number(problem.source_page) > 0 ? Number(problem.source_page) : null,
      figure_box: Array.isArray(problem.figure_box) && problem.figure_box.length === 4 && problem.figure_box.every(v => Number.isFinite(Number(v))) ? problem.figure_box.map(v => Math.min(1000, Math.max(0, Math.round(Number(v))))) : null,
      answer_source: ['source', 'derived', 'unknown'].includes(problem.answer_source) ? problem.answer_source : 'unknown',
      needs_review: Boolean(problem.needs_review) || !String(problem.answer || '').trim(),
      twin_count: 0,
      is_approved: false,
      created_by: session.sid
    }));
    if (clean.some(problem => !problem.question || !problem.answer || !problem.unit)) {
      return json(res, 400, { error: '저장할 각 문제에 단원명, 문제, 정답이 필요해요. 추출된 내용을 확인해 주세요.' });
    }
    stage = 'original_problems 테이블 저장';
    const rows = await db('original_problems', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(clean)
    });
    if (!rows?.length) return json(res, 502, { error: 'Supabase가 문제 저장 결과를 돌려주지 않았어요.', stage, detail: '삽입된 행이 0개입니다. 테이블 권한과 반환 설정을 확인해 주세요.' });
    return json(res, 201, { saved: rows.length, problems: rows });
  } catch (error) {
    if (error.message === 'SUPABASE_NOT_CONFIGURED') return dbError(res, error);
    if ((error.status === 404 || error.status === 400) && error.resource && error.resource.split('?')[0] !== 'original_problems') {
      const resource = error.resource.split('?')[0];
      return json(res, 503, { error: `Supabase의 ${resource} 테이블을 찾지 못했어요. 먼저 파일 업로드 저장 구성을 확인해 주세요.`, stage, detail: error.providerMessage || '' });
    }
    if (error.status === 404 || error.status === 400) {
      const providerMessage = String(error.providerMessage || '');
      if (/column .* does not exist|Could not find the .* column/i.test(providerMessage)) {
        return json(res, 503, { error: 'original_problems 테이블의 열 구성이 오래됐어요. supabase-original-problems.sql을 SQL Editor에서 실행해 주세요.', stage, detail: providerMessage });
      }
      return json(res, 503, { error: '원본문제 저장용 public.original_problems 테이블이 없거나 구조가 맞지 않아요. supabase-original-problems.sql을 Supabase SQL Editor에서 실행해 주세요.', stage, detail: providerMessage });
    }
    if (error.status === 401 || error.status === 403) {
      const providerMessage = String(error.providerMessage || '');
      if (/permission denied|not authorized|insufficient privilege/i.test(providerMessage)) {
        return json(res, 503, { error: 'Supabase 서버 역할에 original_problems 테이블 저장 권한이 없어요. 최신 supabase-schema.sql의 service_role 권한 부분을 SQL Editor에서 실행해 주세요.', stage, detail: providerMessage });
      }
      return dbError(res, error);
    }
    const detail = String(error.providerMessage || error.message || error.name || '원인을 알 수 없는 오류').replace(/[\r\n]+/g, ' ').slice(0, 240);
    console.error(`Original problem save failed at ${stage}: ${error.name || 'Error'} (${detail})`);
    return json(res, 502, { error: '추출한 문제를 Supabase에 저장하지 못했어요.', stage, detail });
  }
};
