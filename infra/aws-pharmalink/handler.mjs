// Pharmalink jobs API (pure logic; db injected). Routes (HTTP API payload v2):
//   GET  /pharmalink/jobs                                   public list of published vacancies
//   GET  /pharmalink/me                                     caller's active company memberships + Pharmalink roles
//   POST /pharmalink/jobs                                   publish a vacancy  (recruiter/company_admin of companyId)
//   POST /pharmalink/jobs/{id}/applications                 apply              (any signed-in user)
//   GET  /pharmalink/companies/{id}/applications            review queue       (recruiter/company_admin of that company)
//   POST /pharmalink/applications/{id}/decision             recruitment decision, audited
// Identity comes ONLY from requestContext.authorizer.lambda.userId (set by authorizer.mjs after verifying the
// Appwrite JWT). Every query runs inside db.tx(userId, ...) which sets app.user_id so Postgres RLS re-checks scope.
// Errors are explicit ({error, code}); there is no empty-success fallback.
export const RECRUITING_ROLES = ['company_admin', 'recruiter'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISIONS = new Set(['reviewing', 'shortlisted', 'rejected', 'hired']);
const EMPLOYMENT = new Set(['full_time', 'part_time', 'contract', 'internship', 'temporary']);
const WORKPLACE = new Set(['on_site', 'hybrid', 'remote']);

export class ApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
const json = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
const fail = (status, code, message) => { throw new ApiError(status, code, message); };

export function userFromEvent(ev) {
  const id = ev?.requestContext?.authorizer?.lambda?.userId;
  return typeof id === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(id) ? id : null;
}
function body(ev) {
  if (!ev.body) return {};
  try { const raw = ev.isBase64Encoded ? Buffer.from(ev.body, 'base64').toString('utf8') : ev.body; const b = JSON.parse(raw); return b && typeof b === 'object' ? b : fail(400, 'invalid_body'); }
  catch (e) { if (e instanceof ApiError) throw e; fail(400, 'invalid_json'); }
}
const str = (v, min, max, field) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min || s.length > max) fail(400, 'invalid_field', `${field} must be ${min}-${max} characters`);
  return s || null;
};

/** Company scope check (Lambda layer). Distinguishes no membership / revoked / missing Pharmalink role. */
export async function requireCompanyRole(q, userId, companyId, roles = RECRUITING_ROLES) {
  const { rows } = await q(`SELECT m.status, coalesce(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
    FROM core.memberships m LEFT JOIN pharmalink.company_roles r ON r.company_id = m.company_id AND r.user_id = m.user_id
    WHERE m.company_id = $1 AND m.user_id = $2 GROUP BY m.status`, [companyId, userId]);
  if (!rows.length) fail(403, 'not_company_member', 'You are not a member of this company');
  if (rows[0].status !== 'active') fail(403, 'membership_revoked', 'Your membership of this company has been revoked');
  if (!rows[0].roles.some(r => roles.includes(r))) fail(403, 'missing_role', 'A Pharmalink recruiter role is required for this company');
}
const audit = (q, actor, companyId, entity, entityId, action, detail = {}) =>
  q(`INSERT INTO pharmalink.audit (actor_id, company_id, entity, entity_id, action, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
    [actor, companyId, entity, entityId, action, JSON.stringify(detail)]);
const ensureUser = (q, userId) => q(`INSERT INTO core.users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [userId]);

