// DELETE /v2/account now reaches the rows 007 and 008 were written before: the B2B buyer registration, company claims,
// the supplier console rows, commission delegation, the affiliate program and the correction loop. Same path a user
// takes (the handler route against the real migrations with forced RLS), same stubs for S3 only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDatabase } from './test-db.mjs';
import { makeHandler } from '../handler.mjs';

const ev = (subject, email, routeKey, body) => ({ routeKey, body: body === undefined ? undefined : JSON.stringify(body),
  requestContext: { authorizer: { lambda: { authProvider: 'cognito', authSubject: subject, authEmail: email } } } });
const data = r => JSON.parse(r.body).data;

test('deleting an account takes its B2B and account rows with it', async () => {
  const sql = await openTestDatabase({ fixture: true });
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.query(q); };
  const exec = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); await sql.exec(q); };
  const count = async q => Number((await admin(q)).rows[0].n);

  await exec(`INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES ('acme','Acme Pharma',true);
    INSERT INTO app.user_profiles(user_id, display_name) VALUES ('scratch-buyer','Scratch'),('keep-user','Keep');
    INSERT INTO app.b2b_buyers(user_id, buyer_type, org_name, licence_number, city, phone, status)
      VALUES ('scratch-buyer','pharmacy','Scratch Pharmacy','LIC-1','Cairo','0100','verified');
    INSERT INTO app.company_claims(user_id, company_slug, work_email, user_email, mobile_phone, notes)
      VALUES ('scratch-buyer','acme','w@acme.test','me@scratch.test','0100','claim note');
    INSERT INTO app.supplier_representatives(user_id, company_slug) VALUES ('scratch-buyer','acme');
    INSERT INTO app.supplier_products(company_slug, name, price_egp, created_by) VALUES ('acme','Box',10,'scratch-buyer');
    INSERT INTO app.supplier_orders(id, company_slug, buyer_user_id, buyer_type, buyer_org_name, items_json, subtotal_egp, commission_rate)
      VALUES ('ordS','acme','scratch-buyer','pharmacy','Scratch Pharmacy','[]',100,0.02);
    INSERT INTO app.supplier_order_events(order_id, actor_id, actor_role, to_status) VALUES ('ordS','scratch-buyer','buyer','placed');
    INSERT INTO app.supplier_team_members(company_slug, email, user_id) VALUES ('acme','me@scratch.test','scratch-buyer');
    INSERT INTO app.commission_delegates(user_id, role) VALUES ('scratch-buyer','representative');
    INSERT INTO app.data_reports(subject_type, subject_id, reporter_id) VALUES ('barcode','12345678','scratch-buyer');
    INSERT INTO app.source_trust(source_key) VALUES ('scratch-buyer');
    INSERT INTO app.platform_admin_grants(email) VALUES ('me@scratch.test');
    INSERT INTO app.affiliate_partners(user_id, code) VALUES ('scratch-buyer','SCRATCH1');
    INSERT INTO app.affiliate_referrals(partner_id, subject_type, subject_id, expires_at)
      SELECT id,'supplier','acme', now() + interval '30 days' FROM app.affiliate_partners WHERE user_id='scratch-buyer';
    INSERT INTO app.pharmacy_sales(pharmacy_id, sold_by, total_egp) VALUES ('pharmA','scratch-buyer', 50);
    INSERT INTO app.rx_consents(user_id) VALUES ('scratch-buyer');
    INSERT INTO app.user_trust(user_id) VALUES ('scratch-buyer');`);

  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const calls = [];
  const erase = { configured: true, async deleteImages(s) { calls.push('images:' + s); return 1; }, async deleteProofs(s) { calls.push('proofs:' + s); return 1; } };
  const h = makeHandler({ pool, enabled: true, erase });
  const r = await h(ev('scratch-buyer', 'me@scratch.test', 'DELETE /v2/account', { confirm: 'DELETE' }));
  assert.equal(r.statusCode, 200, r.body);
  const summary = data(r).summary;

  // The person's own rows are gone.
  for (const [what, q] of [
    ['buyer registration', "SELECT count(*) n FROM app.b2b_buyers WHERE user_id='scratch-buyer'"],
    ['company claim', "SELECT count(*) n FROM app.company_claims WHERE user_id='scratch-buyer'"],
    ['representative role', "SELECT count(*) n FROM app.supplier_representatives WHERE user_id='scratch-buyer'"],
    ['team membership', "SELECT count(*) n FROM app.supplier_team_members WHERE user_id='scratch-buyer' OR email='me@scratch.test'"],
    ['commission delegate', "SELECT count(*) n FROM app.commission_delegates WHERE user_id='scratch-buyer'"],
    ['source trust', "SELECT count(*) n FROM app.source_trust WHERE source_key='scratch-buyer'"],
    ['affiliate partner', "SELECT count(*) n FROM app.affiliate_partners WHERE user_id='scratch-buyer'"],
    ['affiliate referral', "SELECT count(*) n FROM app.affiliate_referrals WHERE subject_id='acme'"],
    ['profile', "SELECT count(*) n FROM app.user_profiles WHERE user_id='scratch-buyer'"],
    ['trust', "SELECT count(*) n FROM app.user_trust WHERE user_id='scratch-buyer'"],
    ['consent', "SELECT count(*) n FROM app.rx_consents WHERE user_id='scratch-buyer'"],
  ]) assert.equal(await count(q), 0, what);

  // Rows that belong to someone else's record stay, without the person.
  for (const [what, q] of [
    ['supplier order kept and anonymised', "SELECT count(*) n FROM app.supplier_orders WHERE id='ordS' AND buyer_user_id='deleted-user'"],
    ['order event anonymised', "SELECT count(*) n FROM app.supplier_order_events WHERE order_id='ordS' AND actor_id='deleted-user'"],
    ['product anonymised', "SELECT count(*) n FROM app.supplier_products WHERE company_slug='acme' AND created_by='deleted-user'"],
    ['report anonymised', "SELECT count(*) n FROM app.data_reports WHERE subject_id='12345678' AND reporter_id='deleted-user'"],
    ['counter sale anonymised', "SELECT count(*) n FROM app.pharmacy_sales WHERE pharmacy_id='pharmA' AND sold_by='deleted-user'"],
    ['admin grant revoked', "SELECT count(*) n FROM app.platform_admin_grants WHERE email='me@scratch.test' AND revoked_at IS NOT NULL"],
    ['summary names the buyer row', "SELECT count(*) n FROM app.user_profiles WHERE user_id='keep-user'"],
  ]) assert.equal(await count(q), 1, what);

  assert.deepEqual(calls, ['images:scratch-buyer', 'proofs:scratch-buyer']);
  assert.equal(data(r).proofs, 1);
  assert.equal(summary.b2b_buyers_deleted, 1);
  assert.equal(summary.supplier_orders_anonymised, 1);
  assert.equal(summary.company_claims_deleted, 1);
  assert.equal(summary.affiliate_partners_deleted, 1);
  assert.equal(summary.platform_admin_grants_revoked, 1);
  // Nobody else was touched.
  assert.equal(await count("SELECT count(*) n FROM app.user_trust WHERE user_id='patient-a'"), 1);
  assert.equal(await count("SELECT count(*) n FROM app.pharmacy_members WHERE user_id='pharmacist-a'"), 1);
});

