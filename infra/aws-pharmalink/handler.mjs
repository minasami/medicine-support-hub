import { withActor, requireModuleRole, HttpError } from '../aws-core/lambda/auth.mjs';
import { TERMS_VERSION, FEE_RATE_PERCENT } from './terms.mjs';

const notifyBucket = process.env.NOTIFY_BUCKET;
// The Lambda nodejs22.x runtime ships AWS SDK v3 under /var/runtime/node_modules, which a bundled ESM
// file cannot reach by bare specifier. Loading it by path keeps the bundle free of a new dependency;
// the follow-up is to depend on @aws-sdk/client-s3 directly once the package has its own node_modules.
const loadS3 = async () => {
  if (!notifyBucket) return null;
  const mod = await import('/var/runtime/node_modules/@aws-sdk/client-s3/dist-cjs/index.js');
  return { s3: new mod.S3Client({}), PutObjectCommand: mod.PutObjectCommand };
};

// The employer notification is driven by an object in NOTIFY_BUCKET: the notifier Lambda reads it and
// sends the email. A failure here must never fail the application the candidate just submitted.
const enqueueApplication = async (db, { application, jobId, companyId, recipients: given }) => {
  if (!application?.id) return;
  try {
    const client = await loadS3();
    if (!client) return;
    const recipients = given ?? (await db.query('SELECT core.pharmalink_recipients($1) AS r', [companyId])).rows[0]?.r ?? [];
    if (!recipients.length) {
      // An application must never vanish quietly. With no recruiter address there is nobody to email, so say so
      // in the log with the ids an operator needs to reach the company another way. The application row stands.
      console.warn('notify skipped: no recruiter address for company',
        JSON.stringify({ applicationId: application.id, jobId, companyId }));
      return;
    }
    const job = (await db.query('SELECT title FROM pharmalink.jobs WHERE id=$1', [jobId])).rows[0];
    const company = (await db.query('SELECT name FROM core.companies WHERE id=$1', [companyId])).rows[0];
    await client.s3.send(new client.PutObjectCommand({
      Bucket: notifyBucket,
      Key: `applications/${application.id}.json`,
      Body: JSON.stringify({ application_id: application.id, job_id: jobId, job_title: job?.title, company_name: company?.name,
        applicant_name: application.applicant_name || 'A candidate', applicant_email: application.applicant_email || null,
        recipients }),
      ContentType: 'application/json'
    }));
  } catch (error) {
    console.error('notify enqueue failed', error?.message);
  }
};



