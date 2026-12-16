import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { withActor, requireModuleRole, makeAppwriteAuthorizer, HttpError } from '../lambda/auth.mjs';

const U = n => `00000000-0000-0000-0000-00000000000${n}`, C = n => `10000000-0000-0000-0000-00000000000${n}`, M = n => `20000000-0000-0000-0000-00000000000${n}`;
const ev = subject => ({ requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });

test('authorizer fails closed and ignores IdP labels', async () => {
  const ok = makeAppwriteAuthorizer({ endpoint: 'https://x.test/v1', project: 'p', fetchImpl: async () => ({ ok: true, json: async () => ({ $id: 'u1', status: true, labels: ['crm_manager'] }) }) });
  assert.deepEqual(await ok({ headers: { authorization: 'Bearer abc.def' } }), { isAuthorized: true, context: { authProvider: 'appwrite', authSubject: 'u1' } });
  assert.equal((await ok({ headers: {} })).isAuthorized, false);
  assert.equal((await ok({ headers: { authorization: 'Bearer a b' } })).isAuthorized, false);
  const blocked = makeAppwriteAuthorizer({ endpoint: 'https://x.test/v1', project: 'p', fetchImpl: async () => ({ ok: true, json: async () => ({ $id: 'u1', status: false }) }) });
  assert.equal((await blocked({ headers: { authorization: 'Bearer abc' } })).isAuthorized, false);
  const http = makeAppwriteAuthorizer({ endpoint: 'http://x.test/v1', project: 'p', fetchImpl: async () => { throw new Error('must not call'); } });
  assert.equal((await http({ headers: { authorization: 'Bearer abc' } })).isAuthorized, false);
});

