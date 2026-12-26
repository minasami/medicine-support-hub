// Self-serve employer start -> drafts -> administrator verify -> drafts publish.
// Runs the real migrations and the real handler against embedded PostgreSQL (PGlite), as the real
// non-owner runtime roles, so the RLS policies are exercised, not just the SQL text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';
import { TERMS_VERSION } from '../terms.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const EMPLOYER = '00000000-0000-0000-0000-000000000004'; // core-fixture.sql: no company yet
const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const COMPANY_A = '10000000-0000-0000-0000-000000000001';
const event = (subject, routeKey, body, pathParameters) => ({ routeKey, pathParameters,
  body: body === undefined ? undefined : JSON.stringify(body),
  requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });
const data = result => JSON.parse(result.body).data;

test('a pending employer drafts, and verification is the only thing that publishes', async t => {
  const sql = new PGlite();
  await sql.exec(await read('../../aws-core/migrations/000-core.sql'));
  await sql.exec(await read('../../aws-core/migrations/001-employer-onboarding.sql'));
  await sql.exec(await read('./core-fixture.sql'));
  await sql.exec(await read('../migrations/001-pharmalink.sql'));
  await sql.exec(await read('../migrations/002-employer-drafts.sql'));
  await sql.exec("INSERT INTO core.module_roles(membership_id,module,role,granted_by) SELECT id,'pharmalink','recruiter',user_id FROM core.memberships");
  await sql.exec(await read('../migrations/003-public-jobs.sql'));
 await sql.exec(await read('../migrations/004-applicant-contact.sql'));
  // The phase 2 API role exists on the real database; 003 grants the two wrappers to it.
  await sql.exec('CREATE ROLE app_api LOGIN NOINHERIT NOBYPASSRLS; GRANT USAGE ON SCHEMA core TO app_api;');
  await sql.exec(await read('../../aws-core/migrations/003-employer-selfserve.sql'));
  await sql.exec(await read('../../aws-core/migrations/005-provision-on-first-use.sql'));
  // 040/041 replace provision_user with the four-argument definition auth.mjs calls.
  await sql.exec(await read('../../aws-core/migrations/040-applicant-identity.sql'));
  await sql.exec(await read('../../aws-core/migrations/041-provision-user-fix.sql'));
  // The applicant route notifies the company's recruiters through this shared-core function.
  await sql.exec(await read('../../aws-phase2-api/migrations/039-pharmalink-recipients.sql'));
  // 042 onward is the jobs module's current schema: notify_state on applications, the admin unreached queue,
  // the price screens and the column-level write grants the routes use.
  for (const m of ['042-unreached-applications.sql','043-admin-check-owner.sql','044-admin-unreached-into.sql',
    '045-admin-unreached-recruiter-address.sql','046-archive-test-companies.sql','047-medicine-reference-prices.sql',
    '048-supplier-price-lists.sql','049-pharmalink-api-write-grants.sql','053-jobs-fee-terms.sql','054-hire-confirmations-owner.sql','055-publish-only-accepted-drafts.sql'])
    await sql.exec(await read('../migrations/'+m));
  // The applicant route notifies the company's recruiters through this shared-core function.
  await sql.exec(await read('../../aws-phase2-api/migrations/039-pharmalink-recipients.sql'));
  await sql.exec(`INSERT INTO core.users(id,auth_provider,auth_subject) VALUES ('${ADMIN}','appwrite','admin');
    INSERT INTO core.platform_roles(user_id,module,role,approval_reference) VALUES ('${ADMIN}','platform','employer_admin','MIGRATION-SEED-1');`);

  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION pharmalink_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const handler = makeHandler({ pool, enabled: true });
  const as = async (role, sqlText, params) => { await sql.exec(`SET SESSION AUTHORIZATION ${role}`); const out = await sql.query(sqlText, params); return out; };
  const admin = async sqlText => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.exec(sqlText); };

  let companyId, jobId;

  await t.test('a signed-in person starts their own company as pending, once', async () => {
    const first = (await as('app_api', "SELECT core.employer_self_start_api('appwrite','no-company','Nile Pharmacy Group') AS r")).rows[0].r;
    assert.equal(first.status, 'pending');
    assert.equal(first.created, true);
    companyId = first.company_id;
    const again = (await as('app_api', "SELECT core.employer_self_start_api('appwrite','no-company','Nile Pharmacy Group') AS r")).rows[0].r;
    assert.deepEqual([again.company_id, again.created], [companyId, false], 'a second click returns the same company');
    await admin('SELECT 1');
    const rows = (await sql.query('SELECT status FROM core.companies WHERE id=$1', [companyId])).rows;
    assert.deepEqual(rows, [{ status: 'pending' }], 'nothing is verified by starting');
    const roles = (await sql.query(`SELECT r.module,r.role FROM core.module_roles r JOIN core.memberships m ON m.id=r.membership_id
      WHERE m.company_id=$1`, [companyId])).rows;
    assert.deepEqual(roles, [{ module: 'pharmalink', role: 'recruiter' }]);
  });

  await t.test('an unknown subject cannot start a company', async () => {
    await assert.rejects(as('app_api', "SELECT core.employer_self_start_api('appwrite','nobody','X Ltd')"),
      e => e.code === '42501', 'no active shared user');
  });

  await t.test('the pending company is visible to its own recruiter and nobody else', async () => {
    let r = await handler(event('no-company', 'GET /pharmalink/my-companies'));
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(data(r).map(c => [c.name, c.status]), [['Nile Pharmacy Group', 'pending']]);
    r = await handler(event('recruiter-b', 'GET /pharmalink/my-companies'));
    assert.deepEqual(data(r).map(c => c.id), ['10000000-0000-0000-0000-000000000002'], 'another company sees only its own');
    r = await handler(event('recruiter-b', 'GET /pharmalink/companies/{companyId}/jobs', undefined, { companyId }));
    assert.equal(r.statusCode, 403);
  });

  await t.test('a draft is written while pending and stays invisible to the public', async () => {
    let r = await handler(event('no-company', 'POST /pharmalink/jobs',
      { company_id: companyId, title: 'Pharmacy assistant', description: 'Assist the pharmacist', status: 'draft' }));
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(data(r).status, 'draft');
    jobId = data(r).id;
    r = await handler(event('candidate', 'GET /pharmalink/jobs'));
    assert.equal(r.statusCode, 200);
    assert.deepEqual(data(r).filter(j => j.id === jobId), [], 'a draft is not on the public board');
    r = await handler(event('candidate', 'POST /pharmalink/jobs/{jobId}/applications', { cover_note: 'hello' }, { jobId }));
    assert.equal(r.statusCode, 404, 'nobody can apply to a draft');
    r = await handler(event('no-company', 'GET /pharmalink/companies/{companyId}/jobs', undefined, { companyId }));
    assert.deepEqual(data(r).map(j => [j.id, j.status]), [[jobId, 'draft']], 'its own recruiter sees it');
  });

  await t.test('publishing needs a verified company, and the row policy refuses it too', async () => {
    const r = await handler(event('no-company', 'PATCH /pharmalink/jobs/{jobId}', { status: 'published', terms_version: TERMS_VERSION }, { jobId }));
    assert.equal(r.statusCode, 403, r.body);
    // Even straight at the database, as the runtime role, the policy refuses.
    await admin('SELECT 1');
    await assert.rejects(as('pharmalink_api', "SELECT set_config('msh.user_id',$1,false)", [EMPLOYER]).then(() =>
      sql.query("UPDATE pharmalink.jobs SET status='published' WHERE id=$1", [jobId])), /row-level security|permission denied/i);
    const still = (await sql.query('SELECT status FROM pharmalink.jobs WHERE id=$1', [jobId])).rows[0].status;
    assert.equal(still, 'draft');
  });

  await t.test('only an active platform employer_admin can verify', async () => {
    await assert.rejects(as('app_api', "SELECT core.verify_employer_api('appwrite','candidate',$1,'MSH-VERIFY-1')", [companyId]),
      e => e.code === '42501');
    await assert.rejects(as('app_api', "SELECT core.verify_employer_api('appwrite','admin',$1,'x')", [companyId]),
      e => e.code === '22023', 'approval reference is required');
  });

  await t.test('verifying publishes only the drafts that already carry the fee acceptance, and is idempotent', async () => {
    let out = (await as('app_api', "SELECT core.verify_employer_api('appwrite','admin',$1,'MSH-VERIFY-1') AS r", [companyId])).rows[0].r;
    // This draft was saved before its employer accepted anything, and publishing it would put a live posting under
    // fee terms nobody accepted - which is the evidence the whole fee rests on. So verification verifies the company
    // and leaves that posting a draft (053's constraint refuses the alternative outright, and 055 stops the publish
    // from trying), until its employer publishes it from the desk, where the terms are accepted.
    assert.deepEqual([out.status, out.published_drafts, out.already_verified], ['verified', 0, false]);
    let r = await handler(event('candidate', 'GET /pharmalink/jobs'));
    assert.deepEqual(data(r).filter(j => j.id === jobId), [], 'an unaccepted draft is not on the public board');
    out = (await as('app_api', "SELECT core.verify_employer_api('appwrite','admin',$1,'MSH-VERIFY-1') AS r", [companyId])).rows[0].r;
    assert.deepEqual([out.status, out.published_drafts, out.already_verified], ['verified', 0, true]);
    // The employer's own publish is where the acceptance is given, and it goes live.
    r = await handler(event('no-company', 'PATCH /pharmalink/jobs/{jobId}', { status: 'published', terms_version: TERMS_VERSION }, { jobId }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(data(r).terms_version, TERMS_VERSION);
    r = await handler(event('candidate', 'GET /pharmalink/jobs'));
    assert.deepEqual(data(r).map(j => [j.id, j.status]), [[jobId, 'published']], 'the posting is live now');
  });

  await t.test('after verification the recruiter publishes normally and applicants can apply', async () => {
    let r = await handler(event('no-company', 'POST /pharmalink/jobs',
      { company_id: companyId, title: 'Pharmacist', description: 'Full time', status: 'published', terms_version: TERMS_VERSION }));
    assert.equal(r.statusCode, 201, r.body);
    const published = data(r);
    assert.equal(published.status, 'published');
    r = await handler(event('candidate', 'POST /pharmalink/jobs/{jobId}/applications', { cover_note: 'CV attached' }, { jobId: published.id }));
    assert.equal(r.statusCode, 201, r.body);
    r = await handler(event('no-company', 'GET /pharmalink/jobs/{jobId}/applications', undefined, { jobId: published.id }));
    assert.equal(data(r).length, 1);
  });

  await t.test('the audit trail records the start and the verification', async () => {
    await admin('SELECT 1');
    const audit = (await sql.query("SELECT action FROM core.audit WHERE action IN ('employer.self_start','employer.verify') ORDER BY at")).rows;
    assert.deepEqual(audit.map(a => a.action), ['employer.self_start', 'employer.verify', 'employer.verify'],
      'the start, the verification, and the retried verification are all recorded');
    const jobAudit = (await sql.query("SELECT count(*)::int n FROM pharmalink.audit WHERE action='jobs.update'")).rows[0].n;
    assert.ok(jobAudit >= 1, 'the publish transition is audited');
  });
});
