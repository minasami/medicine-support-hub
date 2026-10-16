// Pharmalink jobs API on AWS: runs the real migrations in an in-process Postgres (PGlite) and drives the handler
// as the non-owner pharmalink_api role, so both the Lambda checks and Postgres RLS are exercised. No AWS calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { makeHandler } from '../../infra/aws-pharmalink/handler.mjs';
import { makeAuthorizer } from '../../infra/aws-pharmalink/lambda/authorizer.mjs';

const req = createRequire(new URL('../../infra/aws-pharmalink/package.json', import.meta.url));
const { PGlite } = await import(req.resolve('@electric-sql/pglite'));
const dir = 'infra/aws-pharmalink/migrations';
const ACME = '11111111-1111-4111-8111-111111111111', BETA = '22222222-2222-4222-8222-222222222222';

const pg = new PGlite();
await pg.exec(`CREATE ROLE rds_iam NOLOGIN;`);
await pg.exec(fs.readFileSync(`${dir}/001-pharmalink-jobs.sql`, 'utf8'));
await pg.exec(fs.readFileSync(`${dir}/001b-pharmalink-api-role.sql`, 'utf8'));
await pg.exec(`
  INSERT INTO core.users (id) VALUES ('rec_acme'),('rec_beta'),('member_acme'),('revoked_acme'),('seeker');
  INSERT INTO core.companies (id, slug, display_name, verification_status) VALUES ('${ACME}','acme','Acme Pharma','verified'),('${BETA}','beta','Beta Labs','verified');
  INSERT INTO core.memberships (company_id, user_id, role, status) VALUES
    ('${ACME}','rec_acme','member','active'),('${BETA}','rec_beta','member','active'),
    ('${ACME}','member_acme','member','active'),('${ACME}','revoked_acme','admin','revoked');
  INSERT INTO pharmalink.company_roles (company_id, user_id, role) VALUES
    ('${ACME}','rec_acme','recruiter'),('${BETA}','rec_beta','recruiter'),('${ACME}','revoked_acme','company_admin');`);

