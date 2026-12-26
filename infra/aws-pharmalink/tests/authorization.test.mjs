import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';
import { makeAuthorizer } from '../lambda/authorizer.mjs';
import { TERMS_VERSION } from '../terms.mjs';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const companyA = '10000000-0000-0000-0000-000000000001';
const companyB = '10000000-0000-0000-0000-000000000002';
const actorA = '00000000-0000-0000-0000-000000000001';
const actorB = '00000000-0000-0000-0000-000000000002';
// Publishing is where the employer accepts the fee terms, so the posting has to carry the version this
// deployment knows; without it the API refuses the publish (400) and nothing else in this suite can run.
const vacancy = company_id => ({ company_id, title: 'Pharmacist', description: 'Community pharmacy vacancy',
 terms_version: TERMS_VERSION });
const event = (subject, routeKey, body, pathParameters) => ({ routeKey, pathParameters, body: body === undefined ? undefined : JSON.stringify(body),
 requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });
const data = result => JSON.parse(result.body).data;

test('token authorizer fails closed and trusts only the validated account', async () => {
 let calls = 0;
 const auth = makeAuthorizer({ endpoint: 'https://example.test/v1', project: 'shared', fetchImpl: async (_url, options) => {
   calls++; assert.equal(options.headers['X-Appwrite-JWT'], 'valid-token');
   return { ok: true, json: async () => ({ $id: 'recruiter-a', status: true, labels: ['crm-admin'] }) };
 } });
 assert.equal((await auth({ headers: {} })).isAuthorized, false);
 assert.equal((await auth({ headers: { authorization: 'garbage' } })).isAuthorized, false);
 assert.equal(calls, 0);
 assert.deepEqual(await auth({ headers: { authorization: 'Bearer valid-token' } }), { isAuthorized: true, context: { authProvider: 'appwrite', authSubject: 'recruiter-a' } });
 for (const response of [{ ok: false }, { ok: true, json: async () => ({ $id: 'x', status: false }) }]) {
   assert.equal((await makeAuthorizer({ endpoint: 'https://example.test/v1', project: 'shared', fetchImpl: async () => response })({ headers: { authorization: 'Bearer expired' } })).isAuthorized, false);
 }
 assert.equal((await makeAuthorizer({ endpoint: 'https://example.test/v1', project: 'shared', fetchImpl: async () => { throw new Error('timeout'); } })({ headers: { authorization: 'Bearer x' } })).isAuthorized, false);
});

