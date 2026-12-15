// Round 2d: two clawbacks on one collection (a paid commission share plus a paid activation bonus).
// Before the fix, affiliate_earnings_once UNIQUE (collection_id, partner_id, kind) made the second clawback
// raise duplicate key, so the reversal rolled back and the referral could never be voided.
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
    ('rep-acme','acme-pharma','verified'),('rep-beta','beta-pharma','verified');
  INSERT INTO app.user_access(user_id, email, labels) VALUES
    ('patient-b','b@example.test','{}'),('patient-c','c@example.test','{}'),
    ('rep-beta','rep@beta.test','{}');
`);
const as = async (s, fn) => { await sql.exec('SET SESSION AUTHORIZATION app_api'); await sql.query(`SELECT set_config('msh.subject',$1,false)`,[s]); try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const one = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows[0];
const admin = async (t, p) => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return await sql.query(t, p); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const show = (l, v) => console.log(l, JSON.stringify(v));
const tryIt = async (l, fn) => { try { const r = await fn(); show(l + ' => OK', r); return r; } catch (e) { show(l + ' => REFUSED', e.message); return null; } };
const order = async (slug, sub) => (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('${slug}','pharmacist-a','pharmacy','P','[]',${sub},0.02,'delivered') RETURNING id`)).rows[0].id;
const ledger = async c => (await admin(`SELECT kind, amount_egp, status, clawback_of FROM app.affiliate_earnings WHERE collection_id = $1 ORDER BY kind, amount_egp`, [c])).rows;

// The program on, an activation bonus worth having, and nothing in the way of a payout.
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
await admin(`UPDATE app.affiliate_settings SET activation_bonus_egp = 300, activation_min_order_egp = 0,
  min_payout_egp = 0, review_threshold_egp = 100000, hold_days = 0`);

console.log('--- A. one paid collection carrying a commission share and an activation bonus');
const b = await one('patient-b', `SELECT * FROM app.affiliate_join('person',NULL)`);
await one('rep-acme', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme','code')`, [b.code]);
const c1 = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('acme-pharma', 100000)]);
show('A1 ledger on that collection', await ledger(c1.id));
show('A2 balance before the payout', await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [b.id]));
await tryIt('A3 pay both earnings in one payout', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,700,'InstaPay','P6-1')`, [b.id]));
show('A4 ledger after the payout', await ledger(c1.id));

console.log('--- B. reversing that paid collection must take back both earnings');
await tryIt('B1 reverse the paid collection', () => one('patient-a', `SELECT app.affiliate_reverse_collection($1,'order refunded')`, [c1.id]));
show('B2 ledger after the reversal', await ledger(c1.id));
show('B3 balance after the reversal', await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [b.id]));

console.log('--- C. the same collision through voiding a referral with two paid earnings');
const c3 = await one('patient-c', `SELECT * FROM app.affiliate_join('person',NULL)`);
await one('rep-beta', `SELECT * FROM app.affiliate_attribute($1,'supplier','beta-pharma','Beta','code')`, [c3.code]);
const c2 = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [await order('beta-pharma', 100000)]);
show('C1 ledger on that collection', await ledger(c2.id));
await tryIt('C2 pay both earnings in one payout', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,700,'InstaPay','P6-2')`, [c3.id]));
const ref = (await admin(`SELECT referral_id FROM app.affiliate_earnings WHERE collection_id = $1 LIMIT 1`, [c2.id])).rows[0].referral_id;
await tryIt('C3 void the referral', () => one('patient-a', `SELECT app.affiliate_decide($1,'rejected','self-dealing found')`, [ref]));
show('C4 ledger after the void', await ledger(c2.id));
show('C5 balance after the void', await one('patient-c', `SELECT * FROM app.affiliate_balance($1)`, [c3.id]));

console.log('--- D. the helper grants: app_api must not ask core who belongs to what');
await tryIt('D1 app_api calls core.company_exists', () => one('patient-a', `SELECT core.company_exists('11111111-1111-1111-1111-111111111111'::uuid)`));
await tryIt('D2 app_api calls core.subject_is_member', () => one('patient-a', `SELECT core.subject_is_member('patient-a','11111111-1111-1111-1111-111111111111'::uuid)`));
const o3 = await order('acme-pharma', 100000);
await tryIt('D3 app_api still records a collection through the API path', () => one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [o3]));
await sql.close();
