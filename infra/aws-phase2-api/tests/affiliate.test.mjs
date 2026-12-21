// Affiliate / referral program against the real migrations in embedded PostgreSQL (PGlite), forced RLS.
// No AWS, no Appwrite: the database rules are the thing under test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('affiliate program: attribution, collection, ledger, payout, abuse', async t => {
  const sql = new PGlite();
  for (const f of ['001-app-schema', '002-user-access', '004-rx-consents', '009-company-claims',
    '010-supplier-orders', '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants',
    '014-commission-rules', '015-commission-owner-write', '016-commission-defaults-by-category',
    '017-commission-modes', '018-affiliate-program',
    // The owner screen names each affiliate through app.admin_user_email(), the admin-only lookup migration 019
    // adds on top of the self-read-only app.user_access. Loading it keeps this schema the one the API runs on.
    '019-admin-user-email']) {
    await sql.exec(await read(`../migrations/${f}.sql`));
  }
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(`
    INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES
      ('acme-pharma','Acme Pharma',true),('beta-pharma','Beta Pharma',true),('old-pharma','Old Pharma',true);
    INSERT INTO app.supplier_representatives(user_id, company_slug, status) VALUES
      ('supplier-rep','acme-pharma','verified');
    INSERT INTO app.user_access(user_id, email, labels) VALUES
      ('patient-b','b@example.test','{}'),
      ('supplier-rep','rep@acme.test','{}');
    -- An order that already happened: this supplier is an existing customer, not a referral.
    INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('old-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',5000,0.02,'delivered');
  `);

  // Every call below runs as the real non-owner runtime role with the caller's subject set.
  const as = async (subject, fn) => {
    await sql.exec('SET SESSION AUTHORIZATION app_api');
    await sql.query(`SELECT set_config('msh.subject', $1, false)`, [subject]);
    try { return await fn(); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); }
  };
  const one = async (subject, text, params) => (await as(subject, () => sql.query(text, params))).rows[0];
  const admin = async text => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return sql.query(text); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
  const rejects = async (promise, re) => assert.rejects(promise, re);

  await t.test('the program ships off: nothing can be attributed', async () => {
    const joined = await one('pharmacist-a', `SELECT * FROM app.affiliate_join('person', NULL)`);
    assert.match(joined.code, /^[A-Z0-9]{6}$/);
    await rejects(as('patient-b', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','acme-pharma','Acme')`, [joined.code])), /not running/);
  });

  await t.test('only the owner can switch it on or set rates', async () => {
    await rejects(as('pharmacist-a', () => sql.query(`SELECT app.affiliate_set_settings(true)`)), /platform admin/);
    const s = await one('patient-a', `SELECT * FROM app.affiliate_set_settings(true)`);
    assert.equal(s.program_enabled, true);
    assert.equal(Number(s.supplier_rate), 0.2);
    assert.equal(Number(s.employer_rate), 0.25);
    assert.equal(Number(s.supplier_cap_egp), 5000);
    assert.equal(Number(s.activation_bonus_egp), 0, 'the activation bonus is off until he asks for it');
  });

  let referralId;
  await t.test('a pharmacist refers a supplier; the claim is bound and dated', async () => {
    const code = (await one('pharmacist-a', `SELECT code FROM app.affiliate_partners WHERE user_id='pharmacist-a'`)).code;
    const r = await one('patient-b', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme Pharma','code')`, [code]);
    referralId = r.id;
    assert.equal(r.status, 'pending');
    assert.equal(r.subject_id, 'acme-pharma');
    assert.ok(new Date(r.expires_at) > new Date(r.attributed_at));
  });

  await t.test('a supplier cannot refer itself, and an existing customer is not referable', async () => {
    await rejects(as('supplier-rep', () => sql.query(
      `SELECT app.affiliate_attribute('ABC123','supplier','acme-pharma','Acme')`)), /cannot refer itself|Unknown referral code/);
    const code = (await one('pharmacist-a', `SELECT code FROM app.affiliate_partners WHERE user_id='pharmacist-a'`)).code;
    await rejects(as('patient-b', () => sql.query(
      `SELECT app.affiliate_attribute($1,'supplier','old-pharma','Old Pharma')`, [code])), /already ordering/);
  });

  await t.test('a second claim on the same supplier is a conflict and pays nothing', async () => {
    await one('patient-b', `SELECT * FROM app.affiliate_join('person', NULL)`);
    const other = (await one('patient-b', `SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'`)).code;
    const r = await one('patient-b', `SELECT * FROM app.affiliate_attribute($1,'supplier','acme-pharma','Acme')`, [other]);
    assert.equal(r.status, 'conflict');
  });

  let orderId;
  await t.test('commission is read from the order, never typed, and only a delivered order counts', async () => {
    orderId = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
    const order = (await admin(`SELECT subtotal_egp, commission_egp FROM app.supplier_orders WHERE id='${orderId}'`)).rows[0];
    assert.equal(Number(order.commission_egp), 200, '2% of 10,000 is stamped by the commission trigger');
    const placed = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',1000,0.02,'placed') RETURNING id`)).rows[0].id;
    await rejects(as('patient-a', () => sql.query(
      `SELECT app.affiliate_record_collection('supplier_order',$1)`, [placed])), /delivered/);
    await rejects(as('pharmacist-a', () => sql.query(
      `SELECT app.affiliate_record_collection('supplier_order',$1)`, [orderId])), /platform admin/);
  });

  await t.test('collecting pays 20% of the collected commission into the ledger, on hold', async () => {
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [orderId]);
    assert.equal(Number(c.commission_egp), 200);
    const rows = (await admin(`SELECT * FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows;
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount_egp), 40, '20% of 200');
    assert.equal(rows[0].status, 'accrued');
    assert.ok(new Date(rows[0].hold_until) > new Date(), 'inside the refund hold');
    const ref = (await admin(`SELECT status, first_collected_at FROM app.affiliate_referrals WHERE id='${referralId}'`)).rows[0];
    assert.equal(ref.status, 'qualified');
    assert.ok(ref.first_collected_at);
  });

  await t.test('the same transaction cannot be collected twice', async () => {
    await rejects(as('patient-a', () => sql.query(
      `SELECT app.affiliate_record_collection('supplier_order',$1)`, [orderId])), /duplicate key|unique/i);
  });

  await t.test('an affiliate sees only its own ledger; a non-admin sees nothing of the owner screen', async () => {
    const mine = await as('pharmacist-a', () => sql.query(`SELECT count(*)::int AS n FROM app.affiliate_earnings`));
    assert.equal(mine.rows[0].n, 1);
    const other = await as('patient-b', () => sql.query(`SELECT count(*)::int AS n FROM app.affiliate_earnings`));
    assert.equal(other.rows[0].n, 0, 'a different affiliate sees none of it');
    const collections = await as('pharmacist-a', () => sql.query(`SELECT count(*)::int AS n FROM app.affiliate_collections`));
    assert.equal(collections.rows[0].n, 0, 'collections are the owner\'s');
  });

  await t.test('nothing is payable inside the hold, and a payout must cover whole accruals', async () => {
    await rejects(as('patient-a', () => sql.query(
      `SELECT app.affiliate_pay((SELECT id FROM app.affiliate_partners WHERE user_id='pharmacist-a'), 40, 'InstaPay', 'REF-1')`)),
      /payable balance|minimum payout/);
    await admin(`UPDATE app.affiliate_earnings SET hold_until = now() - interval '1 day'`);
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 10)`);
    await rejects(as('patient-a', () => sql.query(
      `SELECT app.affiliate_pay((SELECT id FROM app.affiliate_partners WHERE user_id='pharmacist-a'), 39, 'InstaPay', 'REF-1')`)),
      /whole accruals/);
    const payout = await one('patient-a', `SELECT * FROM app.affiliate_pay((SELECT id FROM app.affiliate_partners WHERE user_id='pharmacist-a'), 40, 'InstaPay', 'REF-1')`);
    assert.equal(Number(payout.amount_egp), 40);
    const paid = (await admin(`SELECT status, payout_id FROM app.affiliate_earnings`)).rows[0];
    assert.equal(paid.status, 'paid');
    assert.equal(paid.payout_id, payout.id);
  });

  await t.test('a refund after payment cannot be reversed silently', async () => {
    const c = (await admin(`SELECT id FROM app.affiliate_collections LIMIT 1`)).rows[0].id;
    await rejects(as('patient-a', () => sql.query(`SELECT app.affiliate_reverse_collection($1,'refunded')`, [c])),
      /already paid out/);
  });

  await t.test('an employer referral pays 25% of the collected fee, capped per hire', async () => {
    const code = (await one('pharmacist-a', `SELECT code FROM app.affiliate_partners WHERE user_id='pharmacist-a'`)).code;
    await one('patient-b', `SELECT * FROM app.affiliate_attribute($1,'employer','acme-co','Acme Co')`, [code]);
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('employer_hire','hire-1','employer','acme-co',12000,1800)`);
    const rows = (await admin(`SELECT * FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows;
    assert.equal(Number(rows[0].amount_egp), 450, '25% of 1,800');
    const big = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('employer_hire','hire-2','employer','acme-co',40000,6000)`);
    const capped = (await admin(`SELECT amount_egp FROM app.affiliate_earnings WHERE collection_id='${big.id}'`)).rows[0];
    assert.equal(Number(capped.amount_egp), 1000, 'the per-hire cap');
  });

  await t.test('the supplier cap holds across collections', async () => {
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(NULL, 0.5, NULL, NULL, 100)`);
    const o = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
    const c = await one('patient-a', `SELECT * FROM app.affiliate_record_collection('supplier_order',$1)`, [o]);
    const row = (await admin(`SELECT amount_egp FROM app.affiliate_earnings WHERE collection_id='${c.id}'`)).rows[0];
    assert.equal(Number(row.amount_egp), 60, '40 was already accrued, so this one stops at the 100 cap');
  });

  await t.test('pausing the program stops attribution and the switch is audited', async () => {
    await one('patient-a', `SELECT * FROM app.affiliate_set_settings(false)`);
    await rejects(as('patient-b', () => sql.query(
      `SELECT app.affiliate_attribute((SELECT code FROM app.affiliate_partners WHERE user_id='pharmacist-a'),'supplier','beta-pharma','Beta')`)),
      /not running/);
    const audit = (await admin(`SELECT count(*)::int AS n FROM app.affiliate_audit WHERE entity='settings'`)).rows[0].n;
    assert.ok(audit >= 3, 'every settings change leaves an audit row');
    const partnerAudit = (await admin(`SELECT count(*)::int AS n FROM app.affiliate_audit WHERE entity='partner'`)).rows[0].n;
    assert.ok(partnerAudit >= 2, 'joining is audited too');
  });
});