test('core migration, RLS and module-role separation', async () => {
  const sql = new PGlite();
  await sql.exec(await readFile(new URL('../migrations/000-core.sql', import.meta.url), 'utf8'));
  // withActor() provisions a first-touch identity row through this migration, so it is part of the contract.
  await sql.exec(await readFile(new URL('../migrations/005-provision-on-first-use.sql', import.meta.url), 'utf8'));
  // 040/041 replace provision_user with the four-argument definition auth.mjs calls.
  await sql.exec(await readFile(new URL('../migrations/040-applicant-identity.sql', import.meta.url), 'utf8'));
  await sql.exec(await readFile(new URL('../migrations/041-provision-user-fix.sql', import.meta.url), 'utf8'));
  await sql.exec(`
    INSERT INTO core.users(id,auth_provider,auth_subject,email) VALUES ('${U(1)}','appwrite','manager','m@x'),('${U(2)}','appwrite','recruiter','r@x'),('${U(3)}','appwrite','other','o@x'),('${U(4)}','appwrite','payer','p@x');
    INSERT INTO core.companies(id,kind,name,status) VALUES ('${C(1)}','distributor','A','verified'),('${C(2)}','pharmacy','B','verified'),('${C(3)}','pharmacy','Pending','pending');
    INSERT INTO core.memberships(id,user_id,company_id) VALUES ('${M(1)}','${U(1)}','${C(1)}'),('${M(2)}','${U(2)}','${C(1)}'),('${M(3)}','${U(3)}','${C(2)}'),('${M(4)}','${U(4)}','${C(1)}');
    INSERT INTO core.module_roles(membership_id,module,role,granted_by) VALUES ('${M(1)}','crm','crm_manager','${U(1)}'),('${M(2)}','pharmalink','recruiter','${U(1)}');
    CREATE ROLE module_api LOGIN NOINHERIT;
    -- What each module migration grants its own runtime: the identity helper is part of that contract.
    GRANT USAGE ON SCHEMA core TO module_api;
    GRANT EXECUTE ON FUNCTION core.provision_user(text,text,text,text) TO module_api;
    GRANT USAGE ON SCHEMA core TO module_api;
    GRANT EXECUTE ON FUNCTION core.current_user_id(), core.resolve_user(text,text), core.has_module_role(uuid,text,text[]), core.is_member(uuid) TO module_api;
    GRANT SELECT ON core.users, core.companies, core.memberships, core.module_roles TO module_api;`);
  await assert.rejects(sql.exec(`INSERT INTO core.module_roles(membership_id,module,role,granted_by) VALUES ('${M(2)}','pharmalink','crm_manager','${U(1)}')`), /module_role_allowed/);
  await assert.rejects(sql.exec(`INSERT INTO core.module_roles(membership_id,module,role) VALUES ('${M(4)}','crm','crm_sales')`), /null value/);
  assert.ok((await sql.query('SELECT count(*)::int n FROM core.audit')).rows[0].n >= 11);
  await sql.exec('SET SESSION AUTHORIZATION module_api');
  const pool = { connect: async () => ({ query: (q, p) => sql.query(q, p), release() {} }) };
  const can = (subject, company, module, roles) => withActor(pool, ev(subject), db => requireModuleRole(db, company, module, roles)).then(() => true, e => { if (e instanceof HttpError) return e.status; throw e; });
  assert.equal(await can('manager', C(1), 'crm', ['crm_sales']), 403, 'manager role is not implied by helper');
  assert.equal(await can('manager', C(1), 'crm', ['crm_manager']), true);
  assert.equal(await can('recruiter', C(1), 'pharmalink', ['recruiter']), true);
  assert.equal(await can('recruiter', C(1), 'crm', ['crm_manager','crm_sales','crm_rep','crm_finance','crm_inventory','crm_hr']), 403, 'recruiter gets no CRM');
  assert.equal(await can('manager', C(1), 'pharmalink', ['recruiter']), 403, 'CRM manager gets no Pharmalink');
  assert.equal(await can('payer', C(1), 'crm', ['crm_finance']), 403, 'membership alone grants nothing');
  assert.equal(await can('other', C(1), 'crm', ['crm_manager']), 403, 'cross-company denied');
  assert.equal(await can('nobody', C(1), 'crm', ['crm_manager']), 403);
  assert.equal(await can(null, C(1), 'crm', ['crm_manager']), 401);
  // RLS: own rows only, never other users' PII.
  await withActor(pool, ev('recruiter'), async db => {
    assert.deepEqual((await db.query('SELECT id FROM core.users')).rows.map(r => r.id), [U(2)]);
    assert.equal((await db.query('SELECT * FROM core.memberships')).rows.length, 1);
    assert.equal((await db.query('SELECT * FROM core.module_roles')).rows.length, 1);
    assert.deepEqual((await db.query('SELECT name FROM core.companies ORDER BY name')).rows.map(r => r.name), ['A', 'B']);
  });
  for (const q of ['SELECT * FROM core.audit', 'SELECT * FROM core.external_ids', 'UPDATE core.module_roles SET revoked_at=NULL', `INSERT INTO core.module_roles(membership_id,module,role,granted_by) VALUES ('${M(2)}','crm','crm_manager','${U(2)}')`])
    await assert.rejects(withActor(pool, ev('recruiter'), db => db.query(q)), /permission denied/, q);
  assert.equal((await sql.query('SELECT count(*)::int n FROM core.users')).rows[0].n, 0, 'no actor => no rows');
  // Revocation is immediate.
  await sql.exec('SET SESSION AUTHORIZATION postgres');
  await sql.exec(`UPDATE core.memberships SET status='revoked', revoked_at=now() WHERE id='${M(2)}'`);
  await sql.exec('SET SESSION AUTHORIZATION module_api');
  assert.equal(await can('recruiter', C(1), 'pharmalink', ['recruiter']), 403);
  await sql.exec('SET SESSION AUTHORIZATION postgres');
  await sql.exec(`UPDATE core.companies SET status='suspended' WHERE id='${C(1)}'`);
  await sql.exec('SET SESSION AUTHORIZATION module_api');
  assert.equal(await can('manager', C(1), 'crm', ['crm_manager']), 403);
  await sql.exec('SET SESSION AUTHORIZATION postgres');
  const roles = (await sql.query("SELECT rolsuper,rolbypassrls,rolcanlogin FROM pg_roles WHERE rolname='core_owner'")).rows[0];
  assert.deepEqual(roles, { rolsuper: false, rolbypassrls: false, rolcanlogin: false });
  const t = (await sql.query("SELECT bool_and(relrowsecurity AND relforcerowsecurity) ok FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE nspname='core' AND relkind='r'")).rows[0];
  assert.equal(t.ok, true);
  await sql.close();
});
