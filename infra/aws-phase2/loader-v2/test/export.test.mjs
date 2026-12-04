import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { planRun } from '../src/plan.mjs';
import { exportRun, verifyRun, decodeChunk, encodeChunk } from '../src/export.mjs';
import { createFixtureClient } from '../src/fixture-client.mjs';
import { createAppwriteClient } from '../src/appwrite.mjs';
import { getJson } from '../src/store.mjs';
import { synthDocs, tmpStore } from './helpers.mjs';

const prep = async (data, cols, opts = {}) => {
  const { dir, store } = tmpStore();
  const client = createFixtureClient(data);
  const plan = await planRun({ client, collections: cols, store, runId: 'run1', pageSize: opts.pageSize || 10, budget: opts.budget || 100_000 });
  assert.equal(plan.ok, true, plan.reasons.join());
  return { dir, store, client };
};

test('chunk encoding is deterministic and round-trips', () => {
  const docs = synthDocs(3);
  const a = encodeChunk(docs); const b = encodeChunk(docs);
  assert.equal(a.sha256, b.sha256); assert.deepEqual(decodeChunk(a.gz), docs);
});

test('exports gzip NDJSON chunks with manifest counts and sha256 checksums', async () => {
  const data = { alpha: synthDocs(25, 'a'), beta: [], gamma: synthDocs(10, 'g') };
  const { dir, store } = await prep(data, [{ id: 'alpha', mode: 'export' }, { id: 'beta', mode: 'export' }, { id: 'gamma', mode: 'export' }, { id: 'medicines', mode: 'aws' }]);
  const r = await exportRun({ client: createFixtureClient(data), store, runId: 'run1', chunkDocs: 10 });
  assert.equal(r.done, true);
  const m = await getJson(store, 'appwrite-export/run1/manifest.json');
  assert.equal(m.collections.alpha.expected, 25); assert.equal(m.collections.alpha.exported, 25); assert.equal(m.collections.alpha.match, true);
  assert.deepEqual(m.collections.alpha.chunks.map((c) => c.key), [1, 2, 3].map((n) => `appwrite-export/run1/alpha/part-0000${n}.ndjson.gz`));
  assert.equal(m.collections.beta.exported, 0); assert.equal(m.collections.beta.match, true);
  assert.equal(m.collections.medicines.mode, 'aws');
  // reads: 3 counts + alpha 25 (pages 10,10,5) + beta 1 (empty) + gamma 10 + 1 (empty last page)
  assert.equal(m.readsUsed, 3 + 25 + 1 + 11); assert.equal(m.readsUsed, m.plannedReads);
  const all = m.collections.alpha.chunks.flatMap((c) => decodeChunk(fs.readFileSync(path.join(dir, c.key))));
  assert.deepEqual(all, data.alpha);
  // checksums.sha256 is sha256sum-compatible relative to the run prefix
  const sums = fs.readFileSync(path.join(dir, 'appwrite-export/run1/checksums.sha256'), 'utf8').trim().split('\n');
  for (const line of sums) {
    const [h, f] = line.split('  ');
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'appwrite-export/run1', f))).digest('hex'), h, f);
  }
  assert.equal(sums.length, 3 + 1 + 1); // 3 alpha + 1 gamma chunks + manifest.json
  assert.deepEqual(await verifyRun({ store, runId: 'run1' }), []);
});

test('verify detects a tampered chunk', async () => {
  const data = { alpha: synthDocs(5, 'a') };
  const { dir, store } = await prep(data, [{ id: 'alpha', mode: 'export' }]);
  await exportRun({ client: createFixtureClient(data), store, runId: 'run1' });
  const f = path.join(dir, 'appwrite-export/run1/alpha/part-00001.ndjson.gz');
  fs.writeFileSync(f, encodeChunk(synthDocs(4, 'a')).gz);
  const problems = await verifyRun({ store, runId: 'run1' });
  assert.ok(problems.some((p) => /sha256 mismatch/.test(p)), problems.join());
  assert.ok(problems.some((p) => /chunk rows 4 != exported 5/.test(p)), problems.join());
});

test('resumes from the state file after a crash without duplicates or gaps', async () => {
  const data = { alpha: synthDocs(47, 'a'), beta: synthDocs(12, 'b') };
  const { store } = await prep(data, [{ id: 'alpha', mode: 'export' }, { id: 'beta', mode: 'export' }]);
  const base = createFixtureClient(data); let pages = 0;
  const crashing = { count: base.count, page: async (c, o) => { if (++pages === 4) throw new Error('simulated crash'); return base.page(c, o); } };
  await assert.rejects(exportRun({ client: crashing, store, runId: 'run1', chunkDocs: 20 }), /simulated crash/);
  const st = await getJson(store, 'appwrite-export/run1/state.json');
  assert.equal(st.collections.alpha.exported, 20); assert.equal(st.collections.alpha.cursor, 'a-00020'); assert.equal(st.collections.alpha.nextPart, 2);

  const resumed = createFixtureClient(data);
  const r = await exportRun({ client: resumed, store, runId: 'run1', chunkDocs: 20 });
  assert.equal(r.done, true);
  assert.equal(resumed.calls[0].cursor, 'a-00020'); // picks up after the last saved chunk
  const m = r.manifest;
  assert.equal(m.collections.alpha.exported, 47); assert.equal(m.collections.beta.exported, 12);
  const ids = [];
  for (const ch of m.collections.alpha.chunks) ids.push(...decodeChunk(await store.get(ch.key)).map((d) => d.$id));
  assert.deepEqual(ids, data.alpha.map((d) => d.$id));
  assert.deepEqual(await verifyRun({ store, runId: 'run1' }), []);
});