test('affiliate API: the routes enforce the same rules through the handler', async t => {
  const sql = new PGlite();
  for (const f of ['001-app-schema', '002-user-access', '004-rx-consents', '009-company-claims',
    '010-supplier-orders', '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants',
    '014-commission-rules', '015-commission-owner-write', '016-commission-defaults-by-category',
    '017-commission-modes', '018-affiliate-program',
    // The owner screen names each affiliate through app.admin_user_email(), the admin-only lookup migration 019
    // adds on top of the self-read-only app.user_access. Loading it keeps this schema the one the API runs on.
    '019-admin-user-email']) {
    await sql.exec(await read(`../migrations/${f}.sql`));
  }
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(`
    INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES ('acme-pharma','Acme Pharma',true);
    INSERT INTO app.user_access(user_id, email, labels) VALUES ('patient-b','b@example.test','{}');
    INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered');
  `);
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return sql.query(q); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
  const h = makeHandler({ pool, enabled: true });
  const ev = (subject, routeKey, { body, path } = {}) => ({ routeKey, pathParameters: path, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });
  const data = r => JSON.parse(r.body).data;

  await t.test('a signed-in user joins and gets a code; the dashboard shows the rules', async () => {
    let r = await h(ev('pharmacist-a', 'POST /v2/affiliate/join', { body: { kind: 'person' } }));
    assert.equal(r.statusCode, 200, r.body);
    const partner = data(r);
    assert.match(partner.code, /^[A-Z0-9]{6}$/);
    r = await h(ev('pharmacist-a', 'GET /v2/affiliate/me'));
    assert.equal(data(r).partner.code, partner.code);
    assert.equal(data(r).settings.program_enabled, false, 'it ships off');
    assert.equal(data(r).balance.payable_egp, 0);
  });

  await t.test('nobody but an admin can switch the program on, record a collection or pay', async () => {
    for (const [route, body] of [['PUT /v2/admin/affiliates/program', { program_enabled: true }],
      ['POST /v2/admin/affiliates/collections', { source_type: 'supplier_order', source_id: 'x' }],
      ['GET /v2/admin/affiliates', undefined]]) {
      const r = await h(ev('pharmacist-a', route, { body }));
      assert.equal(r.statusCode, 403, `${route} is admin only`);
    }
    assert.equal((await h(ev('patient-a', 'PUT /v2/admin/affiliates/program', { body: { program_enabled: true } }))).statusCode, 200);
  });

  await t.test('attribution through the API, then a collection pays 20% of the commission', async () => {
    const code = (await admin(`SELECT code FROM app.affiliate_partners WHERE user_id='pharmacist-a'`)).rows[0].code;
    let r = await h(ev('patient-b', 'POST /v2/affiliate/attribute', { body: { code, subject_type: 'supplier', subject_id: 'acme-pharma', subject_name: 'Acme Pharma' } }));
    assert.equal(r.statusCode, 400, 'an existing customer is refused: ' + r.body);
    await admin(`UPDATE app.supplier_orders SET status='cancelled'`);
    r = await h(ev('patient-b', 'POST /v2/affiliate/attribute', { body: { code, subject_type: 'supplier', subject_id: 'acme-pharma', subject_name: 'Acme Pharma' } }));
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(data(r).status, 'pending');

    const orderId = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
    r = await h(ev('patient-a', 'POST /v2/admin/affiliates/collections', { body: { source_type: 'supplier_order', source_id: orderId } }));
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(Number(data(r).commission_egp), 200);

    const me = data(await h(ev('pharmacist-a', 'GET /v2/affiliate/me')));
    assert.equal(me.earnings.length, 1);
    assert.equal(me.earnings[0].amount_egp, 40);
    assert.equal(me.earnings[0].status, 'accrued');
    assert.equal(me.balance.accrued_egp, 40);
    assert.equal(me.balance.payable_egp, 0, 'still inside the refund hold');

    const other = data(await h(ev('patient-b', 'GET /v2/affiliate/me')));
    assert.equal(other.earnings.length, 0, 'another affiliate sees nothing of it');
  });

  await t.test('the owner screen lists the affiliate, its earnings and the audit trail', async () => {
    const overview = data(await h(ev('patient-a', 'GET /v2/admin/affiliates')));
    assert.equal(overview.partners.length, 1);
    assert.equal(overview.partners[0].accrued_egp, 40);
    assert.equal(overview.referrals[0].subject_id, 'acme-pharma');
    assert.ok(overview.audit.length >= 3);
    assert.equal(overview.settings.program_enabled, true);
  });
});