test('migration, handler and RLS execute together in embedded PostgreSQL', async t => {
 const sql = new PGlite();
 await sql.exec(await read('../../aws-core/migrations/000-core.sql'));
 await sql.exec(await read('./core-fixture.sql'));
 await sql.exec(await read('../migrations/001-pharmalink.sql'));
 await sql.exec(await read('../migrations/002-employer-drafts.sql'));
 await sql.exec(await read('../migrations/003-public-jobs.sql'));
 await sql.exec(await read('../migrations/004-applicant-contact.sql'));
 // withActor() provisions a first-touch identity row through the shared core migration.
 await sql.exec(await read('../../aws-core/migrations/005-provision-on-first-use.sql'));
 // 040/041 replace provision_user with the four-argument definition auth.mjs calls.
 await sql.exec(await read('../../aws-core/migrations/040-applicant-identity.sql'));
 await sql.exec(await read('../../aws-core/migrations/041-provision-user-fix.sql'));
 // The applicant route notifies the company's recruiters through this shared-core function.
 await sql.exec(await read('../../aws-phase2-api/migrations/039-pharmalink-recipients.sql'));
 // 042 onward is the jobs module's current schema: notify_state on applications, the admin unreached queue,
 // the price screens and the column-level write grants the routes use. Without them the suite tests a schema
 // the handler no longer runs against, which is how it went red without anyone noticing.
 await sql.exec(await read('../../aws-core/migrations/001-employer-onboarding.sql'));
 for (const m of ['042-unreached-applications.sql','043-admin-check-owner.sql','044-admin-unreached-into.sql',
   '045-admin-unreached-recruiter-address.sql','046-archive-test-companies.sql','047-medicine-reference-prices.sql',
   '048-supplier-price-lists.sql','049-pharmalink-api-write-grants.sql','053-jobs-fee-terms.sql','054-hire-confirmations-owner.sql'])
  await sql.exec(await read('../migrations/'+m));
 await sql.exec("INSERT INTO core.module_roles(membership_id,module,role,granted_by) SELECT id,'pharmalink','recruiter',user_id FROM core.memberships");
 // Every API query executes as the real non-owner role, including identity lookup.
 const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION pharmalink_api'); return { query: (q,p) => sql.query(q,p), release() {} }; } };
 const handler = makeHandler({ pool, enabled: true });
 const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.exec(q); };
 let job, application;
 try {
  await t.test('anonymous denied, including forged bearer/body identity', async () => {
   const e = event(null, 'GET /pharmalink/jobs'); e.headers = { authorization: 'Bearer forged' };
   assert.equal((await handler(e)).statusCode, 401);
  });
  await t.test('disabled backend never connects', async () => {
   assert.equal((await makeHandler({ pool: { connect() { throw new Error('must not connect'); } }, enabled: false })(event('recruiter-a', 'GET /pharmalink/jobs'))).statusCode, 503);
  });
  await t.test('happy path publishes, discovers, applies, lists and reviews with audit', async () => {
   let r = await handler(event('recruiter-a', 'POST /pharmalink/jobs', vacancy(companyA)));
   assert.equal(r.statusCode, 201, r.body); job = data(r);
   // The acceptance is evidence on the posting itself: the version that was accepted and when.
   assert.equal(job.terms_version, TERMS_VERSION, 'the posting records the fee terms it was published under');
   assert.ok(job.terms_accepted_at, 'and the moment it accepted them');
   r = await handler(event('candidate', 'GET /pharmalink/jobs')); assert.equal(data(r)[0].id, job.id);
   r = await handler(event('candidate', 'POST /pharmalink/jobs/{jobId}/applications', { cover_note: 'Experienced pharmacist' }, { jobId: job.id }));
   assert.equal(r.statusCode, 201, r.body); application = data(r);
   r = await handler(event('recruiter-a', 'GET /pharmalink/jobs/{jobId}/applications', undefined, { jobId: job.id }));
   assert.equal(data(r)[0].id, application.id);
   r = await handler(event('recruiter-a', 'PATCH /pharmalink/applications/{applicationId}', { status: 'shortlisted' }, { applicationId: application.id }));
   assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).reviewed_by, actorA);
   await admin('SELECT 1');
   const audit = (await sql.query('SELECT action,details FROM pharmalink.audit ORDER BY at')).rows;
   assert.equal(audit.length, 3); assert.ok(audit.some(a => a.action === 'applications.update'));
   assert.ok(audit.every(a => !JSON.stringify(a.details).includes('Experienced')));
  });
  await t.test('cross-company publish, applicant listing and review denied', async () => {
   assert.equal((await handler(event('recruiter-b', 'POST /pharmalink/jobs', vacancy(companyA)))).statusCode, 403);
   assert.equal((await handler(event('recruiter-b', 'GET /pharmalink/jobs/{jobId}/applications', undefined, { jobId: job.id }))).statusCode, 403);
   assert.equal((await handler(event('recruiter-b', 'PATCH /pharmalink/applications/{applicationId}', { status: 'rejected' }, { applicationId: application.id }))).statusCode, 404);
  });
  await t.test('recruiter without company and ordinary candidate cannot recruit', async () => {
   for (const who of ['no-company','candidate']) assert.equal((await handler(event(who, 'POST /pharmalink/jobs', vacancy(companyA)))).statusCode, 403);
   assert.equal((await handler(event('candidate', 'PATCH /pharmalink/applications/{applicationId}', { status: 'shortlisted' }, { applicationId: application.id }))).statusCode, 403);
  });
  await t.test('revoked membership immediately denies same authenticated identity', async () => {
   await admin("UPDATE core.memberships SET status='revoked',revoked_at=now() WHERE user_id='" + actorA + "'");
   assert.equal((await handler(event('recruiter-a', 'POST /pharmalink/jobs', vacancy(companyA)))).statusCode, 403);
   assert.equal((await handler(event('recruiter-a', 'GET /pharmalink/jobs/{jobId}/applications', undefined, { jobId: job.id }))).statusCode, 403);
   await admin("UPDATE core.memberships SET status='confirmed',revoked_at=NULL WHERE user_id='" + actorA + "'");
  });
  await t.test('revoked module role denies even with active company membership', async () => {
   await admin("UPDATE core.module_roles SET revoked_at=now()");
   assert.equal((await handler(event('recruiter-a', 'POST /pharmalink/jobs', vacancy(companyA)))).statusCode, 403);
   await admin('UPDATE core.module_roles SET revoked_at=NULL');
  });
  await t.test('inactive user and company denied', async () => {
   await admin("UPDATE core.users SET is_active=false WHERE id='" + actorA + "'");
   assert.equal((await handler(event('recruiter-a', 'GET /pharmalink/jobs'))).statusCode, 403);
   await admin("UPDATE core.users SET is_active=true; UPDATE core.companies SET status='suspended' WHERE id='" + companyA + "'");
   assert.equal((await handler(event('recruiter-a', 'POST /pharmalink/jobs', vacancy(companyA)))).statusCode, 403);
   await admin("UPDATE core.companies SET status='verified'");
  });
  await t.test('duplicates and forged scope fields rejected, no partial audit', async () => {
   assert.equal((await handler(event('candidate', 'POST /pharmalink/jobs/{jobId}/applications', {}, { jobId: job.id }))).statusCode, 409);
   assert.equal((await handler(event('recruiter-a', 'POST /pharmalink/jobs', { ...vacancy(companyA), created_by: actorB }))).statusCode, 400);
   await admin('SELECT 1'); assert.equal((await sql.query('SELECT count(*)::int AS n FROM pharmalink.audit')).rows[0].n, 3);
  });
  await t.test('recruiter close and reopen vacancy with audit and discovery filtering', async () => {
   // Non-recruiter cannot close a published vacancy (gets 403 because job is visible but not recruiter)
   assert.equal((await handler(event('candidate', 'PATCH /pharmalink/jobs/{jobId}', { status: 'closed' }, { jobId: job.id }))).statusCode, 403);
   // Cross-company recruiter cannot close vacancy (gets 403)
   assert.equal((await handler(event('recruiter-b', 'PATCH /pharmalink/jobs/{jobId}', { status: 'closed' }, { jobId: job.id }))).statusCode, 403);
   // Recruiter closes vacancy
   let r = await handler(event('recruiter-a', 'PATCH /pharmalink/jobs/{jobId}', { status: 'closed' }, { jobId: job.id }));
   assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).status, 'closed');
   // Closed job is not returned in public job list
   r = await handler(event('candidate', 'GET /pharmalink/jobs'));
   assert.equal(data(r).some(j => j.id === job.id), false);
   // Applying to closed job is denied (404)
   r = await handler(event('candidate', 'POST /pharmalink/jobs/{jobId}/applications', { cover_note: 'Late' }, { jobId: job.id }));
   assert.equal(r.statusCode, 404);
   // Non-recruiter / cross-company cannot see closed job (404)
   assert.equal((await handler(event('candidate', 'PATCH /pharmalink/jobs/{jobId}', { status: 'published', terms_version: TERMS_VERSION }, { jobId: job.id }))).statusCode, 404);
   assert.equal((await handler(event('recruiter-b', 'PATCH /pharmalink/jobs/{jobId}', { status: 'published', terms_version: TERMS_VERSION }, { jobId: job.id }))).statusCode, 404);
   // Reopen vacancy
   r = await handler(event('recruiter-a', 'PATCH /pharmalink/jobs/{jobId}', { status: 'published', terms_version: TERMS_VERSION }, { jobId: job.id }));
   assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).status, 'published');
   assert.equal(data(r).terms_version, TERMS_VERSION, 'reopening is a fresh acceptance');
   r = await handler(event('candidate', 'GET /pharmalink/jobs'));
   assert.equal(data(r).some(j => j.id === job.id), true);
   // Convenience action routes
   r = await handler(event('recruiter-a', 'POST /pharmalink/jobs/{jobId}/close', undefined, { jobId: job.id }));
   assert.equal(r.statusCode, 200); assert.equal(data(r).status, 'closed');
   r = await handler(event('recruiter-a', 'POST /pharmalink/jobs/{jobId}/reopen', { terms_version: TERMS_VERSION }, { jobId: job.id }));
   assert.equal(r.statusCode, 200); assert.equal(data(r).status, 'published');
   // Audit logged jobs.update
   await admin('SELECT 1');
   const jobAudits = (await sql.query("SELECT action,details FROM pharmalink.audit WHERE action='jobs.update' ORDER BY at")).rows;
   assert.ok(jobAudits.length >= 2);
   assert.ok(jobAudits.some(a => a.details.status === 'closed'));
   assert.ok(jobAudits.some(a => a.details.status === 'published'));
  });
  await t.test('applicant withdraw application with audit and isolation', async () => {
   // Cross-user who cannot see application gets 404 (isolation)
   assert.equal((await handler(event('recruiter-b', 'POST /pharmalink/applications/{applicationId}/withdraw', undefined, { applicationId: application.id }))).statusCode, 404);
   assert.equal((await handler(event('no-company', 'POST /pharmalink/applications/{applicationId}/withdraw', undefined, { applicationId: application.id }))).statusCode, 404);
   // Recruiter who can see application cannot withdraw applicant's application (403)
   assert.equal((await handler(event('recruiter-a', 'POST /pharmalink/applications/{applicationId}/withdraw', undefined, { applicationId: application.id }))).statusCode, 403);
   // Applicant withdraws own application
   let r = await handler(event('candidate', 'POST /pharmalink/applications/{applicationId}/withdraw', undefined, { applicationId: application.id }));
   assert.equal(r.statusCode, 200, r.body); assert.equal(data(r).status, 'withdrawn');
   // Verify audit record was written
   await admin('SELECT 1');
   const withdrawAudit = (await sql.query("SELECT action,details,actor_id FROM pharmalink.audit WHERE action='applications.update' AND details->>'status'='withdrawn'")).rows;
   assert.equal(withdrawAudit.length, 1);
   assert.equal(withdrawAudit[0].actor_id, '00000000-0000-0000-0000-000000000003');
  });
  await t.test('RLS independently denies anonymous and cross-company SQL; audit is immutable', async () => {
   await sql.exec('SET SESSION AUTHORIZATION pharmalink_api');
   assert.equal((await sql.query('SELECT * FROM pharmalink.jobs')).rows.length, 0);
   await sql.query("SELECT set_config('msh.user_id',$1,false)", [actorB]);
   assert.equal((await sql.query('SELECT * FROM pharmalink.applications')).rows.length, 0);
   await assert.rejects(sql.query('INSERT INTO pharmalink.jobs(company_id,created_by,title,description) VALUES($1,$2,$3,$4)', [companyA,actorB,'x','x']), e => e.code === '42501');
   assert.equal((await sql.query('UPDATE pharmalink.applications SET status=$1,reviewed_by=$2 WHERE id=$3 RETURNING *', ['rejected',actorB,application.id])).rows.length, 0);
   // Cross-company recruiter cannot update companyA job
   assert.equal((await sql.query('UPDATE pharmalink.jobs SET status=$1 WHERE id=$2 RETURNING *', ['closed', job.id])).rows.length, 0);
   // 049 grants the runtime column-level writes, never a table-level one: a job title is now writable by a
   // recruiter, so the guard that matters is RLS, and a cross-company actor still changes no row.
   const tableWrites = (await sql.query("SELECT count(*)::int n FROM information_schema.table_privileges WHERE table_schema='pharmalink' AND grantee='pharmalink_api' AND privilege_type IN ('INSERT','UPDATE')")).rows[0].n;
   assert.equal(tableWrites, 0, 'runtime writes are granted per column, never per table');
   assert.equal((await sql.query('UPDATE pharmalink.jobs SET title=$1 WHERE id=$2 RETURNING *', ['hacked', job.id])).rows.length, 0);
   // Candidate RLS: candidate cannot review or change status to shortlisted
   await sql.query("SELECT set_config('msh.user_id',$1,false)", ['00000000-0000-0000-0000-000000000003']);
   await assert.rejects(sql.query('UPDATE pharmalink.applications SET status=$1 WHERE id=$2', ['shortlisted', application.id]), e => e.code === '42501');
   for (const q of ['DELETE FROM pharmalink.audit', 'UPDATE pharmalink.audit SET action=\'forged\'', 'INSERT INTO core.module_roles SELECT * FROM core.module_roles']) await assert.rejects(sql.query(q), e => e.code === '42501');
   await assert.rejects(sql.query('SET ROLE pharmalink_owner'), e => e.code === '42501');
   await sql.query("SELECT set_config('msh.user_id','',false)");
  });
  await t.test('runtime role does not own tables or bypass RLS; all tables force RLS', async () => {
   await admin('SELECT 1');
   const r = (await sql.query("SELECT rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname='pharmalink_api'")).rows[0];
   assert.deepEqual(r, { rolsuper: false, rolbypassrls: false, rolcreaterole: false });
   const tables = (await sql.query("SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,r.rolname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='pharmalink' AND c.relkind='r'")).rows;
   assert.deepEqual(tables.map(r => r.relname).sort(), ['applications','audit','hire_confirmations','jobs','medicine_reference_prices','supplier_price_lists','supplier_price_rows']);
   assert.ok(tables.every(r => r.relrowsecurity && r.relforcerowsecurity && r.rolname === 'pharmalink_owner'));
  });
 } finally { await sql.close(); }
});
