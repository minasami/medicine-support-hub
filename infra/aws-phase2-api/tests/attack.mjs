// Adversarial probe of migration 018 against the real migrations in PGlite, forced RLS.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = p => readFile(new URL(p, import.meta.url), 'utf8');
const sql = new PGlite();
for (const f of ['001-app-schema', '002-user-access', '004-rx-consents', '009-company-claims',
  '010-supplier-orders', '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants',
  '014-commission-rules', '015-commission-owner-write', '016-commission-defaults-by-category',
  '017-commission-modes', '018-affiliate-program']) {
  await sql.exec(await read(`../migrations/${f}.sql`));
}
await sql.exec(await read('./fixture.sql'));
await sql.exec(`
  INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES
    ('acme-pharma','Acme Pharma',true),('beta-pharma','Beta Pharma',true),('gamma-pharma','Gamma Pharma',true);
  INSERT INTO app.supplier_representatives(user_id, company_slug, status) VALUES
    ('supplier-rep','acme-pharma','verified'),('supplier-rep','beta-pharma','verified');
  INSERT INTO app.user_access(user_id, email, labels) VALUES
    ('patient-b','b@example.test','{}'),('supplier-rep','rep@acme.test','{}');
`);

const as = async (subject, fn) => {
  await sql.exec('SET SESSION AUTHORIZATION app_api');
  await sql.query(`SELECT set_config('msh.subject', $1, false)`, [subject]);
  try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); }
};
const one = async (subject, text, params) => (await as(subject, () => sql.query(text, params))).rows[0];
const all = async (subject, text, params) => (await as(subject, () => sql.query(text, params))).rows;
const admin = async (text, params) => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return await sql.query(text, params); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const show = (label, v) => console.log(label, typeof v === 'string' ? v : JSON.stringify(v));
const tryIt = async (label, fn) => { try { const r = await fn(); show(label + ' => OK', r); return r; } catch (e) { show(label + ' => REFUSED', e.message); } };

// 1. program off
await tryIt('1 attribution while off', () => one('patient-b', `SELECT app.affiliate_attribute('ABCDEF','supplier','acme-pharma','Acme')`));

// 2. owner switches on
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);

// 3. the supplier's own rep joins the program
const repPartner = await one('supplier-rep', `SELECT * FROM app.affiliate_join('person', NULL)`);
show('3 rep partner code', repPartner.code);

// 4a. rep submits their own code for their own supplier -> refused
await tryIt('4a self-attribution by the rep', () => one('supplier-rep',
  `SELECT app.affiliate_attribute($1,'supplier','beta-pharma','Beta')`, [repPartner.code]));

// 4b. a friend submits the rep's code for the rep's own supplier -> ?
const bypass = await tryIt('4b friend submits the rep code for the rep own supplier', () => one('patient-b',
  `SELECT app.affiliate_attribute($1,'supplier','beta-pharma','Beta','code')`, [repPartner.code]));

// 5. money arrives: an order is delivered and the owner records the collection
const order = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('beta-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
const coll = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [order]);
show('5 commission collected', coll.commission_egp);
show('5 earnings rows', (await admin(`SELECT partner_id, amount_egp, status, hold_until::date AS hold FROM app.affiliate_earnings`)).rows);
show('5 is the earner the rep own partner?', repPartner.id);

// 6. any signed-in user can claim any supplier with no relationship and no consent
const repCode = (await admin(`SELECT code FROM app.affiliate_partners WHERE user_id='supplier-rep'`)).rows[0].code;
await tryIt('6 unrelated user claims gamma-pharma', () => one('patient-b',
  `SELECT app.affiliate_attribute($1,'supplier','gamma-pharma','Gamma')`, [repCode]));

// 7. balance of another affiliate through the granted definer function
const otherPartner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='supplier-rep'`)).rows[0].id;
await tryIt('7 patient-b reads the rep balance', () => one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [otherPartner]));
await tryIt('7 patient-b reads settings row', () => one('patient-b', `SELECT program_enabled, note FROM app.affiliate_settings_row()`));

// 8. employer referrals: no existence check, no self-dealing check
await one('patient-b', `SELECT * FROM app.affiliate_join('person', NULL)`);
const bCode = (await one('patient-b', `SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'`)).code;
await tryIt('8 patient-b claims itself as an employer', () => one('patient-b',
  `SELECT app.affiliate_attribute($1,'employer','patient-b-own-firm','My Own Firm','code')`, [bCode]));
const hire = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('employer_hire','hire-0001','employer','patient-b-own-firm',40000,10000)`, []);
show('8 employer hire collected', hire.commission_egp);
show('8 earnings after the hire', (await admin(`SELECT partner_id, kind, basis_egp, amount_egp FROM app.affiliate_earnings ORDER BY created_at`)).rows);

// 9. a non-admin writing the ledger directly
const bPartnerId = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].id;
await tryIt('9 non-admin inserts an accrual', () => as('patient-b', () => sql.query(
  `INSERT INTO app.affiliate_earnings(partner_id, collection_id, basis_egp, rate, amount_egp, hold_until) VALUES ($1,$2,1,0.2,1,now())`,
  [bPartnerId, coll.id])));
await tryIt('9 non-admin marks an accrual paid', () => as('patient-b', () => sql.query(
  `UPDATE app.affiliate_earnings SET status='paid'`)));
await tryIt('9 non-admin records a collection', () => as('patient-b', () => sql.query(
  `SELECT app.affiliate_record_collection('employer_hire','hire-0002','employer','x',1,1000)`)));
await tryIt('9 non-admin pays itself', () => as('patient-b', () => sql.query(
  `SELECT app.affiliate_pay((SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'), 1000, 'x','y')`)));

// 10. a backdated collected_at walks past the hold
// The owner claims gamma on the rep's behalf through the documented manual path, so the backdate test can run.
await one('patient-a', `SELECT * FROM app.affiliate_attribute((SELECT code FROM app.affiliate_partners WHERE user_id='supplier-rep'),'supplier','gamma-pharma','Gamma','manual')`);
// A collection 40 days old has to belong to an order at least that old; the rule now refuses anything else.
const order2 = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status,created_at)
  VALUES ('gamma-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',20000,0.02,'delivered', now() - interval '50 days') RETURNING id`)).rows[0].id;
const back = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1,'supplier',NULL,NULL,NULL, now() - interval '40 days')`, [order2]);
show('10 backdated collection at', back.collected_at);
show('10 its earning', (await admin(`SELECT amount_egp, status, hold_until < now() AS payable_now FROM app.affiliate_earnings WHERE collection_id=$1`, [back.id])).rows);

// 11. refund after payout: no deduction path
const payable = (await admin(`SELECT partner_id, sum(amount_egp) s FROM app.affiliate_earnings WHERE status='accrued' AND hold_until <= now() GROUP BY 1`)).rows;
show('11 payable per partner', payable);
if (payable.length) {
  const p = payable[0];
  await tryIt('11 pay the payable balance', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,$2,'InstaPay','REF-9')`, [p.partner_id, p.s]));
  await tryIt('11 reverse the paid collection', () => one('patient-a', `SELECT app.affiliate_reverse_collection($1,'refunded')`, [back.id]));
  show('11 ledger after', (await admin(`SELECT collection_id, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);
}

// 12. the audit trail and settings are readable by any signed-in user?
await tryIt('12 patient-b reads the audit', () => all('patient-b', `SELECT entity, action FROM app.affiliate_audit`));
await tryIt('12 patient-b reads all partners', () => all('patient-b', `SELECT user_id, code FROM app.affiliate_partners`));
await sql.close();
