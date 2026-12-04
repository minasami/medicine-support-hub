// Load step against a real Postgres engine (PGlite, in-process) when available: PGLITE_MODULE=/abs/path/to/@electric-sql/pglite/dist/index.js
// Without it, only the pre-DB checks run (no install is needed for the default test run).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { planRun } from '../src/plan.mjs';
import { exportRun, encodeChunk } from '../src/export.mjs';
import { loadRun } from '../src/load.mjs';
import { createFixtureClient } from '../src/fixture-client.mjs';
import { getJson } from '../src/store.mjs';
import { synthDocs, tmpStore } from './helpers.mjs';

async function exported(data, cols) {
  const { dir, store } = tmpStore(); const client = createFixtureClient(data);
  await planRun({ client, collections: cols, store, runId: 'r1', pageSize: 10 });
  await exportRun({ client: createFixtureClient(data), store, runId: 'r1', chunkDocs: 10 });
  return { dir, store };
}

// Records queries; answers count(*) with 0. Enough to prove the loader refuses bad chunks before inserting.
const fakeDb = () => { const q = []; return { q, query: async (sql) => { q.push(sql); return { rows: [{ n: 0 }], rowCount: 0 }; } }; };

test('load refuses a chunk whose sha256 does not match the manifest (no rows inserted)', async () => {
  const { dir, store } = await exported({ alpha: synthDocs(5, 'a') }, [{ id: 'alpha', mode: 'export' }]);
  fs.writeFileSync(path.join(dir, 'appwrite-export/r1/alpha/part-00001.ndjson.gz'), encodeChunk(synthDocs(5, 'x')).gz);
  const db = fakeDb();
  const r = await loadRun({ store, db, runId: 'r1' });
  assert.equal(r.failures, 1); assert.match(r.results.alpha.error, /sha256 mismatch/);
  assert.ok(!db.q.some((s) => /INSERT INTO appwrite_stage/.test(s)));
  assert.equal((await getJson(store, 'appwrite-export/r1/load-result.json')).failures, 1);
});

const PGLITE = process.env.PGLITE_MODULE;
test('stage -> merge -> verify on real Postgres (PGlite)', { skip: !PGLITE && 'set PGLITE_MODULE to run' }, async () => {
  const { PGlite } = await import(PGLITE);
  const pgl = new PGlite();
  // pg-compatible adapter: multi-statement text without params goes through exec (simple protocol), like node-postgres.
  const db = { query: async (sql, params) => {
    if (!params && sql.includes(';')) { await pgl.exec(sql); return { rows: [], rowCount: 0 }; }
    const r = await pgl.query(sql, params); return { rows: r.rows, rowCount: r.affectedRows ?? 0 };
  } };
  await pgl.exec(`CREATE ROLE rds_iam; CREATE SCHEMA catalog; CREATE TABLE catalog.medicines (id text PRIMARY KEY, seq bigint NOT NULL, created_at timestamptz, updated_at timestamptz, perms jsonb NOT NULL DEFAULT '[]', doc jsonb NOT NULL, s_name_en text);`);
  const meds = synthDocs(7, 'm');
  for (const d of meds) await pgl.query(`INSERT INTO catalog.medicines (id, seq, created_at, updated_at, perms, doc) VALUES ($1,$2,$3,$4,$5,$6)`, [d.$id, Number(d.$sequence), d.$createdAt, d.$updatedAt, JSON.stringify(d.$permissions), JSON.stringify(d)]);

  const data = { alpha: synthDocs(25, 'a'), empty: [] };
  const { store } = await exported(data, [{ id: 'alpha', mode: 'export' }, { id: 'empty', mode: 'export' }, { id: 'medicines', mode: 'aws' }, { id: 'skipme', mode: 'skip' }]);
  const r = await loadRun({ store, db, runId: 'r1' });
  assert.equal(r.failures, 0, JSON.stringify(r.results));
  assert.equal(r.results.alpha.staged, 25); assert.equal(r.results.alpha.rawCount, 25); assert.equal(r.results.alpha.countMatch, true);
  assert.equal(r.results.empty.staged, 0); assert.equal(r.results.medicines.staged, 7); assert.equal(r.results.skipme.skipped, true);
  const row = (await pgl.query(`SELECT id, seq, perms, doc->>'value' AS v FROM appwrite_raw.alpha WHERE id = 'a-00003'`)).rows[0];
  assert.deepEqual(row, { id: 'a-00003', seq: 3, perms: ['read("user:test")'], v: '2' });
  assert.equal((await pgl.query(`SELECT count(*)::int AS n FROM appwrite_raw._import_runs WHERE run_id='r1' AND verified`)).rows[0].n, 3);
  assert.equal((await pgl.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='appwrite_stage'`)).rows[0].n, 0);

  // Idempotent re-run; an older doc never overwrites a newer row.
  await pgl.query(`UPDATE appwrite_raw.alpha SET updated_at = '2030-01-01', doc = jsonb_set(doc, '{value}', '999') WHERE id = 'a-00001'`);
  const r2 = await loadRun({ store, db, runId: 'r1' });
  assert.equal(r2.failures, 0); assert.equal(r2.results.alpha.rawCount, 25);
  assert.equal((await pgl.query(`SELECT doc->>'value' AS v FROM appwrite_raw.alpha WHERE id = 'a-00001'`)).rows[0].v, '999');

  // mirror=true removes rows that are no longer in Appwrite.
  await pgl.query(`INSERT INTO appwrite_raw.alpha (id, doc) VALUES ('gone', '{}')`);
  const r3 = await loadRun({ store, db, runId: 'r1', only: ['alpha'], mirror: true });
  assert.equal(r3.results.alpha.deleted, 1); assert.equal(r3.results.alpha.rawCount, 25);

  // Plan said 26 but 25 were exported (data changed in between): a failure unless acceptCountDrift is set.
  const m = await getJson(store, 'appwrite-export/r1/manifest.json'); m.collections.alpha.expected = 26;
  await store.put('appwrite-export/r1/manifest.json', Buffer.from(JSON.stringify(m)));
  await pgl.query(`DELETE FROM appwrite_raw.alpha WHERE id = 'a-00002'`);
  const r4 = await loadRun({ store, db, runId: 'r1', only: ['alpha'], mirror: true });
  assert.equal(r4.failures, 1); assert.match(r4.results.alpha.error, /expected 26 but exported 25/);
  assert.equal((await pgl.query(`SELECT count(*)::int AS n FROM appwrite_raw.alpha`)).rows[0].n, 24); // nothing merged
  const r5 = await loadRun({ store, db, runId: 'r1', only: ['alpha'], acceptCountDrift: true });
  assert.equal(r5.failures, 0); assert.equal(r5.results.alpha.countMatch, false);
  await pgl.close();
});

test('load rejects chunk keys outside the run prefix', async () => {
  const { store } = await exported({ alpha: synthDocs(5, 'a') }, [{ id: 'alpha', mode: 'export' }]);
  const m = await getJson(store, 'appwrite-export/r1/manifest.json');
  const evil = structuredClone(m); evil.collections.alpha.chunks[0].key = 'appwrite-export/other/alpha/part-00001.ndjson.gz';
  await store.put('appwrite-export/r1/manifest.json', Buffer.from(JSON.stringify(evil)));
  const r = await loadRun({ store, db: fakeDb(), runId: 'r1' });
  assert.match(r.results.alpha.error, /outside the run prefix/);
});