export function makeHandler({ db, enabled = process.env.PHARMALINK_ENABLED === 'true', log = console }) {
  return async (ev) => {
    if (!enabled) return json(404, { error: 'Pharmalink AWS API is disabled', code: 'disabled' });
    const method = ev?.requestContext?.http?.method || 'GET';
    const path = String(ev?.rawPath || '').replace(/\/+$/, '');
    const userId = userFromEvent(ev);
    const authed = () => userId || fail(401, 'unauthenticated', 'Sign in is required');
    let m;
    try {
      if (method === 'GET' && path === '/pharmalink/jobs') {
        const rows = await db.tx(userId, q => q(`SELECT j.id, j.company_id, c.display_name AS company_name, c.slug AS company_slug, j.title,
            j.employment_type, j.workplace_type, j.city, j.country, j.description, j.requirements, j.skills, j.status, j.published_at, j.closes_at
          FROM pharmalink.jobs j JOIN core.companies c ON c.id = j.company_id
          WHERE j.status = 'published' AND (j.closes_at IS NULL OR j.closes_at > now()) ORDER BY j.published_at DESC LIMIT 100`).then(r => r.rows));
        return json(200, { jobs: rows });
      }
      if (method === 'GET' && path === '/pharmalink/me') {
        const uid = authed();
        const rows = await db.tx(uid, async q => { await ensureUser(q, uid); return (await q(`SELECT m.company_id, c.display_name AS company_name, m.role AS membership_role,
            coalesce(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS pharmalink_roles
          FROM core.memberships m JOIN core.companies c ON c.id = m.company_id
          LEFT JOIN pharmalink.company_roles r ON r.company_id = m.company_id AND r.user_id = m.user_id
          WHERE m.user_id = $1 AND m.status = 'active' GROUP BY m.company_id, c.display_name, m.role`, [uid])).rows; });
        return json(200, { userId: uid, companies: rows });
      }
      if (method === 'POST' && path === '/pharmalink/jobs') {
        const uid = authed(); const b = body(ev);
        if (!UUID.test(String(b.companyId || ''))) fail(400, 'invalid_field', 'companyId is required');
        const employment = b.employmentType ?? 'full_time', workplace = b.workplaceType ?? 'on_site';
        if (!EMPLOYMENT.has(employment) || !WORKPLACE.has(workplace)) fail(400, 'invalid_field', 'Unknown employment or workplace type');
        const skills = Array.isArray(b.skills) ? b.skills.map(s => String(s).trim()).filter(Boolean).slice(0, 30) : [];
        const closes = b.closesAt ? new Date(b.closesAt) : null;
        if (closes && (isNaN(closes) || closes <= new Date())) fail(400, 'invalid_field', 'closesAt must be in the future');
        const fields = { title: str(b.title, 3, 200, 'title'), description: str(b.description, 10, 10000, 'description'),
          requirements: str(b.requirements ?? '', 0, 5000, 'requirements'), city: str(b.city ?? '', 0, 120, 'city'), country: str(b.country ?? '', 0, 120, 'country') };
        const job = await db.tx(uid, async q => {
          await requireCompanyRole(q, uid, b.companyId);
          const { rows } = await q(`INSERT INTO pharmalink.jobs (company_id, posted_by, title, description, requirements, employment_type, workplace_type, city, country, skills, status, published_at, closes_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'published',now(),$11) RETURNING id, company_id, title, status, published_at`,
            [b.companyId, uid, fields.title, fields.description, fields.requirements, employment, workplace, fields.city, fields.country, skills, closes]);
          await audit(q, uid, b.companyId, 'job', rows[0].id, 'published', { title: fields.title });
          return rows[0];
        });
        return json(201, { job });
      }
      if (method === 'POST' && (m = path.match(/^\/pharmalink\/jobs\/([^/]+)\/applications$/))) {
        const uid = authed(); const b = body(ev); const jobId = m[1];
        if (!UUID.test(jobId)) fail(404, 'job_not_found');
        const cover = str(b.coverNote ?? '', 0, 4000, 'coverNote');
        const application = await db.tx(uid, async q => {
          await ensureUser(q, uid);
          const job = (await q(`SELECT id, company_id FROM pharmalink.jobs WHERE id = $1 AND status = 'published' AND (closes_at IS NULL OR closes_at > now())`, [jobId])).rows[0];
          if (!job) fail(404, 'job_not_found', 'This vacancy does not exist or is closed');
          const ins = await q(`INSERT INTO pharmalink.applications (job_id, applicant_id, cover_note) VALUES ($1,$2,$3)
            ON CONFLICT (job_id, applicant_id) DO NOTHING RETURNING id, job_id, status, created_at`, [jobId, uid, cover]);
          if (!ins.rows.length) fail(409, 'already_applied', 'You have already applied to this vacancy');
          await audit(q, uid, job.company_id, 'application', ins.rows[0].id, 'submitted');
          return ins.rows[0];
        });
        return json(201, { application });
      }
      if (method === 'GET' && (m = path.match(/^\/pharmalink\/companies\/([^/]+)\/applications$/))) {
        const uid = authed(); const companyId = m[1];
        if (!UUID.test(companyId)) fail(403, 'not_company_member');
        const rows = await db.tx(uid, async q => {
          await requireCompanyRole(q, uid, companyId);
          return (await q(`SELECT a.id, a.job_id, j.title AS job_title, a.applicant_id, a.cover_note, a.status, a.created_at, a.decided_at
            FROM pharmalink.applications a JOIN pharmalink.jobs j ON j.id = a.job_id WHERE j.company_id = $1 ORDER BY a.created_at DESC LIMIT 200`, [companyId])).rows;
        });
        return json(200, { applications: rows });
      }
      if (method === 'POST' && (m = path.match(/^\/pharmalink\/applications\/([^/]+)\/decision$/))) {
        const uid = authed(); const b = body(ev); const appId = m[1];
        if (!UUID.test(appId)) fail(404, 'application_not_found');
        if (!DECISIONS.has(b.status)) fail(400, 'invalid_field', 'status must be reviewing, shortlisted, rejected or hired');
        const note = str(b.note ?? '', 0, 1000, 'note');
        const application = await db.tx(uid, async q => {
          // RLS hides applications outside the caller's companies, so unknown and foreign ids both get 403 (no existence leak).
          const companyId = (await q(`SELECT pharmalink.job_company(job_id) AS company_id FROM pharmalink.applications WHERE id = $1`, [appId])).rows[0]?.company_id;
          if (!companyId) fail(403, 'not_company_member', 'You cannot review this application');
          await requireCompanyRole(q, uid, companyId);
          const { rows } = await q(`UPDATE pharmalink.applications SET status = $2, decided_by = $3, decided_at = now(), updated_at = now()
            WHERE id = $1 AND status <> 'withdrawn' RETURNING id, job_id, status, decided_at`, [appId, b.status, uid]);
          if (!rows.length) fail(409, 'application_not_reviewable');
          await audit(q, uid, companyId, 'application', appId, `decision:${b.status}`, note ? { note } : {});
          return rows[0];
        });
        return json(200, { application });
      }
      return json(404, { error: 'Not found', code: 'not_found' });
    } catch (e) {
      if (e instanceof ApiError) return json(e.status, { error: e.message, code: e.code });
      if (e && e.code === '42501') return json(403, { error: 'Forbidden by row-level security', code: 'rls_denied' });
      log.error('pharmalink api', e?.message);
      return json(500, { error: 'Internal error', code: 'internal' });
    }
  };
}
