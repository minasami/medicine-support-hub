import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';

// Exercise the actual HTTP handler with isolated Stripe/REST boundaries.
// No credentials, network, or live payment records are used.
async function harness() {
  const events = new Map();
  const writes = [];
  let failTable;
  const context = createContext({ Buffer, process: { env: { STRIPE_WEBHOOK_SECRET: 'fixture' } } });
  async function serviceRest(path, init = {}) {
    const url = new URL(path, 'https://fixture.invalid');
    const table = url.pathname.split('/').at(-1);
    const id = url.searchParams.get('stripe_event_id')?.replace(/^eq\./, '');
    if (!init.method) return events.has(id) ? [{ ...events.get(id) }] : [];
    const body = JSON.parse(init.body);
    if (failTable === table) { failTable = undefined; throw new Error('transient storage failure'); }
    if (table === 'stripe_webhook_events') {
      if (init.method === 'POST') {
        if (events.has(body.stripe_event_id) && !init.headers.Prefer.includes('resolution=ignore-duplicates')) {
          throw new Error('duplicate event primary key');
        }
        if (!events.has(body.stripe_event_id)) events.set(body.stripe_event_id, { ...body, processing_status: 'received' });
      } else {
        const row = events.get(id);
        if (url.searchParams.get('processing_status') === 'neq.processed' && row?.processing_status === 'processed') return;
        if (row) Object.assign(row, body);
      }
    } else writes.push({ table, body });
    return null;
  }
  const exports = {
    appUrl() {}, requireUser() {}, serviceRest,
    stripeClient: () => ({ webhooks: { constructEvent(raw, signature) {
      if (signature !== 'valid') throw new Error('invalid signature');
      return JSON.parse(raw.toString());
    } } }),
    applyCors() {}, errorStatus: () => 500,
    sendJson: (response, status, body) => Object.assign(response, { status, body }),
    sha256: () => 'fixture-hash',
  };
  const boundary = new SyntheticModule(Object.keys(exports), function () {
    for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
  }, { context });
  const source = await readFile(new URL('../../api/billing.js', import.meta.url), 'utf8');
  const module = new SourceTextModule(source, { context });
  await module.link(() => boundary);
  await module.evaluate();
  return { events, writes, failNext: table => { failTable = table; }, async deliver(event, signature = 'valid') {
    const response = {};
    await module.namespace.default({ method: 'POST', query: { action: 'webhook' }, headers: { 'stripe-signature': signature }, body: Buffer.from(JSON.stringify(event)) }, response);
    return response;
  } };
}

function checkout(id, status = 'paid', type = 'checkout.session.completed') {
  return { id, type, livemode: false, data: { object: { id: 'cs_fixture', payment_status: status, payment_intent: 'pi_fixture', amount_total: 2900, currency: 'usd', metadata: { payment_request_id: 'request-fixture' } } } };
}

for (const status of ['unpaid', 'no_payment_required', undefined]) {
  test(`does not record payment for status ${status}`, async () => {
    const h = await harness();
    const event = checkout('evt_unpaid');
    event.data.object.payment_status = status;
    assert.equal((await h.deliver(event)).status, 200);
    assert.equal(h.writes.length, 0);
    assert.equal(h.events.get(event.id).processing_status, 'processed');
  });
}

test('delayed payment unlocks only on the later paid event; processed duplicates do nothing', async () => {
  const h = await harness();
  await h.deliver(checkout('evt_complete', 'unpaid'));
  const paid = checkout('evt_async', 'paid', 'checkout.session.async_payment_succeeded');
  assert.equal((await h.deliver(paid)).status, 200);
  assert.deepEqual(h.writes.map(w => w.body.payment_status || w.body.status), ['paid', 'paid']);
  assert.equal((await h.deliver(paid)).body.duplicate, true);
  assert.equal(h.writes.length, 2);
});

for (const table of ['platform_payment_transactions', 'platform_payment_requests']) {
  test(`a failure writing ${table} can be retried`, async () => {
    const h = await harness();
    const event = checkout('evt_retry');
    h.failNext(table);
    assert.equal((await h.deliver(event)).status, 500);
    assert.equal(h.events.get(event.id).processing_status, 'failed');
    assert.equal((await h.deliver(event)).status, 200);
    assert.equal(h.events.get(event.id).processing_status, 'processed');
    assert.equal(h.events.get(event.id).error_message, null);
    assert.equal(h.writes.at(-1).body.status, 'paid');
  });
}

test('received receipt left by an interrupted worker is retried', async () => {
  const h = await harness();
  h.events.set('evt_received', { processing_status: 'received' });
  assert.equal((await h.deliver(checkout('evt_received'))).status, 200);
  assert.equal(h.writes.length, 2);
});

test('invalid signature is rejected before any database write', async () => {
  const h = await harness();
  assert.equal((await h.deliver(checkout('evt_invalid'), 'invalid')).status, 400);
  assert.equal(h.events.size, 0);
  assert.equal(h.writes.length, 0);
});
