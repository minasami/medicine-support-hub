// API Gateway HTTP API v2. Identity comes only from the configured Lambda authorizer.
export const makeHandler = ({ pool, enabled = process.env.PHARMALINK_ENABLED === 'true' }) => async event => {
  const response = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
  if (!enabled) return response(503, { error: 'Pharmalink is disabled' });
  const identity = event.requestContext?.authorizer?.lambda;
  if (identity?.authProvider !== 'appwrite' || typeof identity.authSubject !== 'string' || !identity.authSubject || identity.authSubject.length > 256)
    return response(401, { error: 'Authentication required' });
  let db;
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const uuid = value => { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value ?? '')) fail(400, 'Invalid identifier'); return value; };
  const body = allowed => {
    if (event.isBase64Encoded || typeof event.body !== 'string' || Buffer.byteLength(event.body) > 25000) fail(400, 'Invalid request body');
    let value; try { value = JSON.parse(event.body); } catch { fail(400, 'Invalid JSON'); }
    if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).some(k => !allowed.includes(k))) fail(400, 'Unexpected request fields');
    return value;
  };
  const text = (value, max, optional = false) => {
    if (optional && value === undefined) return '';
    if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > max) fail(400, 'Invalid text');
    return value.trim();
  };
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    // Shared core contract (infra/aws-core): definer lookup, then transaction-local msh.user_id for RLS.
    const { rows: users } = await db.query('SELECT core.resolve_user($1,$2) AS id', [identity.authProvider, identity.authSubject]);
    const actor = users[0]?.id;
    if (!actor) fail(403, 'Active shared user required');
    await db.query("SELECT set_config('msh.user_id',$1,true)", [actor]);
    const recruit = async company => {
      const { rows } = await db.query('SELECT pharmalink.can_recruit($1::uuid) AS allowed', [company]);
      if (!rows[0]?.allowed) fail(403, 'Active company membership and Pharmalink recruiter role required');
    };
    let result, status = 200;
    switch (event.routeKey) {
      case 'GET /pharmalink/jobs': {
        const raw = event.queryStringParameters?.limit ?? '50';
        if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > 100) fail(400, 'Limit must be 1–100');
        result = (await db.query("SELECT id,company_id,title,description,status,created_at FROM pharmalink.jobs WHERE status='published' ORDER BY created_at DESC,id LIMIT $1", [Number(raw)])).rows;
        break;
      }
      case 'POST /pharmalink/jobs': {
        const b = body(['company_id', 'title', 'description']);
        const company = uuid(b.company_id), title = text(b.title, 200), description = text(b.description, 20000);
        await recruit(company);
        result = (await db.query('INSERT INTO pharmalink.jobs(company_id,created_by,title,description) VALUES($1,$2,$3,$4) RETURNING *', [company, actor, title, description])).rows[0];
        status = 201; break;
      }
      case 'POST /pharmalink/jobs/{jobId}/applications': {
        const jobId = uuid(event.pathParameters?.jobId), b = body(['cover_note']);
        const cover = text(b.cover_note, 20000, true);
        const job = (await db.query("SELECT id,company_id FROM pharmalink.jobs WHERE id=$1 AND status='published'", [jobId])).rows[0];
        if (!job) fail(404, 'Job not found');
        result = (await db.query('INSERT INTO pharmalink.applications(job_id,company_id,applicant_id,cover_note) VALUES($1,$2,$3,$4) RETURNING *', [jobId, job.company_id, actor, cover])).rows[0];
        status = 201; break;
      }
      case 'GET /pharmalink/jobs/{jobId}/applications': {
        const job = (await db.query('SELECT id,company_id FROM pharmalink.jobs WHERE id=$1', [uuid(event.pathParameters?.jobId)])).rows[0];
        if (!job) fail(404, 'Job not found');
        await recruit(job.company_id);
        result = (await db.query('SELECT * FROM pharmalink.applications WHERE job_id=$1 ORDER BY created_at DESC,id LIMIT 100', [job.id])).rows;
        break;
      }
      case 'PATCH /pharmalink/applications/{applicationId}': {
        const id = uuid(event.pathParameters?.applicationId), b = body(['status']);
        if (!['reviewing', 'shortlisted', 'rejected'].includes(b.status)) fail(400, 'Invalid review status');
        const application = (await db.query('SELECT id,company_id FROM pharmalink.applications WHERE id=$1', [id])).rows[0];
        if (!application) fail(404, 'Application not found');
        await recruit(application.company_id);
        result = (await db.query('UPDATE pharmalink.applications SET status=$1,reviewed_by=$2 WHERE id=$3 RETURNING *', [b.status, actor, id])).rows[0];
        if (!result) fail(403, 'Review denied');
        break;
      }
      default: fail(404, 'Route not found');
    }
    await db.query('COMMIT');
    return response(status, { data: result });
  } catch (error) {
    if (db) { try { await db.query('ROLLBACK'); } catch { /* release broken connection below */ } }
    const status = error.status ?? ({ '42501': 403, '23505': 409, '23503': 400, '23514': 400, '22P02': 400 }[error.code] ?? 500);
    return response(status, { error: error.status ? error.message : ({ 403: 'Access denied', 409: 'Already exists', 400: 'Invalid request' }[status] ?? 'Request failed') });
  } finally { db?.release(); }
};
