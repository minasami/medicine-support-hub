import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = f => readFile(new URL(`../migrations/${f}`, import.meta.url), 'utf8');
const ADMIN = '00000000-0000-0000-0000-0000000000a1', REC = '00000000-0000-0000-0000-0000000000b1', CO = '10000000-0000-0000-0000-0000000000c1';

test('001 employer onboarding: admin-only, no self-enrolment, no BYPASSRLS, fixed recruiter grant', async () => {
  const sql = new PGlite();
  await sql.exec(await read('000-core.sql'));
  await sql.exec(await read('001-employer-onboarding.sql'));
  await sql.exec(`INSERT INTO core.users(id,auth_provider,auth_subject) VALUES ('${ADMIN}','appwrite','admin'),('${REC}','appwrite','rec');
    CREATE ROLE module_api LOGIN NOINHERIT NOBYPASSRLS;
    GRANT USAGE ON SCHEMA core TO module_api; GRANT EXECUTE ON FUNCTION core.current_user_id() TO module_api;`);
  const r = (await sql.query("SELECT rolbypassrls,rolsuper,rolinherit,rolcreaterole FROM pg_roles WHERE rolname='core_employer_admin'")).rows[0];
  assert.deepEqual(r, { rolbypassrls: false, rolsuper: false, rolinherit: false, rolcreaterole: false });
  const tableGrants = (await sql.query("SELECT count(*)::int n FROM information_schema.role_table_grants WHERE grantee='core_employer_admin'")).rows[0].n;
  assert.equal(tableGrants, 0, 'admin role has no direct table privileges');
  const call = (actor, rec = REC, name = 'Employer', ref = 'MSH-APPROVAL-1') => sql.query("SELECT set_config('msh.user_id',$1,false)", [actor]).then(() =>
    sql.query('SELECT core.admin_onboard_employer($1,$2,$3,$4) AS r', [CO, rec, name, ref]));

  await sql.exec('SET SESSION AUTHORIZATION module_api');
  await assert.rejects(call(ADMIN), e => e.code === '42501', 'module runtime cannot execute');
  await sql.exec('SET SESSION AUTHORIZATION postgres; SET SESSION AUTHORIZATION core_employer_admin');
  await assert.rejects(call(''), e => e.code === '42501', 'actor required');
  await assert.rejects(call(ADMIN, ADMIN), /Self-enrolment/);
  await assert.rejects(call(ADMIN, REC, 'E', 'bad ref!'), e => e.code === '22023');
  await assert.rejects(sql.query(`INSERT INTO core.module_roles(membership_id,module,role,granted_by) SELECT id,'crm','crm_manager','${ADMIN}' FROM core.memberships LIMIT 1`), e => e.code === '42501');
  const out = (await call(ADMIN)).rows[0].r;
  assert.equal(out.role, 'recruiter'); assert.equal(out.module, 'pharmalink');
  await call(ADMIN); // idempotent retry
  await sql.exec('SET SESSION AUTHORIZATION postgres');
  const roles = (await sql.query('SELECT module,role,granted_by FROM core.module_roles')).rows;
  assert.deepEqual(roles, [{ module: 'pharmalink', role: 'recruiter', granted_by: ADMIN }]);
  assert.equal((await sql.query("SELECT count(*)::int n FROM core.audit WHERE action='employer.onboard'")).rows[0].n, 2);
  await sql.exec(`UPDATE core.module_roles SET revoked_at=now()`);
  await sql.exec('SET SESSION AUTHORIZATION core_employer_admin');
  await assert.rejects(call(ADMIN), /Revoked role/, 'no implicit reactivation');
});