// API Gateway HTTP API v2. Identity comes only from the configured Lambda authorizer.
export const makeHandler = ({ pool, enabled = process.env.PHARMALINK_ENABLED === 'true' }) => async event => {
  const response = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
  if (!enabled) return response(503, { error: 'MedS Hub Jobs is disabled' });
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
  // Publishing a posting is the moment the employer accepts the fee, so the version they accepted is required and
  // has to be the one this deployment knows. An old version is refused rather than silently upgraded: an employer
  // who accepted different words has not accepted these.
  const acceptedTerms = version => {
    if (typeof version !== 'string' || version !== TERMS_VERSION) fail(400, 'Accept the current MedS Hub Jobs fee terms to publish');
    return { version, at: new Date() };
  };
  // The salary is the employer's own figure for the first month, in EGP. It is the base of the fee, so it is
  // bounded and refused rather than rounded into something plausible. The bounds apply to the value that is
  // actually written, not to the one that arrived: 0.004 is above zero and still rounds to nothing, which the
  // database refuses, so it has to be refused here first as the field error it is.
  const salary = value => {
    const amount = typeof value === 'string' ? Number(value) : value;
    if (typeof amount !== 'number' || !Number.isFinite(amount)) fail(400, 'Enter the agreed first month salary in EGP');
    const rounded = Math.round(amount * 100) / 100;
    if (rounded < 0.01 || rounded > 10000000) fail(400, 'Enter the agreed first month salary in EGP');
    return rounded;
  };
  // The one route a signed-out visitor may read: published postings of verified companies, no identity,
  // no drafts, no applicants. It answers before withActor so a stranger never needs a token.
  if (event.routeKey === 'GET /pharmalink/public/jobs') {
    const raw = event.queryStringParameters?.limit ?? '50';
    if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > 100) return response(400, { error: 'Limit must be 1-100' });
    const db = await pool.connect();
    try {
      const { rows } = await db.query('SELECT id, title, description, company_name, created_at FROM pharmalink.public_jobs($1)', [Number(raw)]);
      return response(200, { data: rows });
    } catch {
      return response(500, { error: 'Request failed' });
    } finally { db.release(); }
  }
  // The second route a signed-out visitor may read: one product's reference price and supplier offers.
  // It answers before withActor, so no token is needed, and the database function returns display fields
  // only - no source URLs, no supplier contacts, no list ids, no other products.
  if (event.routeKey === 'GET /pharmalink/public/prices') {
    const medicineId = event.queryStringParameters?.medicine_id ?? '';
    if (typeof medicineId !== 'string' || !medicineId.trim() || medicineId.length > 120) {
      return response(400, { error: 'medicine_id is required' });
    }
    const db = await pool.connect();
    try {
      const { rows } = await db.query('SELECT pharmalink.public_price_comparison($1) AS data', [medicineId.trim()]);
      return response(200, { data: rows[0].data });
    } catch {
      return response(500, { error: 'Request failed' });
    } finally { db.release(); }
  }
  try {
    return await withActor(pool, event, async (db, actor) => {
      const recruit = company => requireModuleRole(db, company, 'pharmalink', ['recruiter']);
      // Drafting does not need a verified company: an employer that started itself writes postings while it
      // waits for the administrator. Publishing still goes through recruit().
      const draft = async company => {
        const { rows } = await db.query('SELECT pharmalink.can_draft($1) AS ok', [company]);
        if (!rows[0]?.ok) throw new HttpError(403, 'Active pharmalink recruiter role required');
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
          const b = body(['company_id', 'title', 'description', 'status', 'terms_version']);
          const company = uuid(b.company_id), title = text(b.title, 200), description = text(b.description, 20000);
          const jobStatus = b.status === undefined ? 'published' : String(b.status);
          if (!['draft', 'published'].includes(jobStatus)) fail(400, 'Invalid job status');
          // Publishing is where the fee is accepted, so a published posting carries the version it accepted and
          // the moment it did. A draft carries neither: nothing is owed for a posting nobody can see.
          const terms = jobStatus === 'published' ? acceptedTerms(b.terms_version) : null;
          // A draft needs the recruiter role only; a published posting needs a verified company.
          if (jobStatus === 'published') await recruit(company); else await draft(company);
          result = (await db.query('INSERT INTO pharmalink.jobs(company_id,created_by,title,description,status,terms_version,terms_accepted_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
            [company, actor, title, description, jobStatus, terms?.version ?? null, terms?.at ?? null])).rows[0];
          status = 201; break;
        }
        case 'PATCH /pharmalink/jobs/{jobId}': {
          const id = uuid(event.pathParameters?.jobId), b = body(['status', 'terms_version']);
          if (!['draft', 'published', 'closed'].includes(b.status)) fail(400, 'Invalid job status');
          const job = (await db.query('SELECT id,company_id,terms_version FROM pharmalink.jobs WHERE id=$1', [id])).rows[0];
          if (!job) fail(404, 'Job not found');
          // Publishing a draft is the one transition that needs a verified company; the row policy enforces
          // it again, so a direct API call cannot get around this check.
          if (b.status === 'published') await recruit(job.company_id); else await draft(job.company_id);
          // Going live again is a fresh acceptance, so the row keeps the version that was live when it did.
          const terms = b.status === 'published' ? acceptedTerms(b.terms_version) : null;
          result = (await db.query('UPDATE pharmalink.jobs SET status=$1, terms_version=COALESCE($2,terms_version), terms_accepted_at=COALESCE($3,terms_accepted_at) WHERE id=$4 RETURNING *',
            [b.status, terms?.version ?? null, terms?.at ?? null, id])).rows[0];
          if (!result) fail(403, 'Update denied');
          break;
        }
        case 'POST /pharmalink/jobs/{jobId}/close': {
          const id = uuid(event.pathParameters?.jobId);
          const job = (await db.query('SELECT id,company_id FROM pharmalink.jobs WHERE id=$1', [id])).rows[0];
          if (!job) fail(404, 'Job not found');
          await recruit(job.company_id);
          result = (await db.query("UPDATE pharmalink.jobs SET status='closed' WHERE id=$1 RETURNING *", [id])).rows[0];
          if (!result) fail(403, 'Update denied');
          break;
        }
        case 'POST /pharmalink/jobs/{jobId}/reopen': {
          const id = uuid(event.pathParameters?.jobId), b = body(['terms_version']);
          const job = (await db.query('SELECT id,company_id FROM pharmalink.jobs WHERE id=$1', [id])).rows[0];
          if (!job) fail(404, 'Job not found');
          await recruit(job.company_id);
          const terms = acceptedTerms(b.terms_version);
          result = (await db.query("UPDATE pharmalink.jobs SET status='published', terms_version=$2, terms_accepted_at=$3 WHERE id=$1 RETURNING *",
            [id, terms.version, terms.at])).rows[0];
          if (!result) fail(403, 'Update denied');
          break;
        }
        case 'POST /pharmalink/jobs/{jobId}/applications': {
          const jobId = uuid(event.pathParameters?.jobId), b = body(['cover_note']);
          const cover = text(b.cover_note, 20000, true);
          const job = (await db.query("SELECT id,company_id FROM pharmalink.jobs WHERE id=$1 AND status='published'", [jobId])).rows[0];
          if (!job) fail(404, 'Job not found');
          // The applicant shares their name and email with the employer by applying. Both come from the caller's
          // own core.users row, which first touch fills from the verified token, so a person who signs up and
          // applies straight away reaches the employer as themselves and can be replied to. The app's own profile
          // table is not readable from this module (its policy is granted to app_api only), so it is not consulted.
          const me = (await db.query('SELECT email, display_name FROM core.users WHERE id=$1', [actor])).rows[0];
          // Who can be told is decided before the row is written, so an application that reaches nobody is recorded
          // as such in the same statement. It is then visible to an administrator, not only in a log line.
          const recipients = (await db.query('SELECT core.pharmalink_recipients($1) AS r', [job.company_id])).rows[0]?.r ?? [];
          if (!recipients.length) {
            console.warn('notify skipped: no recruiter address for company',
              JSON.stringify({ jobId, companyId: job.company_id }));
          }
          result = (await db.query('INSERT INTO pharmalink.applications(job_id,company_id,applicant_id,cover_note,applicant_name,applicant_email,notify_state) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
            [jobId, job.company_id, actor, cover, me?.display_name ?? null, me?.email ?? null, recipients.length ? 'sent' : 'no_recipient'])).rows[0];
          if (recipients.length) await enqueueApplication(db, { application: result, jobId, companyId: job.company_id, recipients });
          status = 201; break;
        }
        case 'GET /pharmalink/jobs/{jobId}/applications': {
          const job = (await db.query('SELECT id,company_id FROM pharmalink.jobs WHERE id=$1', [uuid(event.pathParameters?.jobId)])).rows[0];
          if (!job) fail(404, 'Job not found');
          await recruit(job.company_id);
          result = (await db.query(`SELECT a.*, h.first_month_salary, h.fee_rate, h.fee_amount, h.confirmed_at AS hired_at
            FROM pharmalink.applications a LEFT JOIN pharmalink.hire_confirmations h ON h.application_id=a.id
            WHERE a.job_id=$1 ORDER BY a.created_at DESC,a.id LIMIT 100`, [job.id])).rows;
          break;
        }
        case 'PATCH /pharmalink/applications/{applicationId}': {
          const id = uuid(event.pathParameters?.applicationId), b = body(['status', 'first_month_salary']);
          if (!['reviewing', 'shortlisted', 'rejected', 'withdrawn', 'hired'].includes(b.status)) fail(400, 'Invalid review status');
          const application = (await db.query('SELECT id,job_id,company_id,applicant_id FROM pharmalink.applications WHERE id=$1', [id])).rows[0];
          if (!application) fail(404, 'Application not found');
          // A hire is the only review that carries money: the employer states the agreed first month's gross, the
          // database computes the fee from the rate this deployment knows, and both rows are written together so a
          // hire can never exist without its fee, or a fee without its hire.
          if (b.status === 'hired') {
            await recruit(application.company_id);
            const amount = salary(b.first_month_salary);
            result = (await db.query('UPDATE pharmalink.applications SET status=$1,reviewed_by=$2 WHERE id=$3 RETURNING *',
              ['hired', actor, id])).rows[0];
            if (!result) fail(403, 'Review denied');
            try {
              await db.query('INSERT INTO pharmalink.hire_confirmations(job_id,company_id,application_id,confirmed_by,first_month_salary,currency,fee_rate,terms_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
                [application.job_id, application.company_id, id, actor, amount, 'EGP', FEE_RATE_PERCENT, TERMS_VERSION]);
            } catch (error) {
              // 23505 is the one-confirmation-per-application index: the hire was already recorded, and saying so is
              // better than a 500 that leaves the caller unsure whether they now owe the fee twice.
              if (error?.code === '23505') fail(409, 'This hire is already recorded');
              // Anything else is rethrown and needs no rollback here. withActor runs the whole request in one
              // transaction, so a failed insert takes the status update down with it; a statement written in this
              // catch would run in an already-aborted transaction, fail with 25P02, and replace the real error
              // with a 500 that says nothing about the salary the employer typed.
              throw error;
            }
            break;
          }
          if (b.status === 'withdrawn') {
            if (application.applicant_id !== actor) fail(403, 'Withdraw denied');
            result = (await db.query("UPDATE pharmalink.applications SET status='withdrawn' WHERE id=$1 RETURNING *", [id])).rows[0];
            if (!result) fail(403, 'Withdraw denied');
          } else {
            await recruit(application.company_id);
            result = (await db.query('UPDATE pharmalink.applications SET status=$1,reviewed_by=$2 WHERE id=$3 RETURNING *', [b.status, actor, id])).rows[0];
            if (!result) fail(403, 'Review denied');
          }
          break;
        }
        case 'POST /pharmalink/applications/{applicationId}/withdraw': {
          const id = uuid(event.pathParameters?.applicationId);
          const application = (await db.query('SELECT id,applicant_id FROM pharmalink.applications WHERE id=$1', [id])).rows[0];
          if (!application) fail(404, 'Application not found');
          if (application.applicant_id !== actor) fail(403, 'Withdraw denied');
          result = (await db.query("UPDATE pharmalink.applications SET status='withdrawn' WHERE id=$1 RETURNING *", [id])).rows[0];
          if (!result) fail(403, 'Withdraw denied');
          break;
        }
        case 'GET /pharmalink/my-companies': {
          // The companies this caller may write postings for, pending ones included: an employer that started
          // itself must see its own company before an administrator verifies it. The database function is the
          // only place that can see a pending company's row, and it applies the same recruiter predicate.
          result = (await db.query('SELECT core.my_employer_companies() AS data')).rows[0].data;
          break;
        }
        case 'GET /pharmalink/companies/{companyId}/jobs': {
          // An employer's own postings, drafts and closed ones included. RLS limits job reads to companies the
          // caller recruits for; the explicit check keeps the 403 honest when they recruit for none.
          const company = uuid(event.pathParameters?.companyId);
          await draft(company);
          result = (await db.query('SELECT id,company_id,title,description,status,created_at FROM pharmalink.jobs WHERE company_id=$1 ORDER BY created_at DESC,id LIMIT 200', [company])).rows;
          break;
        }
        case 'GET /pharmalink/admin/unreached': {
          // Applications that reached no recruiter address, with the company and posting, plus the employers who
          // have nobody to email at all. The database decides who may look and refuses everyone else; the API only
          // relays that answer, so no route can widen it.
          result = (await db.query('SELECT pharmalink.admin_unreached() AS data')).rows[0].data;
          break;
        }
        case 'GET /pharmalink/prices/comparison': {
          // The pharmacist's view for one product: the registered reference price as one block and the
          // published supplier offers for the same pack as a second block, never merged into one number.
          // The database function decides who may look and refuses a signed-out caller; the API relays it.
          const medicineId = text(event.queryStringParameters?.medicine_id, 120);
          result = (await db.query('SELECT pharmalink.medicine_price_comparison($1) AS data', [medicineId])).rows[0].data;
          break;
        }
        default: fail(404, 'Route not found');
      }
      return response(status, { data: result });
    });
  } catch (error) {
    const status = error.status ?? ({ '42501': 403, '23505': 409, '23503': 400, '23514': 400, '22P02': 400 }[error.code] ?? 500);
    // A 500 must leave a trace: the caller only sees "Request failed", and a silent one cannot be diagnosed.
    if (status >= 500) console.error('pharmalink request failed',
      JSON.stringify({ routeKey: event.routeKey, code: error.code ?? null, message: String(error.message ?? '').slice(0, 200) }));
    return response(status, { error: error.status ? error.message : ({ 403: 'Access denied', 409: 'Already exists', 400: 'Invalid request' }[status] ?? 'Request failed') });
  }
};