// Same contract as lambda/db.mjs tx(), plus SET LOCAL ROLE because PGlite connects as superuser.
const db = { tx: (userId, fn) => pg.transaction(async (t) => {
  await t.exec('SET LOCAL ROLE pharmalink_api');
  await t.query(`SELECT set_config('app.user_id', $1, true)`, [userId || '']);
  return fn((sql, params) => t.query(sql, params));
}) };
const h = makeHandler({ db, enabled: true, log: { error() {} } });
const call = async (method, rawPath, user, body) => {
  const r = await h({ rawPath, requestContext: { http: { method }, ...(user ? { authorizer: { lambda: { userId: user } } } : {}) },
    headers: { authorization: 'Bearer forged' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const vacancy = (companyId) => ({ companyId, title: 'Medical Representative', description: 'Cover Cairo pharmacies for a cardiology line.', skills: ['sales', 'cardio'] });

test('migration: API role is non-owner, NOBYPASSRLS, RLS on every table, no CRM grants', async () => {
  const role = (await pg.query(`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'pharmalink_api'`)).rows[0];
  assert.deepEqual(role, { rolbypassrls: false, rolsuper: false });
  const owners = (await pg.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname IN ('core','pharmalink') AND tableowner = 'pharmalink_api'`)).rows[0].n;
  assert.equal(owners, 0);
  const noRls = (await pg.query(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('core','pharmalink') AND c.relkind = 'r' AND NOT c.relrowsecurity`)).rows;
  assert.deepEqual(noRls, []);
  const sql = fs.readFileSync(`${dir}/001b-pharmalink-api-role.sql`, 'utf8').split('\n').filter(l => /^\s*GRANT/.test(l)).map(l => l.split('--')[0]).join('\n');
  assert.doesNotMatch(sql, /\b(crm|catalog|search|rx)\./i, 'recruiter/API role gets no CRM or other module access');
  const priv = (await pg.query(`SELECT has_table_privilege('pharmalink_api','pharmalink.audit','UPDATE') AS au, has_table_privilege('pharmalink_api','pharmalink.audit','DELETE') AS ad,
    has_table_privilege('pharmalink_api','pharmalink.jobs','DELETE') AS jd, has_table_privilege('pharmalink_api','core.memberships','INSERT') AS mi`)).rows[0];
  assert.deepEqual(priv, { au: false, ad: false, jd: false, mi: false }, 'audit append-only; no deletes; API cannot grant itself memberships');
});

test('disabled by default', async () => {
  const off = makeHandler({ db, log: { error() {} } });
  assert.equal((await off({ rawPath: '/pharmalink/jobs', requestContext: { http: { method: 'GET' } } })).statusCode, 404);
});

test('authorizer passes only the Appwrite-verified user id', async () => {
  const ok = makeAuthorizer({ endpoint: 'https://x/v1', project: 'p', fetchImpl: async (_u, init) => {
    assert.equal(init.headers['x-appwrite-jwt'], 'J'); return { ok: true, json: async () => ({ $id: 'u1', labels: ['admin'] }) }; } });
  assert.deepEqual(await ok({ headers: { authorization: 'Bearer J' } }), { isAuthorized: true, context: { userId: 'u1' } });
  assert.deepEqual(await ok({ headers: {} }), { isAuthorized: false });
  const bad = makeAuthorizer({ endpoint: 'https://x/v1', project: 'p', fetchImpl: async () => ({ ok: false }) });
  assert.deepEqual(await bad({ headers: { authorization: 'Bearer J' } }), { isAuthorized: false });
  const blocked = makeAuthorizer({ endpoint: 'https://x/v1', project: 'p', fetchImpl: async () => ({ ok: true, json: async () => ({ $id: 'u1', status: false }) }) });
  assert.deepEqual(await blocked({ headers: { authorization: 'Bearer J' } }), { isAuthorized: false });
});

let jobId, appId;
test('happy path: list -> publish -> apply -> recruiter reviews -> decision is audited', async () => {
  assert.deepEqual((await call('GET', '/pharmalink/jobs')).body, { jobs: [] });
  const pub = await call('POST', '/pharmalink/jobs', 'rec_acme', vacancy(ACME));
  assert.equal(pub.status, 201, JSON.stringify(pub.body)); jobId = pub.body.job.id;
  const list = await call('GET', '/pharmalink/jobs');
  assert.equal(list.body.jobs.length, 1); assert.equal(list.body.jobs[0].company_name, 'Acme Pharma');
  const ap = await call('POST', `/pharmalink/jobs/${jobId}/applications`, 'seeker_new', { coverNote: 'Five years in cardiology.' });
  assert.equal(ap.status, 201, JSON.stringify(ap.body)); appId = ap.body.application.id;
  assert.equal((await call('POST', `/pharmalink/jobs/${jobId}/applications`, 'seeker_new', {})).status, 409, 'duplicate is explicit');
  const rev = await call('GET', `/pharmalink/companies/${ACME}/applications`, 'rec_acme');
  assert.equal(rev.status, 200); assert.equal(rev.body.applications.length, 1); assert.equal(rev.body.applications[0].applicant_id, 'seeker_new');
  const dec = await call('POST', `/pharmalink/applications/${appId}/decision`, 'rec_acme', { status: 'shortlisted', note: 'strong' });
  assert.equal(dec.status, 200); assert.equal(dec.body.application.status, 'shortlisted');
  const audit = (await pg.query(`SELECT actor_id, action FROM pharmalink.audit ORDER BY id`)).rows.map(r => `${r.actor_id}:${r.action}`);
  assert.deepEqual(audit, ['rec_acme:published', 'seeker_new:submitted', 'rec_acme:decision:shortlisted']);
  const me = await call('GET', '/pharmalink/me', 'rec_acme');
  assert.deepEqual(me.body.companies.map(c => [c.company_id, c.pharmalink_roles]), [[ACME, ['recruiter']]]);
});

test('anonymous is denied on every non-public route', async () => {
  for (const [m, p, b] of [['GET', '/pharmalink/me'], ['POST', '/pharmalink/jobs', vacancy(ACME)], ['POST', `/pharmalink/jobs/${jobId}/applications`, {}],
    ['GET', `/pharmalink/companies/${ACME}/applications`], ['POST', `/pharmalink/applications/${appId}/decision`, { status: 'hired' }]]) {
    const r = await call(m, p, null, b);
    assert.equal(r.status, 401, `${m} ${p}`); assert.equal(r.body.code, 'unauthenticated');
  }
});

test('cross-company recruiter is denied (Lambda and RLS)', async () => {
  const pub = await call('POST', '/pharmalink/jobs', 'rec_beta', vacancy(ACME));
  assert.equal(pub.status, 403); assert.equal(pub.body.code, 'not_company_member');
  const rev = await call('GET', `/pharmalink/companies/${ACME}/applications`, 'rec_beta');
  assert.equal(rev.status, 403); assert.equal(rev.body.code, 'not_company_member');
  const dec = await call('POST', `/pharmalink/applications/${appId}/decision`, 'rec_beta', { status: 'rejected' });
  assert.equal(dec.status, 403);
  // RLS alone (bypassing the Lambda checks) also blocks it.
  await assert.rejects(db.tx('rec_beta', q => q(`INSERT INTO pharmalink.jobs (company_id, posted_by, title, description) VALUES ($1,'rec_beta','Injected job','injected via sql directly')`, [ACME])), /row-level security/);
  const seen = await db.tx('rec_beta', q => q(`SELECT count(*)::int AS n FROM pharmalink.applications`));
  assert.equal(seen.rows[0].n, 0, 'other companies\u2019 applications are invisible');
  const upd = await db.tx('rec_beta', q => q(`UPDATE pharmalink.applications SET status = 'rejected' WHERE id = $1`, [appId]));
  assert.equal(upd.affectedRows ?? 0, 0);
  assert.equal((await pg.query(`SELECT status FROM pharmalink.applications WHERE id = $1`, [appId])).rows[0].status, 'shortlisted');
});

test('member without a Pharmalink recruiter role, and user with no company, are denied', async () => {
  const noRole = await call('POST', '/pharmalink/jobs', 'member_acme', vacancy(ACME));
  assert.equal(noRole.status, 403); assert.equal(noRole.body.code, 'missing_role');
  const noCompany = await call('POST', '/pharmalink/jobs', 'seeker', vacancy(ACME));
  assert.equal(noCompany.status, 403); assert.equal(noCompany.body.code, 'not_company_member');
  assert.equal((await call('GET', `/pharmalink/companies/${ACME}/applications`, 'seeker')).status, 403);
  assert.deepEqual((await call('GET', '/pharmalink/me', 'seeker')).body.companies, []);
});

test('revoked membership is denied even with a leftover company_admin role', async () => {
  const pub = await call('POST', '/pharmalink/jobs', 'revoked_acme', vacancy(ACME));
  assert.equal(pub.status, 403); assert.equal(pub.body.code, 'membership_revoked');
  const rev = await call('GET', `/pharmalink/companies/${ACME}/applications`, 'revoked_acme');
  assert.equal(rev.status, 403); assert.equal(rev.body.code, 'membership_revoked');
  const seen = await db.tx('revoked_acme', q => q(`SELECT count(*)::int AS n FROM pharmalink.applications`));
  assert.equal(seen.rows[0].n, 0, 'RLS also ignores revoked memberships');
});

test('identity cannot be spoofed via the body; validation errors are explicit', async () => {
  const r = await call('POST', `/pharmalink/jobs/${jobId}/applications`, 'seeker', { applicantId: 'rec_acme' });
  assert.equal(r.status, 201);
  assert.equal((await pg.query(`SELECT applicant_id FROM pharmalink.applications WHERE id = $1`, [r.body.application.id])).rows[0].applicant_id, 'seeker');
  assert.equal((await call('POST', '/pharmalink/jobs', 'rec_acme', { companyId: ACME, title: 'x' })).status, 400);
  assert.equal((await call('POST', `/pharmalink/applications/${appId}/decision`, 'rec_acme', { status: 'approved' })).status, 400);
  assert.equal((await call('POST', '/pharmalink/jobs/not-a-uuid/applications', 'seeker', {})).status, 404);
});
