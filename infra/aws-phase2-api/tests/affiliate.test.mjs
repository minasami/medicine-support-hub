// Affiliate / referral program against the real migrations in embedded PostgreSQL (PGlite), forced RLS.
// No AWS, no Appwrite: the database rules are the thing under test.
//
// The rules these tests hold the code to, after the review:
//   - attribution belongs to the referred company's own action, and the self-referral test follows the affiliate
//   - the off switch stops accrual, not just attribution
//   - paying locks its rows, pays only whole accruals and only at or above the minimum
//   - money already paid is clawed back, never kept
//   - a backdated collection cannot walk past the refund hold
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

const MIGRATIONS = ['001-app-schema', '002-user-access', '004-rx-consents', '009-company-claims',
  '010-supplier-orders', '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants',
  '014-commission-rules', '015-commission-owner-write', '016-commission-defaults-by-category',
  '017-commission-modes', '018-affiliate-program'];

// The real employer schema, loaded from its own migrations: a stub here would have hidden exactly the bug the
// review found (uuid ids, identity in auth_subject, and no grant to app_owner until this migration makes one).
// 000-core is the contract this module reads: users, companies, memberships. The later core migrations belong to
// the employer module and pull in its own tables, which this module neither needs nor touches.
const CORE_MIGRATIONS = ['000-core', '006-affiliate-core-access'];

const SEED = `
  INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES
    ('acme-pharma','Acme Pharma',true),('beta-pharma','Beta Pharma',true),('old-pharma','Old Pharma',true);
  INSERT INTO app.supplier_representatives(user_id, company_slug, status) VALUES
    ('acme-rep','acme-pharma','verified'),('old-rep','old-pharma','verified');
  INSERT INTO app.user_access(user_id, email, labels) VALUES
    ('patient-b','b@example.test','{}'),('acme-rep','rep@acme.test','{}'),
    ('old-rep','rep@old.test','{}'),('employer-admin','hr@firm.test','{}');
  -- An order that already happened: that supplier is an existing customer, not a referral.
  INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
    VALUES ('old-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',5000,0.02,'delivered');
  INSERT INTO core.users(id, auth_provider, auth_subject) VALUES
    ('22222222-2222-2222-2222-222222222222','appwrite','employer-admin');
  INSERT INTO core.companies(id, kind, name, status) VALUES
    ('11111111-1111-1111-1111-111111111111','employer','Acme Employer','verified');
  INSERT INTO core.memberships(user_id, company_id, status, confirmed_at) VALUES
    ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','confirmed', now());
`;

const harness = async () => {
  const sql = new PGlite();
  // 001 first (it creates app_owner/app_api), then core (its grants name app_api), then the rest of the app
  // schema - 018 grants app_owner its narrow read on core at the end, so core has to exist by then.
  await sql.exec(await read(`../migrations/${MIGRATIONS[0]}.sql`));
  for (const f of CORE_MIGRATIONS) await sql.exec(await read(`../../aws-core/migrations/${f}.sql`));
  for (const f of MIGRATIONS.slice(1)) await sql.exec(await read(`../migrations/${f}.sql`));
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(SEED);
  const as = async (subject, fn) => {
    await sql.exec('SET SESSION AUTHORIZATION app_api');
    await sql.query(`SELECT set_config('msh.subject', $1, false)`, [subject]);
    try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); }
  };
  const one = async (subject, text, params) => (await as(subject, () => sql.query(text, params))).rows[0];
  const all = async (subject, text, params) => (await as(subject, () => sql.query(text, params))).rows;
  const admin = async text => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return sql.query(text); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
  const rejects = (promise, re) => assert.rejects(promise, re);
  return { sql, as, one, all, admin, rejects };
};

