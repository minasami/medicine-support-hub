import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { onboardEmployer } from '../admin/onboard-employer.mjs';
import { makeHandler } from '../handler.mjs';
import { TERMS_VERSION } from '../terms.mjs';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const adminId = '00000000-0000-0000-0000-000000000010';
const candidate = '00000000-0000-0000-0000-000000000003';
const company = '10000000-0000-0000-0000-000000000010';
const request = { company_id: company, recruiter_user_id: candidate, company_name: 'Approved Employer', approval_reference: 'MSH-APPROVAL-123' };
const authorized = async () => ({ isAuthorized: true, context: { authProvider: 'appwrite', authSubject: 'onboarding-admin' } });
const event = (subject, routeKey, body) => ({ routeKey, body: JSON.stringify(body), requestContext: { authorizer: { lambda: { authProvider: 'appwrite', authSubject: subject } } } });

test('P3 administrator onboarding against real shared core', async t => {
 const sql = new PGlite();
 const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.exec(q); };
 const poolFor = role => ({ connect: async () => {
   await admin('SELECT 1');
   await sql.exec(`SET SESSION AUTHORIZATION ${role}`); // Test-controlled identifiers.
   return { query: (q,p) => sql.query(q,p), release() {} };
 } });
 const pool = poolFor('core_employer_admin'), runtimePool = poolFor('pharmalink_api');
 const onboard = (changes = {}, authorize = authorized, selectedPool = pool) => onboardEmployer({ pool: selectedPool, token: 'validated-admin-jwt', request: { ...request, ...changes }, authorize });
 const runtime = makeHandler({ pool: runtimePool, enabled: true });
 const snapshot = async () => {
   await admin('SELECT 1');
   return (await sql.query('SELECT (SELECT count(*)::int FROM core.companies) AS companies,(SELECT count(*)::int FROM core.memberships) AS memberships,(SELECT count(*)::int FROM core.module_roles) AS roles,(SELECT count(*)::int FROM core.audit) AS audit')).rows[0];
 };
 try {
  await sql.exec(await read('../../aws-core/migrations/000-core.sql'));
  await sql.exec(await read('./core-fixture.sql'));
  await sql.exec(await read('../migrations/001-pharmalink.sql'));
 await sql.exec(await read('../migrations/002-employer-drafts.sql'));
  // 053 adds the fee acceptance a published posting must carry, and the columns the publish writes.
  await sql.exec(await read('../migrations/053-jobs-fee-terms.sql'));
  await sql.exec(await read('../../aws-core/migrations/001-employer-onboarding.sql'));
  await sql.exec(await read('../../aws-core/migrations/005-provision-on-first-use.sql'));
  // 040/041 replace provision_user with the four-argument definition auth.mjs calls.
  await sql.exec(await read('../../aws-core/migrations/040-applicant-identity.sql'));
  await sql.exec(await read('../../aws-core/migrations/041-provision-user-fix.sql'));
  await sql.query("INSERT INTO core.users(id,auth_provider,auth_subject) VALUES($1,'appwrite','onboarding-admin')", [adminId]);
  await sql.query("INSERT INTO core.platform_roles(user_id,module,role,approval_reference) VALUES($1,'platform','employer_admin','MIGRATION-SEED-1')", [adminId]);
  await t.test('anonymous, invalid token and ordinary runtime cannot onboard', async () => {
   await assert.rejects(onboard({}, async () => ({ isAuthorized: false })), e => e.status === 401);
   await assert.rejects(onboard({}, authorized, runtimePool), e => e.status === 403);
   await runtimePool.connect();
   await assert.rejects(sql.query('SELECT core.admin_onboard_employer($1,$2,$3,$4)', [company,candidate,request.company_name,request.approval_reference]), e => e.code === '42501');
   assert.equal((await runtime(event('candidate','POST /pharmalink/employers',request))).statusCode, 404);
  });
  await t.test('payment, role and identity fields cannot confer recruiter rights', async () => {
   for (const extra of [{ payment_status:'paid' },{ module:'crm' },{ role:'recruiter' },{ granted_by:adminId },{ actor_id:adminId },{ status:'verified' }])
     await assert.rejects(onboard(extra), e => e.status === 400);
   assert.equal((await runtime(event('candidate','POST /pharmalink/jobs',{ company_id:company,title:'x',description:'x',terms_version:TERMS_VERSION }))).statusCode,403);
  });
  await t.test('self-enrolment, inactive target and missing administrator denied', async () => {
   await assert.rejects(onboard({ recruiter_user_id:adminId }), e => e.code === '42501');
   // First touch creates the identity row (005), so an authenticated stranger is denied by the
   // database's platform-administrator check rather than by the missing shared user.
   await assert.rejects(onboard({}, async () => ({ isAuthorized:true,context:{authProvider:'appwrite',authSubject:'absent'} })),
     e => e.code === '42501' && /platform employer administrator/i.test(e.message));
   await admin(`UPDATE core.users SET is_active=false WHERE id='${candidate}'`);
   await assert.rejects(onboard(), e => e.code === '22023');
   await admin(`UPDATE core.users SET is_active=true WHERE id='${candidate}'`);
  });
  await t.test('admin creates verified employer, confirmed membership and only recruiter grant with audit', async () => {
   const result = await onboard();
   assert.equal(result.company_id,company); assert.equal(result.role,'recruiter');
   await admin('SELECT 1');
   const roles = (await sql.query('SELECT * FROM core.module_roles WHERE membership_id=$1',[result.membership_id])).rows;
   assert.equal(roles.length,1); assert.equal(roles[0].module,'pharmalink'); assert.equal(roles[0].granted_by,adminId);
   const audits = (await sql.query('SELECT * FROM core.audit WHERE company_id=$1',[company])).rows;
   assert.deepEqual(audits.map(a=>a.action).sort(),['companies.insert','employer.onboard','memberships.insert','module_roles.insert']);
   assert.ok(audits.every(a=>a.actor_id===adminId));
   const approval = audits.find(a=>a.action==='employer.onboard');
   assert.equal(approval.details.approval_reference,request.approval_reference);
   assert.equal(approval.details.database_principal,'core_employer_admin');
   assert.ok(!JSON.stringify(audits).includes(request.company_name));
   const published = await runtime(event('candidate','POST /pharmalink/jobs',{company_id:company,title:'Pharmacist',description:'Vacancy',terms_version:TERMS_VERSION}));
   assert.equal(published.statusCode,201,published.body);
   await runtimePool.connect(); await sql.query("SELECT set_config('msh.user_id',$1,false)",[candidate]);
   assert.equal((await sql.query("SELECT core.has_module_role($1,'crm',ARRAY['crm_manager','crm_sales']) AS ok",[company])).rows[0].ok,false);
   assert.equal((await sql.query("SELECT core.has_module_role($1,'pharmalink',ARRAY['trainer']) AS ok",[company])).rows[0].ok,false);
   await sql.query("SELECT set_config('msh.user_id','',false)");
  });
  await t.test('retry reuses records and audits the repeated approval', async () => {
   const before=await snapshot(); await onboard(); const after=await snapshot();
   assert.equal(after.companies,before.companies); assert.equal(after.memberships,before.memberships); assert.equal(after.roles,before.roles); assert.equal(after.audit,before.audit+1);
  });
  await t.test('reuse verified company; reject mismatch and pending/suspended/closed companies', async () => {
   const existing='10000000-0000-0000-0000-000000000001';
   await onboard({company_id:existing,company_name:undefined});
   await assert.rejects(onboard({company_id:existing,company_name:'Wrong'}), e=>e.code==='22023');
   for (const status of ['pending','suspended','closed']) {
     await admin(`UPDATE core.companies SET status='${status}' WHERE id='${existing}'`);
     await assert.rejects(onboard({company_id:existing,company_name:undefined}), e=>e.code==='22023');
   }
   await admin(`UPDATE core.companies SET status='verified' WHERE id='${existing}'`);
  });
  await t.test('revoked membership and role are not silently reactivated', async () => {
   await admin(`UPDATE core.memberships SET status='revoked',revoked_at=now() WHERE user_id='${candidate}' AND company_id='${company}'`);
   let before=await snapshot(); await assert.rejects(onboard(),e=>e.code==='42501'); assert.deepEqual(await snapshot(),before);
   await admin(`UPDATE core.memberships SET status='confirmed',revoked_at=NULL WHERE user_id='${candidate}' AND company_id='${company}'; UPDATE core.module_roles SET revoked_at=now() WHERE membership_id IN (SELECT id FROM core.memberships WHERE company_id='${company}')`);
   before=await snapshot(); await assert.rejects(onboard(),e=>e.code==='42501'); assert.deepEqual(await snapshot(),before);
  });
  await t.test('late audit failure rolls back every business record and audit entry', async () => {
   await admin("CREATE FUNCTION core.reject_test_approval() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='employer.onboard' THEN RAISE EXCEPTION 'injected audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER test_reject BEFORE INSERT ON core.audit FOR EACH ROW EXECUTE FUNCTION core.reject_test_approval()");
   const before=await snapshot();
   await assert.rejects(onboard({company_id:'10000000-0000-0000-0000-000000000099'}),/injected audit failure/);
   assert.deepEqual(await snapshot(),before);
   await admin('DROP TRIGGER test_reject ON core.audit; DROP FUNCTION core.reject_test_approval()');
  });
  await t.test('admin service cannot write tables or grant arbitrary roles and has no RLS bypass', async () => {
   await pool.connect();
   for (const q of ['INSERT INTO core.module_roles SELECT * FROM core.module_roles',"UPDATE core.companies SET status='verified'",'DELETE FROM core.audit','SET ROLE core_owner'])
     await assert.rejects(sql.query(q),e=>e.code==='42501');
   await admin('SELECT 1');
   assert.deepEqual((await sql.query("SELECT rolsuper,rolbypassrls,rolinherit,rolcreaterole FROM pg_roles WHERE rolname='core_employer_admin'")).rows[0],{rolsuper:false,rolbypassrls:false,rolinherit:false,rolcreaterole:false});
   assert.equal((await sql.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner WHERE r.rolname='core_employer_admin'")).rows[0].n,0);
   assert.deepEqual((await sql.query("SELECT proconfig FROM pg_proc WHERE oid='core.admin_onboard_employer(uuid,uuid,text,text)'::regprocedure")).rows[0].proconfig,['search_path=pg_catalog, pg_temp']);
  });
 } finally { await sql.close(); }
});