test('stops at the read budget with state saved, then resumes with a larger budget', async () => {
  const data = { alpha: synthDocs(30, 'a') };
  const { store } = await prep(data, [{ id: 'alpha', mode: 'export' }], { budget: 100 });
  const r1 = await exportRun({ client: createFixtureClient(data), store, runId: 'run1', budget: 22 });
  assert.equal(r1.done, false); assert.equal(r1.reason, 'budget');
  // 1 count + pages of 10, 10, then a page clamped to the 1 read left: exactly the budget is spent, never more.
  assert.equal(r1.state.collections.alpha.exported, 21); assert.equal(1 + r1.state.readsUsed, 22);
  const r2 = await exportRun({ client: createFixtureClient(data), store, runId: 'run1' });
  assert.equal(r2.done, true); assert.equal(r2.manifest.collections.alpha.exported, 30);
});

test('deadline (Lambda time limit) flushes, saves and resumes', async () => {
  const data = { alpha: synthDocs(30, 'a') };
  const { store } = await prep(data, [{ id: 'alpha', mode: 'export' }]);
  let t = 0; const now = () => new Date(1_000_000 + (t++) * 1000);
  const r1 = await exportRun({ client: createFixtureClient(data), store, runId: 'run1', chunkDocs: 100, deadline: 1_000_000 + 2500, now });
  assert.equal(r1.done, false); assert.equal(r1.reason, 'deadline');
  assert.ok(r1.state.collections.alpha.exported > 0 && r1.state.collections.alpha.exported < 30);
  const r2 = await exportRun({ client: createFixtureClient(data), store, runId: 'run1', chunkDocs: 100 });
  assert.equal(r2.manifest.collections.alpha.exported, 30); assert.deepEqual(await verifyRun({ store, runId: 'run1' }), []);
});

test('maxDocs caps a collection and the manifest says so', async () => {
  const data = { alpha: synthDocs(30, 'a') };
  const { store } = await prep(data, [{ id: 'alpha', mode: 'export', maxDocs: 15 }]);
  const r = await exportRun({ client: createFixtureClient(data), store, runId: 'run1' });
  assert.equal(r.manifest.collections.alpha.exported, 15); assert.equal(r.manifest.collections.alpha.capped, true);
  assert.equal(r.manifest.collections.alpha.expected, 15); assert.equal(r.manifest.collections.alpha.match, true);
});

test('end to end through the real HTTP client with 429s (mocked fetch)', async () => {
  const docs = synthDocs(23, 'h'); let n = 0; const sleeps = [];
  const fetchImpl = async (u) => {
    n++;
    if (n % 3 === 0) return { ok: false, status: 429, headers: { get: (k) => (k === 'retry-after' ? '1' : null) }, text: async () => 'Rate limit' };
    const qs = new URL(String(u)).searchParams.getAll('queries[]').map((x) => JSON.parse(x));
    const limit = qs.find((x) => x.method === 'limit').values[0];
    const after = qs.find((x) => x.method === 'cursorAfter')?.values[0];
    const start = after ? docs.findIndex((d) => d.$id === after) + 1 : 0;
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ total: docs.length, documents: docs.slice(start, start + limit) }) };
  };
  const client = createAppwriteClient({ endpoint: 'https://appwrite.invalid/v1', projectId: 'p', databaseId: 'db', apiKey: 'k', fetchImpl, retry: { sleep: async (ms) => sleeps.push(ms), random: () => 0 } });
  const { store } = tmpStore();
  const plan = await planRun({ client, collections: [{ id: 'h', mode: 'export' }], store, runId: 'r', pageSize: 5 });
  assert.equal(plan.ok, true);
  const r = await exportRun({ client, store, runId: 'r', chunkDocs: 10 });
  assert.equal(r.manifest.collections.h.exported, 23); assert.equal(r.manifest.collections.h.match, true);
  assert.ok(sleeps.length >= 2 && sleeps.every((ms) => ms >= 1000), `sleeps ${sleeps}`);
  assert.deepEqual(await verifyRun({ store, runId: 'r' }), []);
});

test('a budget smaller than one page still makes progress (pages are clamped)', async () => {
  const data = { alpha: synthDocs(8, 'a') };
  const { store } = await prep(data, [{ id: 'alpha', mode: 'export' }], { budget: 12, pageSize: 500 });
  const r = await exportRun({ client: createFixtureClient(data), store, runId: 'run1' });
  assert.equal(r.done, true); assert.equal(r.manifest.collections.alpha.exported, 8); assert.equal(r.manifest.readsUsed, 9);
});

test('a 429 whose Retry-After passes the Lambda deadline stops cleanly with state saved', async () => {
  const data = { alpha: synthDocs(30, 'a') };
  const { store } = await prep(data, [{ id: 'alpha', mode: 'export' }]);
  const { DeadlineError } = await import('../src/retry.mjs');
  const base = createFixtureClient(data); let n = 0;
  const client = { count: base.count, page: async (c, o) => { if (++n === 3) { assert.ok(o.deadline); throw new DeadlineError('x'); } return base.page(c, o); } };
  const r = await exportRun({ client, store, runId: 'run1', chunkDocs: 100, deadline: Date.now() + 600_000 });
  assert.equal(r.done, false); assert.equal(r.reason, 'deadline'); assert.equal(r.state.collections.alpha.exported, 20);
  const r2 = await exportRun({ client: createFixtureClient(data), store, runId: 'run1' });
  assert.equal(r2.manifest.collections.alpha.exported, 30);
});
