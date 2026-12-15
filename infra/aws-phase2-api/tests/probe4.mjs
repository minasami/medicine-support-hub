// Round 2b: the nine items, restored attacks, and what the fixes opened. Supplier/pharmacy path.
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
    ('patient-b','b@example.test','{}'),('supplier-rep','rep@beta.test','{}'),('rep-gamma','g@gamma.test','{}');
`);
const as = async (s, fn) => { await sql.exec('SET SESSION AUTHORIZATION app_api'); await sql.query(`SELECT set_config('msh.subject',$1,false)`,[s]); try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const one = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows[0];
const all = async (s, t, p) => (await as(s, () => sql.query(t, p))).rows;
const admin = async (t, p) => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return await sql.query(t, p); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
const show = (l, v) => console.log(l, JSON.stringify(v));
const tryIt = async (l, fn) => { try { const r = await fn(); show(l + ' => OK', r); return r; } catch (e) { show(l + ' => REFUSED', e.message); } };

console.log('--- 1. self-referral follows the affiliate');
const repPartner = await one('supplier-rep', `SELECT * FROM app.affiliate_join('person',NULL)`);
const bPartner = await one('patient-b', `SELECT * FROM app.affiliate_join('person',NULL)`);
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
await tryIt('1a rep submits own code for own company', () => one('supplier-rep', `SELECT app.affiliate_attribute($1,'supplier','beta-pharma','Beta')`, [repPartner.code]));
await tryIt('1b friend submits rep code for rep company', () => one('patient-b', `SELECT app.affiliate_attribute($1,'supplier','beta-pharma','Beta','code')`, [repPartner.code]));
await tryIt('1c the rep claims another company with a real code (legit referral)', () => one('supplier-rep', `SELECT app.affiliate_attribute($1,'supplier','gamma-pharma','Gamma','code')`, [bPartner.code]));
await tryIt('1d a stranger claims a company it does not represent', () => one('patient-b', `SELECT app.affiliate_attribute($1,'supplier','acme-pharma','Acme','code')`, [bPartner.code]));
await tryIt('1e the rep claims its own company for a second affiliate', () => one('rep-gamma', `SELECT app.affiliate_attribute($1,'supplier','gamma-pharma','Gamma','code')`, [bPartner.code]));

console.log('--- 2. the off switch');
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(false)`);
const o1 = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('gamma-pharma','pharmacist-a','pharmacy','P','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [o1]);
show('2 earnings while off', (await admin(`SELECT count(*)::int n FROM app.affiliate_earnings`)).rows[0]);
show('2 audit', (await admin(`SELECT action FROM app.affiliate_audit WHERE action='record_while_paused'`)).rows);
await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);

console.log('--- 3/6/7. payout, clawback, void');
const o2b = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('gamma-pharma','pharmacist-a','pharmacy','P','[]',50000,0.02,'delivered') RETURNING id`)).rows[0].id;
const c2 = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [o2b]);
show('3 earnings after collection', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings`)).rows);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day'`);
await tryIt('3a pay below the 500 minimum', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,200,'InstaPay','R1')`, [bPartner.id]));
await tryIt('3b pay the whole balance', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,1000,'InstaPay','R2')`, [bPartner.id]));
await tryIt('3c pay again', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,1000,'InstaPay','R3')`, [bPartner.id]));
await tryIt('6a reverse the paid collection', () => one('patient-a', `SELECT app.affiliate_reverse_collection($1,'refunded')`, [c2.id]));
show('6b ledger', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);
show('6c balance', (await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [bPartner.id])));
const o3 = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('gamma-pharma','pharmacist-a','pharmacy','P','[]',100000,0.02,'delivered') RETURNING id`)).rows[0].id;
await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [o3]);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day' WHERE status='accrued'`);
show('6d payable after clawback nets', (await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [bPartner.id])));
await tryIt('6e pay the netted balance', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,1960,'InstaPay','R4')`, [bPartner.id]));
show('6f ledger after netting', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);

console.log('--- 7. voiding an earned referral');
const refB = (await admin(`SELECT r.id, r.status FROM app.affiliate_referrals r JOIN app.affiliate_partners p ON p.id=r.partner_id WHERE p.user_id='patient-b' AND r.subject_id='gamma-pharma'`)).rows[0];
show('7a referral state', refB);
await tryIt('7b void it', () => one('patient-a', `SELECT app.affiliate_decide($1,'rejected','self-dealing found')`, [refB.id]));
show('7c ledger after void', (await admin(`SELECT kind, amount_egp, status FROM app.affiliate_earnings ORDER BY created_at`)).rows);

console.log('--- 8. review threshold');
await admin(`UPDATE app.affiliate_settings SET review_threshold_egp = 100, review_referrals_per_month = 100`);
const o4 = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
  VALUES ('acme-pharma','pharmacist-a','pharmacy','P','[]',100000,0.02,'delivered') RETURNING id`)).rows[0].id;
await one('patient-a', `SELECT * FROM app.affiliate_attribute((SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'),'supplier','acme-pharma','Acme','manual')`).catch(e=>show('8 attribution', e.message));
await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [o4]);
await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day' WHERE status='accrued'`);
await tryIt('8a payout at the threshold without override', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,2000,'InstaPay','R5')`, [bPartner.id]));
await tryIt('8b payout with the override the API never sends', () => one('patient-a', `SELECT * FROM app.affiliate_pay($1,2000,'InstaPay','R5','ok',true)`, [bPartner.id]));

console.log('--- 9. the low items');
await tryIt('9a settings row', () => one('patient-b', `SELECT * FROM app.affiliate_settings_row()`));
await tryIt('9b code generator', () => one('patient-b', `SELECT app.affiliate_new_code()`));
await tryIt('9c another partner balance', () => one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [repPartner.id]));
show('9d collections visible to a partner with a rejected referral on the subject', (await all('patient-b', `SELECT subject_id, commission_egp FROM app.affiliate_collections WHERE subject_id='gamma-pharma'`)).length);
await sql.close();
