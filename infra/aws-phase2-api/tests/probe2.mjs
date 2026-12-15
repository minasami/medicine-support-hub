import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const read = p => readFile(new URL(p, import.meta.url), 'utf8');
const sql = new PGlite();
for (const f of ['001-app-schema', '002-user-access', '004-rx-consents', '009-company-claims', '010-supplier-orders',
  '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants', '014-commission-rules', '015-commission-owner-write',
  '016-commission-defaults-by-category', '017-commission-modes', '018-affiliate-program']) {
  await sql.exec(await read(`../migrations/${f}.sql`));
}
await sql.exec(await read('./fixture.sql'));
await sql.exec(`
  INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES ('acme-pharma','Acme',true);
  INSERT INTO app.user_access(user_id, email, labels) VALUES ('patient-b','b@example.test','{}');
`);
const as = async (s, fn) => { await sql.exec('SET SESSION AUTHORIZATION app_api'); await sql.query(`SELECT set_config('msh.subject',$1,false)`,[s]); try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const one = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows[0];
const admin = async (t, p) => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return await sql.query(t, p); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const show = (l, v) => console.log(l, JSON.stringify(v));

await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
const code = (await one('patient-b', `SELECT * FROM app.affiliate_join('person',NULL)`)).code;
// A supplier claim now belongs to the company: the owner records it on the affiliate's behalf through the
// manual path, which is the only way without a representative of that supplier.
const ref = await one('patient-a', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme','manual')`, [code]);
const ord = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('acme-pharma','pharmacist-a','pharmacy','P','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [ord]);

// (e) does a collection accrue while the program is switched off?
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(false)`);
const ord2 = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('acme-pharma','pharmacist-a','pharmacy','P','[]',50000,0.02,'delivered') RETURNING id`)).rows[0].id;
try {
  const c2 = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [ord2]);
  show('e accrual while program off: collection recorded', { id: c2.id, commission: c2.commission_egp });
} catch (e) { show('e accrual while program off => refused', e.message); }
show('e ledger', (await admin(`SELECT kind, basis_egp, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);

// (a) the owner rejects the referral: does the money go away?
try { await one('patient-a', `SELECT * FROM app.affiliate_decide($1,'rejected','self-dealing found')`, [ref.id]); show('a owner could reject a qualified referral','yes'); }
catch (e) { show('a owner rejecting a qualified referral => refused', e.message); }
show('a ledger after rejection', (await admin(`SELECT amount_egp, status FROM app.affiliate_earnings`)).rows);
show('a balance after rejection', (await one('patient-b', `SELECT * FROM app.affiliate_balance((SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'))`)));

// (b) minimum payout vs whole balance (min is 500 by default)
show('b min payout setting', (await admin(`SELECT min_payout_egp FROM app.affiliate_settings`)).rows);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day'`);
const bPartner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].id;
try { show('b payout of 40 below the 500 minimum', await one('patient-a', `SELECT * FROM app.affiliate_pay($1,40,'InstaPay','R1')`, [bPartner])); }
catch (e) { show('b payout of 40 => refused', e.message); }

// (c) what an affiliate sees of its own earning's source
show('c own earnings through the API join', (await as('patient-b', () => sql.query(
  `SELECT e.amount_egp, c.source_type, c.collected_at FROM app.affiliate_earnings e LEFT JOIN app.affiliate_collections c ON c.id=e.collection_id`))).rows);
await sql.close();
