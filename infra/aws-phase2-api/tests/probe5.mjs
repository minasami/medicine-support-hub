// Round 2c: clawback, netting, review threshold, payout-time self-referral.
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
    ('acme-pharma','Acme',true),('beta-pharma','Beta',true);
  INSERT INTO app.supplier_representatives(user_id, company_slug, status) VALUES
    ('rep-acme','acme-pharma','verified'),('supplier-rep','beta-pharma','verified');
  INSERT INTO app.user_access(user_id, email, labels) VALUES
    ('patient-b','b@example.test','{}'),('supplier-rep','rep@beta.test','{}');
`);
const as = async (s, fn) => { await sql.exec('SET SESSION AUTHORIZATION app_api'); await sql.query(`SELECT set_config('msh.subject',$1,false)`,[s]); try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const one = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows[0];
const admin = async (t, p) => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return await sql.query(t, p); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const show = (l, v) => console.log(l, JSON.stringify(v));
const tryIt = async (l, fn) => { try { const r = await fn(); show(l + ' => OK', r); return r; } catch (e) { show(l + ' => REFUSED', e.message); } };
const order = async (slug, sub) => (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('${slug}','pharmacist-a','pharmacy','P','[]',${sub},0.02,'delivered') RETURNING id`)).rows[0].id;

await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
const b = await one('patient-b', `SELECT * FROM app.affiliate_join('person',NULL)`);
await one('rep-acme', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme','code')`, [b.code]);

console.log('--- A. clawback after a real payout, and netting on the next one');
const c1 = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('acme-pharma', 100000)]);
const c2 = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('acme-pharma', 100000)]);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day'`);
show('A0 ledger', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);
await tryIt('A1 pay 800', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,800,'InstaPay','P1')`, [b.id]));
await tryIt('A2 reverse the first paid collection', () => one('patient-a', `SELECT app.affiliate_reverse_collection($1,'order refunded')`, [c1.id]));
show('A3 ledger', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);
show('A4 balance (payable is negative)', (await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [b.id])));
await tryIt('A5 pay while the balance is negative', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,400,'InstaPay','P2')`, [b.id]));
await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('acme-pharma', 200000)]);
await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('acme-pharma', 100000)]);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day' WHERE status='accrued'`);
show('A6 payable after new accruals', (await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [b.id])));
await tryIt('A7 pay the netted balance of 800', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,800,'InstaPay','P3')`, [b.id]));
show('A8 ledger after netting', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);
show('A9 balance', (await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [b.id])));

console.log('--- B. review threshold');
await admin(`UPDATE app.affiliate_settings SET review_threshold_egp = 100, min_payout_egp = 0`);
await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('acme-pharma', 50000)]);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day' WHERE status='accrued'`);
await tryIt('B1 payout above the threshold, no override', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,200,'InstaPay','P4')`, [b.id]));
await tryIt('B2 same payout with the override the API never sends', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,200,'InstaPay','P4','ok',true)`, [b.id]));

console.log('--- C. payout-time self-referral check on a referral that predates the fix');
await admin(`UPDATE app.affiliate_settings SET review_threshold_egp = 100000`);
const rep = await one('supplier-rep', `SELECT * FROM app.affiliate_join('person',NULL)`);
const o = await order('beta-pharma', 100000);
const col = (await admin(`INSERT INTO app.affiliate_collections(source_type,source_id,subject_type,subject_id,base_egp,commission_egp)
  VALUES ('supplier_order',$1,'supplier','beta-pharma',100000,2000) RETURNING id`, [o])).rows[0].id;
const ref = (await admin(`INSERT INTO app.affiliate_referrals(partner_id,subject_type,subject_id,status,expires_at)
  VALUES ($1,'supplier','beta-pharma','qualified', now() + interval '300 days') RETURNING id`, [rep.id])).rows[0].id;
await admin(`INSERT INTO app.affiliate_earnings(partner_id,referral_id,collection_id,basis_egp,rate,amount_egp,status,hold_until)
  VALUES ($1,$2,$3,2000,0.2,400,'accrued', now() - interval '1 day')`, [rep.id, ref, col]);
await tryIt('C1 pay a self-referral that predates the fix', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,400,'InstaPay','P5')`, [rep.id]));
await sql.close();