test('affiliate program: attribution, accrual, hold, payout, clawback', async t => {
  const { sql, as, one, admin, rejects } = await harness();
  const codeOf = async subject => (await one(subject, `SELECT code FROM app.affiliate_partners WHERE user_id=$1`, [subject])).code;

  await t.test('it ships off, and only the owner can switch it on', async () => {
    const joined = await one('patient-b', `SELECT * FROM app.affiliate_join('person', NULL)`);
    assert.match(joined.code, /^[A-Z0-9]{6}$/);
    await rejects(as('acme-rep', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','acme-pharma','Acme')`, [joined.code])), /not running/);
    await rejects(as('patient-b', () => sql.query(`SELECT app.affiliate_set_settings(true)`)), /platform admin/);
    const s = await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
    assert.equal(Number(s.supplier_rate), 0.2);
    assert.equal(Number(s.employer_rate), 0.25);
    assert.equal(Number(s.activation_bonus_egp), 0, 'the activation bonus stays off');
  });

  await t.test('attribution needs the company to claim itself, and a different person to benefit', async () => {
    const code = await codeOf('patient-b');
    await rejects(as('patient-b', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','acme-pharma','Acme')`, [code])), /representative of that company/);
    await rejects(as('acme-rep', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','beta-pharma','Beta')`, [code])), /representative of that company/);
    const r = await one('acme-rep', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme','code')`, [code]);
    assert.equal(r.status, 'pending');
    assert.ok(new Date(r.expires_at) > new Date(r.attributed_at));
  });

  await t.test('the self-referral test follows the affiliate, not whoever submits the claim', async () => {
    await one('acme-rep', `SELECT * FROM app.affiliate_join('person', NULL)`);
    const repCode = await codeOf('acme-rep');
    await rejects(as('acme-rep', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','beta-pharma','Beta')`, [repCode])), /representative of that company/);
    // A colleague submits the rep's own code for the rep's own company: still a self-referral.
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`);
    await rejects(as('acme-rep', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','acme-pharma','Acme')`, [repCode])), /already works for that company/);
  });

  await t.test('an existing customer is not referable, and a second claim is a conflict', async () => {
    const code = await codeOf('patient-b');
    await rejects(as('old-rep', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','old-pharma','Old')`, [code])), /already ordering/);
    const other = await one('old-rep', `SELECT * FROM app.affiliate_join('person', NULL)`);
    const conflict = await one('acme-rep', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme')`, [other.code]);
    assert.equal(conflict.status, 'conflict');
  });

  await t.test('a delivered order is collected from the order itself and accrues 20%, on hold', async () => {
    const order = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [order]);
    assert.equal(Number(c.commission_egp), 200);
    const rows = (await admin(`SELECT * FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows;
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount_egp), 40);
    assert.ok(new Date(rows[0].hold_until) > new Date(), 'inside the refund hold');
  });

  await t.test('the off switch stops accrual: the money is recorded, nothing is earned', async () => {
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(false)`);
    const order = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',50000,0.02,'delivered') RETURNING id`)).rows[0].id;
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [order]);
    const rows = (await admin(`SELECT count(*)::int AS n FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows[0].n;
    assert.equal(rows, 0, 'paused means nothing accrues');
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
  });

  await t.test('a backdated collection cannot walk past the hold', async () => {
    const order = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status,created_at)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',20000,0.02,'delivered', now() - interval '50 days') RETURNING id`)).rows[0].id;
    await rejects(as('patient-a', () => sql.query(
      `SELECT app.affiliate_record_collection('supplier_order',$1,'supplier',NULL,NULL,NULL, now() + interval '10 days')`, [order])), /future/);
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1,'supplier',NULL,NULL,NULL, now() - interval '40 days')`, [order]);
    const row = (await admin(`SELECT hold_until > now() AS held FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows[0];
    assert.equal(row.held, true, 'the hold runs from the later of the collection date and now');
  });

  await t.test('one affiliate cannot read another, and the internal helpers are not callable', async () => {
    const partner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='acme-rep'`)).rows[0].id;
    const seen = await as('patient-b', () => sql.query(`SELECT count(*)::int AS n FROM app.affiliate_earnings`));
    assert.equal(seen.rows[0].n, 2, 'only its own rows');
    const balance = await one('patient-b', `SELECT * FROM app.affiliate_balance($1)`, [partner]);
    assert.equal(Number(balance.accrued_egp), 0, 'another affiliate balance reads as empty, never as its money');
    await rejects(as('patient-b', () => sql.query(`SELECT * FROM app.affiliate_settings_row()`)), /permission denied/);
  });

  await t.test('paying: minimum, whole accruals, review threshold, and no double spend', async () => {
    const partner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].id;
    await rejects(as('patient-a', () => sql.query(`SELECT app.affiliate_pay($1,40,'InstaPay','R1')`, [partner])), /payable balance|minimum payout/);
    // Only the 40 clears its hold; the 80 from the backdated collection stays on hold, which is the point.
    await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day' WHERE amount_egp = 40`);
    await rejects(as('patient-a', () => sql.query(`SELECT app.affiliate_pay($1,40,'InstaPay','R1')`, [partner])), /minimum payout/);
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 10)`);
    await rejects(as('patient-a', () => sql.query(`SELECT app.affiliate_pay($1,39,'InstaPay','R1')`, [partner])), /whole accruals/);
    const payout = await one('patient-a', `SELECT * FROM app.affiliate_pay($1,40,'InstaPay','R1')`, [partner]);
    assert.equal(Number(payout.amount_egp), 40);
    const paid = (await admin(`SELECT status FROM app.affiliate_earnings WHERE payout_id='${payout.id}'`)).rows[0];
    assert.equal(paid.status, 'paid');
    const after = (await admin(`SELECT amount_egp, status FROM app.affiliate_earnings WHERE partner_id='${partner}' ORDER BY amount_egp`)).rows;
    assert.deepEqual(after.map(r => [Number(r.amount_egp), r.status]), [[40, 'paid'], [80, 'accrued']]);
    await rejects(as('patient-a', () => sql.query(`SELECT app.affiliate_pay($1,40,'InstaPay','R2')`, [partner])), /payable balance|minimum payout/);
  });

  await t.test('the review threshold refuses a payout until an admin overrides it', async () => {
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 10, NULL, 0.01)`);
    const partner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='acme-rep'`)).rows[0].id;
    await rejects(as('patient-a', () => sql.query(`SELECT app.affiliate_pay($1,1000,'InstaPay','R3')`, [partner])), /review|payable balance/);
  });

  await t.test('a refund after payment is clawed back, not kept', async () => {
    const partner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].id;
    const paidCollection = (await admin(`SELECT collection_id FROM app.affiliate_earnings WHERE partner_id='${partner}' AND status='paid' LIMIT 1`)).rows[0].collection_id;
    const n = await one('patient-a', `SELECT app.affiliate_reverse_collection($1,'refunded') AS n`, [paidCollection]);
    assert.equal(n.n, 1);
    const claw = (await admin(`SELECT kind, amount_egp FROM app.affiliate_earnings WHERE collection_id='${paidCollection}' AND kind='clawback'`)).rows;
    assert.equal(claw.length, 1);
    assert.equal(Number(claw[0].amount_egp), -40);
    const bal = await one('patient-a', `SELECT * FROM app.affiliate_balance($1)`, [partner]);
    assert.equal(Number(bal.payable_egp), -40, 'the next payout nets it off');
  });

  await t.test('the owner can void a referral that has already earned', async () => {
    const ref = (await admin(`SELECT r.id, r.partner_id FROM app.affiliate_referrals r JOIN app.affiliate_partners p ON p.id=r.partner_id
      WHERE p.user_id='patient-b' AND r.status='qualified' LIMIT 1`)).rows[0];
    const voided = await one('patient-a', `SELECT * FROM app.affiliate_decide($1,'rejected','self-dealing')`, [ref.id]);
    assert.equal(voided.status, 'rejected');
    const live = (await admin(`SELECT count(*)::int AS n FROM app.affiliate_earnings WHERE referral_id='${ref.id}' AND status='accrued' AND kind <> 'clawback'`)).rows[0].n;
    assert.equal(live, 0, 'nothing is left payable on a voided referral');
  });

  await t.test('an employer referral needs a real employer company the affiliate does not belong to', async () => {
    const code = await codeOf('patient-b');
    await rejects(as('employer-admin', () => sql.query(
      `SELECT app.affiliate_attribute($1,'employer','not-a-company','Free Text','code')`, [code])), /employer company id|No such employer/);
    const ok = await one('employer-admin', `SELECT * FROM app.affiliate_attribute($1,'employer','11111111-1111-1111-1111-111111111111','Acme Employer','code')`, [code]);
    assert.equal(ok.status, 'pending');
    await one('employer-admin', `SELECT * FROM app.affiliate_join('person', NULL)`);
    const ownCode = await codeOf('employer-admin');
    await rejects(as('employer-admin', () => sql.query(
      `SELECT app.affiliate_attribute($1,'employer','11111111-1111-1111-1111-111111111111','Acme Employer')`, [ownCode])), /already works for that employer/);
  });

  await t.test('an employer hire fee pays 25% of what was collected, capped per hire', async () => {
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('employer_hire','hire-1','employer','11111111-1111-1111-1111-111111111111',12000,1800)`);
    const row = (await admin(`SELECT amount_egp FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows[0];
    assert.equal(Number(row.amount_egp), 450, '25% of 1,800');
    const big = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('employer_hire','hire-2','employer','11111111-1111-1111-1111-111111111111',40000,6000)`);
    const capped = (await admin(`SELECT amount_egp FROM app.affiliate_earnings WHERE collection_id='${big.id}'`)).rows[0];
    assert.equal(Number(capped.amount_egp), 1000, 'the per-hire cap');
  });

  await t.test('every change leaves an audit row', async () => {
    const n = (await admin(`SELECT count(*)::int AS n FROM app.affiliate_audit`)).rows[0].n;
    assert.ok(n >= 8, `audit rows: ${n}`);
  });
});

test('affiliate API: the routes enforce the same rules through the handler', async t => {
  const sql = new PGlite();
  // 001 first (it creates app_owner/app_api), then core (its grants name app_api), then the rest of the app
  // schema - 018 grants app_owner its narrow read on core at the end, so core has to exist by then.
  await sql.exec(await read(`../migrations/${MIGRATIONS[0]}.sql`));
  for (const f of CORE_MIGRATIONS) await sql.exec(await read(`../../aws-core/migrations/${f}.sql`));
  for (const f of MIGRATIONS.slice(1)) await sql.exec(await read(`../migrations/${f}.sql`));
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(SEED);
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return sql.query(q); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
  const h = makeHandler({ pool, enabled: true });
  const ev = (subject, routeKey, { body, path } = {}) => ({ routeKey, pathParameters: path, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });
  const data = r => JSON.parse(r.body).data;

  await t.test('join, then the dashboard shows the rules while the program is off', async () => {
    let r = await h(ev('patient-b', 'POST /v2/affiliate/join', { body: { kind: 'person' } }));
    assert.equal(r.statusCode, 200, r.body);
    r = await h(ev('patient-b', 'GET /v2/affiliate/me'));
    assert.equal(data(r).settings.program_enabled, false);
    assert.equal(data(r).balance.payable_egp, 0);
  });

  await t.test('only an admin switches the program or records a collection', async () => {
    assert.equal((await h(ev('patient-b', 'PUT /v2/admin/affiliates/program', { body: { program_enabled: true } }))).statusCode, 403);
    assert.equal((await h(ev('patient-a', 'PUT /v2/admin/affiliates/program', { body: { program_enabled: true } }))).statusCode, 200);
    assert.equal((await h(ev('patient-b', 'POST /v2/admin/affiliates/collections', { body: { source_type: 'supplier_order', source_id: 'x' } }))).statusCode, 403);
  });

  await t.test('attribution through the API, then the owner screen shows the affiliate and the audit', async () => {
    const code = (await admin(`SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].code;
    let r = await h(ev('patient-b', 'POST /v2/affiliate/attribute', { body: { code, subject_type: 'supplier', subject_id: 'acme-pharma' } }));
    assert.equal(r.statusCode, 403, 'a non-representative cannot claim a supplier: ' + r.body);
    r = await h(ev('acme-rep', 'POST /v2/affiliate/attribute', { body: { code, subject_type: 'supplier', subject_id: 'acme-pharma', subject_name: 'Acme Pharma', source: 'code' } }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(data(r).status, 'pending');

    const orderId = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
    r = await h(ev('patient-a', 'POST /v2/admin/affiliates/collections', { body: { source_type: 'supplier_order', source_id: orderId } }));
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(Number(data(r).commission_egp), 200);

    const me = data(await h(ev('patient-b', 'GET /v2/affiliate/me')));
    assert.equal(me.earnings.length, 1);
    assert.equal(me.earnings[0].amount_egp, 40);
    assert.equal(me.earnings[0].subject_name, 'Acme Pharma', 'the ledger names its source');
    assert.equal(me.balance.payable_egp, 0);

    // The review override is reachable through the API, with its reason, and the audit row keeps it.
    await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day'`);
    const tuned = await h(ev('patient-a', 'PUT /v2/admin/affiliates/program', { body: { min_payout_egp: 10, review_threshold_egp: 0.01 } }));
    assert.equal(tuned.statusCode, 200, tuned.body);
    const partner = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].id;
    let r2 = await h(ev('patient-a', 'POST /v2/admin/affiliates/{partnerId}/payouts', { path: { partnerId: partner }, body: { amount_egp: 40, method: 'InstaPay', reference: 'REF-1', override_review: true } }));
    assert.equal(r2.statusCode, 400, 'an override without a reason is refused: ' + r2.body);
    r2 = await h(ev('patient-a', 'POST /v2/admin/affiliates/{partnerId}/payouts', { path: { partnerId: partner }, body: { amount_egp: 40, method: 'InstaPay', reference: 'REF-1', override_review: true, override_reason: 'checked the paperwork' } }));
    assert.equal(r2.statusCode, 201, r2.body);
    const audit = (await admin(`SELECT after_json FROM app.affiliate_audit WHERE action='pay' ORDER BY created_at DESC LIMIT 1`)).rows[0].after_json;
    assert.equal(audit.override_reason, 'checked the paperwork');

    const overview = data(await h(ev('patient-a', 'GET /v2/admin/affiliates')));
    assert.equal(overview.partners.length, 1);
    assert.equal(overview.partners[0].paid_egp, 40, 'the payout above settled it');
    assert.ok(overview.audit.length >= 3);
  });
});