// The eleven affiliate routes, as the handler implements them, on the schema production runs.
//
// The API test above stops at migration 019, and that is how the product shipped a bug this file could not
// see: production never granted app_api EXECUTE on app.affiliate_settings_row(), so every affiliate route
// answered 403 {"error":"Access denied"} for weeks, for the owner's own admin account, while the suite was
// green. 051 is that grant. 042 (the seven-argument app.affiliate_pay captured from production) is not
// loaded here because it builds on 041, which needs the core schema these tests do not create; the handler
// calls affiliate_pay with five arguments, which both the 018 and the 042 definitions accept.
const PRODUCTION_MIGRATIONS = ['001-app-schema', '002-user-access', '004-rx-consents', '009-company-claims',
  '010-supplier-orders', '011-pharmacy-stock-and-sales', '012-pharmacy-stock-read-grants',
  '014-commission-rules', '015-commission-owner-write', '016-commission-defaults-by-category',
  '017-commission-modes', '018-affiliate-program', '019-admin-user-email',
  '051-grant-affiliate-settings-row-to-app-api'];

test('affiliate API: every route answers for a signed-in user on the schema production runs', async t => {
  const sql = new PGlite();
  for (const f of PRODUCTION_MIGRATIONS) await sql.exec(await read(`../migrations/${f}.sql`));
  await sql.exec(await read('./fixture.sql'));
  await sql.exec(`
    INSERT INTO app.supplier_profiles(company_slug, company_name, is_orderable) VALUES
      ('acme-pharma','Acme Pharma',true),('beta-pharma','Beta Pharma',true),('gamma-pharma','Gamma Pharma',true);
    INSERT INTO app.user_access(user_id, email, labels) VALUES ('patient-b','b@example.test','{}');
  `);
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { return sql.query(q); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
  const h = makeHandler({ pool, enabled: true });
  const ev = (subject, routeKey, { body, path } = {}) => ({ routeKey, pathParameters: path, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { authorizer: subject ? { lambda: { authProvider: 'appwrite', authSubject: subject } } : undefined } });
  const call = async (subject, routeKey, opts) => { const r = await h(ev(subject, routeKey, opts)); return { status: r.statusCode, body: JSON.parse(r.body) }; };
  const data = r => r.body.data;

  await t.test('the privilege production was missing is granted in this schema', async () => {
    const ok = (await admin(`SELECT has_function_privilege('app_api','app.affiliate_settings_row()','EXECUTE') AS ok`)).rows[0].ok;
    assert.equal(ok, true, 'app_api must execute app.affiliate_settings_row(): without migration 051 every affiliate route answers 403 "Access denied"');
  });

  await t.test('without that grant the route answers the generic text, and only then', async () => {
    // Production's ACL carried 018's revoke and not its grant, so app_api could not execute
    // app.affiliate_settings_row() and every affiliate route answered 403 {"error":"Access denied"}.
    // That state is reproduced here on purpose: it pins the shape the owner actually saw, and it proves
    // these routes depend on the grant rather than passing for some other reason.
    const asOwner = async text => { await sql.exec('SET SESSION AUTHORIZATION postgres'); try { await sql.exec(text); } finally { await sql.exec('RESET SESSION AUTHORIZATION'); } };
    await asOwner('REVOKE EXECUTE ON FUNCTION app.affiliate_settings_row() FROM app_api');
    let r = await call('patient-b', 'GET /v2/affiliate/me');
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error, 'Access denied', 'this is the exact text production answered');
    await asOwner('GRANT EXECUTE ON FUNCTION app.affiliate_settings_row() TO app_api');
    r = await call('patient-b', 'GET /v2/affiliate/me');
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  await t.test('a signed-in user with no affiliate row gets an empty dashboard, not a refusal', async () => {
    const r = await call('patient-b', 'GET /v2/affiliate/me');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = data(r);
    assert.equal(d.partner, null);
    assert.equal(d.balance, null);
    assert.deepEqual([d.referrals.length, d.earnings.length, d.payouts.length], [0, 0, 0]);
    assert.equal(d.settings.program_enabled, false, 'it ships off');
    assert.equal(typeof d.settings.supplier_rate, 'number', 'the page formats a number, never a pg numeric string');
  });

  await t.test('no affiliate route answers with the generic permission text', async () => {
    const routes = [
      ['GET /v2/affiliate/me', {}],
      ['POST /v2/affiliate/join', { body: { kind: 'person' } }],
      ['PUT /v2/affiliate/me', { body: { payout_method: 'instapay', payout_reference: 'sweep@example.test' } }],
      ['POST /v2/affiliate/attribute', { body: { code: 'ZZZZZZ', subject_type: 'supplier', subject_id: 'acme-pharma' } }],
      ['GET /v2/admin/affiliates', {}],
      ['PUT /v2/admin/affiliates/program', { body: { program_enabled: true } }],
      ['PUT /v2/admin/affiliates/{partnerId}', { path: { partnerId: 'x' }, body: { status: 'paused' } }],
      ['PATCH /v2/admin/affiliates/referrals/{referralId}', { path: { referralId: 'x' }, body: { decision: 'qualified' } }],
      ['POST /v2/admin/affiliates/collections', { body: { source_type: 'supplier_order', source_id: 'x' } }],
      ['POST /v2/admin/affiliates/collections/{collectionId}/reverse', { path: { collectionId: 'x' }, body: { reason: 'test' } }],
      ['POST /v2/admin/affiliates/{partnerId}/payouts', { path: { partnerId: 'x' }, body: { amount_egp: 1, method: 'instapay', reference: 'x' } }],
    ];
    assert.equal(routes.length, 11, 'the eleven routes template.yaml declares');
    for (const [route, opts] of routes) {
      const r = await call('sweep-user', route, opts);
      assert.notEqual(r.body.error, 'Access denied',
        `${route} answered the generic permission text: a database privilege is missing (see 051)`);
      assert.ok(r.body.data !== undefined || r.body.error !== undefined, `${route} answered neither data nor an error: ${JSON.stringify(r.body)}`);
      assert.ok(r.status < 500, `${route} answered ${r.status}: ${JSON.stringify(r.body)}`);
    }
  });

  await t.test('a user joins once and keeps their own payout details', async () => {
    let r = await call('patient-b', 'POST /v2/affiliate/join', { body: { kind: 'person' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const code = data(r).code;
    assert.match(code, /^[A-Z0-9]{6}$/);
    r = await call('patient-b', 'POST /v2/affiliate/join', { body: { kind: 'person' } });
    assert.equal(data(r).code, code, 'joining twice returns the same affiliate, never a second one');

    r = await call('patient-b', 'PUT /v2/affiliate/me', { body: { payout_method: 'instapay', payout_reference: '01000000000' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(data(r).payout_method, 'instapay');
    assert.equal(data(r).payout_reference, '01000000000');

    r = await call('patient-b', 'PUT /v2/affiliate/me', { body: {} });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Nothing to save/);

    r = await call('nobody-yet', 'PUT /v2/affiliate/me', { body: { payout_method: 'instapay' } });
    assert.equal(r.status, 404);
    assert.match(r.body.error, /Join the program first/);
  });

  await t.test('switch it on, attribute, collect, then pay the balance out', async () => {
    // The screen sends a percentage and the database stores the fraction.
    let r = await call('patient-a', 'PUT /v2/admin/affiliates/program',
      { body: { program_enabled: true, supplier_rate: 20, min_payout_egp: 0, hold_days: 0 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(data(r).program_enabled, true);
    assert.equal(data(r).supplier_rate, 0.2, '20 percent is stored as 0.2');

    const code = (await admin(`SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].code;
    r = await call('patient-b', 'POST /v2/affiliate/attribute',
      { body: { code, subject_type: 'supplier', subject_id: 'acme-pharma', subject_name: 'Acme Pharma' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(data(r).status, 'pending');

    const order = (await admin(`INSERT INTO app.supplier_orders(company_slug,buyer_user_id,buyer_type,buyer_org_name,items_json,subtotal_egp,commission_rate,status)
      VALUES ('acme-pharma','pharmacist-a','pharmacy','Pharmacy A','[]',10000,0.02,'delivered') RETURNING id`)).rows[0].id;
    r = await call('patient-a', 'POST /v2/admin/affiliates/collections', { body: { source_type: 'supplier_order', source_id: order } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(Number(data(r).commission_egp), 200, '2% of a 10,000 order');
    const collectionId = data(r).$id;

    const mine = data(await call('patient-b', 'GET /v2/affiliate/me'));
    assert.equal(mine.earnings.length, 1);
    assert.equal(mine.earnings[0].amount_egp, 40, '20% of the 200 commission');
    assert.equal(mine.balance.payable_egp, 40, 'hold_days is 0, so it is payable now');
    const partnerId = mine.partner.$id;

    r = await call('patient-a', 'POST /v2/admin/affiliates/{partnerId}/payouts',
      { path: { partnerId }, body: { amount_egp: 40, method: 'instapay', reference: 'PAY-1' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(Number(data(r).amount_egp), 40);

    const after = data(await call('patient-b', 'GET /v2/affiliate/me'));
    assert.equal(after.balance.paid_egp, 40);
    assert.equal(after.payouts.length, 1);
    assert.equal(after.payouts[0].amount_egp, 40);

    // Nothing is payable now, and the database refuses rather than the handler.
    r = await call('patient-a', 'POST /v2/admin/affiliates/{partnerId}/payouts',
      { path: { partnerId }, body: { amount_egp: 10, method: 'instapay', reference: 'PAY-2' } });
    assert.equal(r.status, 400, JSON.stringify(r.body));

    // A refunded commission cannot claw back money already paid out; it says to deduct it next time.
    r = await call('patient-a', 'POST /v2/admin/affiliates/collections/{collectionId}/reverse',
      { path: { collectionId }, body: { reason: 'order refunded' } });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, /paid/i);
  });

  await t.test('the owner decides a referral, and a paused affiliate cannot claim', async () => {
    const code = (await admin(`SELECT code FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].code;
    let r = await call('patient-b', 'POST /v2/affiliate/attribute',
      { body: { code, subject_type: 'supplier', subject_id: 'beta-pharma', subject_name: 'Beta Pharma' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const referralId = data(r).$id;

    r = await call('patient-a', 'PATCH /v2/admin/affiliates/referrals/{referralId}',
      { path: { referralId }, body: { decision: 'rejected', note: 'not a new customer' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(data(r).status, 'rejected');

    const id = (await admin(`SELECT id FROM app.affiliate_partners WHERE user_id='patient-b'`)).rows[0].id;
    r = await call('patient-a', 'PUT /v2/admin/affiliates/{partnerId}', { path: { partnerId: id }, body: { status: 'paused' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(data(r).status, 'paused');

    r = await call('patient-b', 'POST /v2/affiliate/attribute',
      { body: { code, subject_type: 'supplier', subject_id: 'gamma-pharma', subject_name: 'Gamma Pharma' } });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, /not active/i, 'a paused affiliate stops earning');
  });

  await t.test('the owner screen gets the shapes its page reads', async () => {
    const r = await call('patient-a', 'GET /v2/admin/affiliates');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = data(r);
    assert.equal(typeof o.settings.program_enabled, 'boolean');
    assert.equal(o.partners.length, 2, 'patient-b and the sweep user who joined');
    assert.equal(typeof o.partners[0].accrued_egp, 'number');
    assert.ok(o.partners.some(p => p.user_email === 'b@example.test'), 'the page names each affiliate by email');
    assert.ok(o.collections.length >= 1);
    assert.equal(typeof o.collections[0].commission_egp, 'number');
    assert.equal(o.payouts.length, 1);
    assert.equal(typeof o.payouts[0].amount_egp, 'number');
    assert.ok(o.audit.length >= 3, 'switch on, collection, payout and the decision are all audited');
    assert.ok(o.audit.some(a => a.actor_email === 'a@example.test'), 'the audit names the admin who acted');
  });
});
