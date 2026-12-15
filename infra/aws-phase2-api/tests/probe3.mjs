// Round 2: verify PR #531 against my own repro, restore the attacks, and probe what the fixes opened.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const read = p => readFile(new URL(p, import.meta.url), 'utf8');
const sql = new PGlite();
await sql.exec(await read(`../migrations/001-app-schema.sql`));
await sql.exec(await read(`../../aws-core/migrations/000-core.sql`));
await sql.exec(await read(`../../aws-core/migrations/006-affiliate-core-access.sql`));
for (const f of ['002-user-access', '004-rx-consents', '009-company-claims', '010-supplier-orders',
  '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants', '014-commission-rules', '015-commission-owner-write',
  '016-commission-defaults-by-category', '017-commission-modes', '018-affiliate-program']) {
  await sql.exec(await read(`../migrations/${f}.sql`));
}
await sql.exec(await read('./fixture.sql'));
await sql.exec(`
  INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES
    ('acme-pharma','Acme Pharma',true),('beta-pharma','Beta Pharma',true),('gamma-pharma','Gamma Pharma',true);
  INSERT INTO app.supplier_representatives(user_id, company_slug, status) VALUES
    ('supplier-rep','beta-pharma','verified'),('rep-acme','acme-pharma','verified'),('rep-gamma','gamma-pharma','verified');
  INSERT INTO app.user_access(user_id, email, labels) VALUES
    ('patient-b','b@example.test','{}'),('supplier-rep','rep@beta.test','{}');
  -- The real core contract, from its own migrations: uuid ids, identity in auth_subject.
  INSERT INTO core.users(auth_provider, auth_subject) VALUES ('appwrite','patient-b');
  INSERT INTO core.companies(kind,name,status) VALUES ('employer','Beta Employer Ltd','verified');
  INSERT INTO core.memberships(user_id, company_id, status, confirmed_at)
    SELECT u.id, c.id, 'confirmed', now() FROM core.users u, core.companies c WHERE u.auth_subject='patient-b';
`);
const empId = (await sql.query(`SELECT id::text FROM core.companies LIMIT 1`)).rows[0].id;

const as = async (s, fn) => { await sql.exec('SET SESSION AUTHORIZATION app_api'); await sql.query(`SELECT set_config('msh.subject',$1,false)`,[s]); try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const one = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows[0];
const all = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows;
const admin = async (t, p) => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return await sql.query(t, p); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const show = (l, v) => console.log(l, JSON.stringify(v));
const tryIt = async (l, fn) => { try { const r = await fn(); show(l + ' => OK', r); return r; } catch (e) { show(l + ' => REFUSED', e.message); } };

console.log('--- A. can app_owner see core at all (018 grants nothing on schema core)');
await admin(`SET SESSION AUTHORIZATION app_owner`).catch(()=>{});
show('A to_regclass as app_owner', (await admin(`SELECT to_regclass('core.companies') IS NOT NULL AS seen`)).rows[0]);
await sql.exec('SET SESSION AUTHORIZATION app_owner');
try { show('A direct select as app_owner', (await sql.query(`SELECT count(*)::int AS n FROM core.companies`)).rows[0]); }
catch (e) { show('A direct select as app_owner => REFUSED', e.message); }
finally { await sql.exec('RESET SESSION AUTHORIZATION'); }

console.log('--- B/C/D. employer referrals with core present and no grant to app_owner');
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
await one('patient-b', `SELECT * FROM app.affiliate_join('person',NULL)`);
const bCode = (await one('patient-b', `SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'`)).code;
await tryIt('B admin manual with a real company uuid', () => one('patient-a', `SELECT app.affiliate_attribute($1,'employer',$2,'Beta Employer','manual')`, [bCode, empId]));
await tryIt('C admin manual with a free-text employer', () => one('patient-a', `SELECT app.affiliate_attribute($1,'employer','not-a-company-at-all','Made Up','manual')`, [bCode]));
await tryIt('D the employer member claims it themselves', () => one('patient-b', `SELECT app.affiliate_attribute($1,'employer',$2,'Beta Employer','code')`, [bCode, empId]));

console.log('--- E. same call once app_owner is granted the core tables the code assumes');
await admin(`GRANT USAGE ON SCHEMA core TO app_owner`).catch(e=>show('E grant usage', e.message));
await admin(`GRANT SELECT ON core.companies, core.memberships TO app_owner`).catch(e=>show('E grant select', e.message));
await admin(`DELETE FROM app.affiliate_referrals`).catch(()=>{});
await tryIt('E admin manual with a real company uuid', () => one('patient-a', `SELECT app.affiliate_attribute($1,'employer',$2,'Beta Employer','manual')`, [bCode, empId]));
await tryIt('E the employer member claims it themselves', () => one('patient-b', `SELECT app.affiliate_attribute($1,'employer',$2,'Beta Employer','code')`, [bCode, empId]));
await sql.close();
