import test from 'node:test'; import assert from 'node:assert/strict';
import { planRun, estimateExportReads } from '../src/plan.mjs';
import { createFixtureClient } from '../src/fixture-client.mjs';
import { resolveCollections, idsFromSchemaFile } from '../src/collections.mjs';
import { getJson } from '../src/store.mjs';
import { synthDocs, tmpStore } from './helpers.mjs';

test('estimate: n reads, +1 when the last page is empty, 1 for an empty collection', () => {
  assert.equal(estimateExportReads(0, 500), 1);
  assert.equal(estimateExportReads(499, 500), 499);
  assert.equal(estimateExportReads(1000, 500), 1001);
});

test('phase 0 issues one limit-1 count per exported collection and writes plan.json', async () => {
  const client = createFixtureClient({ a: synthDocs(3), b: [], medicines: synthDocs(10) });
  const { store } = tmpStore();
  const cols = [{ id: 'a', mode: 'export' }, { id: 'b', mode: 'export' }, { id: 'medicines', mode: 'aws' }, { id: 's', mode: 'skip' }];
  const plan = await planRun({ client, collections: cols, store, runId: 'r1', pageSize: 2 });
  assert.equal(plan.ok, true);
  assert.deepEqual(client.calls, [{ op: 'count', c: 'a' }, { op: 'count', c: 'b' }]); // nothing for aws/skip
  assert.equal(plan.phase0Reads, 2);
  assert.equal(plan.totalReads, 2 + 3 + 1);
  assert.deepEqual(await getJson(store, 'appwrite-export/r1/plan.json'), plan);
});

test('aborts when the estimate exceeds the budget (incl. reads already used this cycle)', async () => {
  const client = createFixtureClient({ a: synthDocs(100) });
  const plan = await planRun({ client, collections: [{ id: 'a', mode: 'export' }], store: null, runId: 'r', budget: 150, readsAlreadyUsed: 60 });
  assert.equal(plan.ok, false); assert.match(plan.reasons[0], /> budget 150/);
  await assert.rejects(planRun({ client, collections: [], runId: 'r', budget: 2_000_000 }), /budget must be/);
});

test('a total of 5000 is treated as a floor: abort unless a countHint (or maxDocs) is given', async () => {
  const client = createFixtureClient({ big: synthDocs(5200, 'big') });
  const p1 = await planRun({ client, collections: [{ id: 'big', mode: 'export' }], runId: 'r', budget: 100_000 });
  assert.equal(p1.ok, false); assert.match(p1.reasons[0], /floor/);
  const p2 = await planRun({ client, collections: [{ id: 'big', mode: 'export' }], runId: 'r', budget: 100_000, countHints: { big: 5200 } });
  assert.equal(p2.ok, true); assert.equal(p2.collections[0].expected, 5200);
  const p3 = await planRun({ client, collections: [{ id: 'big', mode: 'export', maxDocs: 6000 }], runId: 'r', budget: 100_000 });
  assert.equal(p3.ok, true); assert.equal(p3.collections[0].estimatedReads, 6000);
});

test('medicines can never be exported from Appwrite without the flag AND a cap', async () => {
  const client = createFixtureClient({ medicines: synthDocs(5) });
  await assert.rejects(planRun({ client, collections: [{ id: 'medicines', mode: 'export' }], runId: 'r' }), /medicines/);
  await assert.rejects(planRun({ client, collections: [{ id: 'medicines', mode: 'export' }], runId: 'r', allowMedicinesExport: true }), /maxDocs/);
  const p = await planRun({ client, collections: [{ id: 'medicines', mode: 'export', maxDocs: 2 }], runId: 'r', allowMedicinesExport: true });
  assert.equal(p.collections[0].estimatedReads, 2);
  assert.equal(client.calls.length, 1);
});

test('collection list: config plus optional schema-extractor file in any common shape', () => {
  const config = { collections: [{ id: 'a', mode: 'skip' }] };
  assert.deepEqual(idsFromSchemaFile(['x', { id: 'y' }, { collectionId: 'z' }]), ['x', 'y', 'z']);
  assert.deepEqual(idsFromSchemaFile({ collections: { p: {}, q: {} } }), ['p', 'q']);
  const list = resolveCollections({ config, schemaJson: { collections: [{ name: 'b' }, { name: 'a' }] } });
  assert.deepEqual(list.map((c) => [c.id, c.mode, c.source]), [['a', 'skip', 'config'], ['b', 'export', 'schema-extractor']]);
  assert.deepEqual(resolveCollections({ config, schemaJson: null }).map((c) => c.id), ['a']);
  assert.throws(() => resolveCollections({ config: { collections: [{ id: 'a;drop' }] } }), /bad collection id/);
});

test('bad numbers never disable the budget, and a bad config spends no reads', async () => {
  const client = createFixtureClient({ a: synthDocs(3), medicines: synthDocs(3) });
  for (const bad of [{ budget: 1.5 }, { readsAlreadyUsed: NaN }, { readsAlreadyUsed: -5 }, { budget: NaN }, { pageSize: 0 }, { countHints: { a: NaN } }, { readsAlreadyUsed: 200_000 }]) {
    await assert.rejects(planRun({ client, collections: [{ id: 'a', mode: 'export' }], runId: 'r', ...bad }));
  }
  await assert.rejects(planRun({ client, collections: [{ id: 'a', mode: 'export' }, { id: 'medicines', mode: 'export' }], runId: 'r' }), /medicines/);
  await assert.rejects(planRun({ client, collections: [{ id: 'a', mode: 'export', maxDocs: '10' }], runId: 'r' }), /maxDocs/);
  await assert.rejects(planRun({ client, collections: [{ id: 'a', mode: 'export' }, { id: 'b', mode: 'export' }], runId: 'r', budget: 10, readsAlreadyUsed: 9 }), /phase 0 alone/);
  assert.equal(client.calls.length, 0);
});

test('re-planning a run that already has export state is refused', async () => {
  const { store } = tmpStore();
  await store.put('appwrite-export/r9/state.json', Buffer.from('{}'));
  await assert.rejects(planRun({ client: createFixtureClient({}), collections: [], store, runId: 'r9' }), /already has state.json/);
});