test('an affiliate partner who is owed money keeps the ledger, loses the payout details', async () => {
  const sql = await openTestDatabase({ fixture: true });
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); return sql.query(q); };
  const exec = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); await sql.exec(q); };
  const count = async q => Number((await admin(q)).rows[0].n);

  await exec(`INSERT INTO app.supplier_profiles(company_slug, company_name) VALUES ('acme','Acme Pharma');
    INSERT INTO app.affiliate_partners(user_id, code, payout_method, payout_reference, note)
      VALUES ('paid-partner','PAIDPART1','bank','EG1234567890','owes March');
    INSERT INTO app.affiliate_collections(source_type, source_id, subject_type, subject_id, base_egp, commission_egp)
      VALUES ('supplier_order','so-1','supplier','acme',1000,20);
    INSERT INTO app.affiliate_earnings(partner_id, collection_id, basis_egp, amount_egp, hold_until)
      SELECT p.id, c.id, 20, 10, now() + interval '7 days' FROM app.affiliate_partners p, app.affiliate_collections c
       WHERE p.user_id='paid-partner';`);

  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const h = makeHandler({ pool, enabled: true, erase: { configured: true, async deleteImages() { return 0; } } });
  const r = await h(ev('paid-partner', null, 'DELETE /v2/account', { confirm: 'DELETE' }));
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(data(r).summary.affiliate_partner_kept_for_ledger, 1);
  assert.equal(await count("SELECT count(*) n FROM app.affiliate_partners WHERE user_id='paid-partner'"), 1);
  assert.equal(await count("SELECT count(*) n FROM app.affiliate_earnings e JOIN app.affiliate_partners p ON p.id=e.partner_id WHERE p.user_id='paid-partner'"), 1);
  assert.equal(await count("SELECT count(*) n FROM app.affiliate_partners WHERE user_id='paid-partner' AND payout_method IS NULL AND payout_reference IS NULL"), 1);
});
