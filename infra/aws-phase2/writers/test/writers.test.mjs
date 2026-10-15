// Phase 2 writer Lambdas: flag gate, Rx refusal, pair-interest atomicity, and Appwrite-vs-AWS parity for
// rankDrugs/detectCatalogQuality. Local throwaway Postgres 17 (embedded-postgres), synthetic + public catalog rows only.
// Run: (cd .. && ./build.sh) && npm i && npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(here, "../dist"), REPO = resolve(here, "../../../..");
const PORT = 55432 + Math.floor(Math.random() * 1000);
const dir = mkdtempSync(join(tmpdir(), "msh-writers-pg-"));
// Binaries from the embedded-postgres package (Postgres 17), driven directly with initdb/pg_ctl.
const BIN = process.env.PG_BIN || join(here, "node_modules/@embedded-postgres/linux-x64/native/bin");
const pgdata = join(dir, "data");
const epg = {
  start() { writeFileSync(join(dir, "pw"), "test"); execFileSync(join(BIN, "initdb"), ["-D", pgdata, "-U", "postgres", "--pwfile", join(dir, "pw"), "-A", "scram-sha-256"], { stdio: "ignore" });
    execFileSync(join(BIN, "pg_ctl"), ["-D", pgdata, "-o", `-p ${PORT} -k ${dir}`, "-l", join(dir, "log"), "-w", "start"], { stdio: "ignore" }); },
  stop() { execFileSync(join(BIN, "pg_ctl"), ["-D", pgdata, "-m", "fast", "-w", "stop"], { stdio: "ignore" }); },
};
let admin;
const MEDS = JSON.parse(gunzipSync(readFileSync(join(here, "medicines-fixture.json.gz"))));
const TABLE = (t) => `CREATE TABLE catalog."${t}" (id text PRIMARY KEY, seq bigint NOT NULL, created_at timestamptz, updated_at timestamptz, perms jsonb NOT NULL DEFAULT '[]', doc jsonb NOT NULL)`;

async function resetCatalog(meds = []) {
  await admin.query(`DROP SCHEMA IF EXISTS catalog CASCADE; CREATE SCHEMA catalog;`);
  for (const t of ["medicines", "catalog_quality_flags", "pair_interest", "prescriptions"]) await admin.query(TABLE(t));
  await admin.query(readFileSync(resolve(here, "../migrations/011-catalog-writer.sql"), "utf8"));
  await admin.query(`ALTER ROLE catalog_writer PASSWORD 'w'`);
  if (meds.length) await admin.query(`INSERT INTO catalog.medicines SELECT x->>'$id',(x->>'$sequence')::bigint,(x->>'$createdAt')::timestamptz,(x->>'$updatedAt')::timestamptz,x->'$permissions',x FROM jsonb_array_elements($1::jsonb) x`, [JSON.stringify(meds)]);
}
const load = async (fn) => (await import(pathToFileURL(join(DIST, fn, "index.mjs")).href)).handler;
const apiPost = (path, body) => ({ version: "2.0", rawPath: path, rawQueryString: "", headers: { "content-type": "application/json" }, requestContext: { http: { method: "POST", path }, domainName: "x" }, body: JSON.stringify(body), isBase64Encoded: false });
const schedule = { source: "aws.events", "detail-type": "Scheduled Event", detail: {} };

before(async () => {
  epg.start();
  admin = new pg.Client({ connectionString: `postgres://postgres:test@localhost:${PORT}/postgres` }); await admin.connect();
  await admin.query(`CREATE ROLE catalog_writer LOGIN PASSWORD 'w'`);
  process.env.PG_URL = `postgres://catalog_writer:w@localhost:${PORT}/postgres`; // tests run as the least-privilege writer role
});
after(async () => {
  for (const p of ["record-pair-interest/lib/db.mjs", "rank-drugs/node_modules/node-appwrite/db.mjs", "detect-catalog-quality/node_modules/node-appwrite/db.mjs"])
    await (await import(pathToFileURL(join(DIST, p)).href)).closePool();
  await admin?.end(); epg.stop(); });

test("flag off (default): every writer returns 503 and writes nothing", async () => {
  await resetCatalog(MEDS.slice(0, 20)); delete process.env.WRITES_ENABLED;
  const before = (await admin.query(`SELECT md5(string_agg(doc::text, '' ORDER BY id)) h FROM catalog.medicines`)).rows[0].h;
  for (const fn of ["record-pair-interest", "rank-drugs", "detect-catalog-quality"]) {
    for (const v of [undefined, "false", "1", "TRUE"]) {
      if (v === undefined) delete process.env.WRITES_ENABLED; else process.env.WRITES_ENABLED = v;
      const r = await (await load(fn))(fn === "record-pair-interest" ? apiPost("/", { pairKey: "a||b", kind: "click" }) : schedule);
      assert.equal(r.statusCode, 503, `${fn} WRITES_ENABLED=${v}`);
    }
  }
  assert.equal((await admin.query(`SELECT count(*)::int n FROM catalog.pair_interest`)).rows[0].n, 0);
  assert.equal((await admin.query(`SELECT count(*)::int n FROM catalog.catalog_quality_flags`)).rows[0].n, 0);
  assert.equal((await admin.query(`SELECT md5(string_agg(doc::text, '' ORDER BY id)) h FROM catalog.medicines`)).rows[0].h, before);
});

test("writer DB role: no Rx table access, no DELETE", async () => {
  await resetCatalog(MEDS.slice(0, 2));
  const w = new pg.Client({ connectionString: process.env.PG_URL }); await w.connect();
  await assert.rejects(w.query(`SELECT 1 FROM catalog.prescriptions`), /permission denied/);
  await assert.rejects(w.query(`DELETE FROM catalog.medicines`), /permission denied/);
  await w.end();
});

test("node-appwrite shim refuses Rx and unlisted collections", async () => {
  const { Databases } = await import(pathToFileURL(join(DIST, "rank-drugs/node_modules/node-appwrite/index.mjs")).href);
  const db = new Databases();
  for (const c of ["prescriptions", "annotations", "orders", "user_trust"]) await assert.rejects(db.listDocuments("x", c, []), (e) => e.code === 403);
  await assert.rejects(db.createDocument("x", "fcm_tokens", "a", {}), (e) => e.code === 404);
});

test("record-pair-interest: validation matches the original and concurrent increments are all kept", async () => {
  await resetCatalog(); process.env.WRITES_ENABLED = "true";
  const h = await load("record-pair-interest");
  for (const body of [null, {}, { pairKey: "a||b", kind: "click", clicks: 100 }, { pairKey: "a||a", kind: "click" }, { pairKey: "a||b", kind: "__proto__" }])
    assert.equal((await h(apiPost("/", body))).statusCode, 400);
  assert.equal((await h({ ...apiPost("/", { pairKey: "a||b", kind: "click" }), requestContext: { http: { method: "GET" } } })).statusCode, 400);
  await Promise.all(Array.from({ length: 30 }, () => h(apiPost("/", { pairKey: "b||a", kind: "click" }))));
  await h(apiPost("/", { pairKey: "a||b", kind: "openBoth" }));
  // legacy row with an Appwrite random id (synced from Appwrite)
  await admin.query(`INSERT INTO catalog.pair_interest VALUES ('legacy', 5, now(), now(), '[]', '{"pair_key":"c||d","impressions":0,"clicks":10,"open_both":0}')`);
  await Promise.all(Array.from({ length: 30 }, () => h(apiPost("/", { pairKey: "d||c", kind: "click" }))));
  const rows = (await admin.query(`SELECT id, doc FROM catalog.pair_interest ORDER BY doc->>'pair_key'`)).rows;
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].doc.pair_key, rows[0].doc.clicks, rows[0].doc.open_both, rows[0].doc.impressions], ["a||b", 30, 1, 0]);
  const { createHash } = await import("node:crypto");
  assert.equal(rows[0].id, createHash("sha256").update("a||b").digest("hex").slice(0, 36)); // same id as Appwrite would create
  assert.deepEqual([rows[1].id, rows[1].doc.clicks], ["legacy", 40]);
});

// Parity: the unmodified Appwrite handler against an in-memory Appwrite stand-in vs the AWS Lambda against Postgres.
async function runRef(fn, body) {
  const d = mkdtempSync(join(tmpdir(), `ref-${fn}-`));
  cpSync(join(REPO, "functions", fn, "src/main.js"), join(d, "main.js"));
  mkdirSync(join(d, "node_modules")); cpSync(join(here, "memory-appwrite"), join(d, "node_modules/node-appwrite"), { recursive: true });
  const ma = await import(pathToFileURL(join(d, "node_modules/node-appwrite/index.mjs")).href);
  ma.store.set("medicines", new Map(MEDS.map((m) => [m.$id, structuredClone(m)])));
  const main = (await import(pathToFileURL(join(d, "main.js")).href)).default;
  let out; const res = { json: (o, s = 200) => (out = { s, o }), send: (b, s = 200) => (out = { s, o: b }) };
  await main({ req: { method: "POST", path: "/", headers: {}, query: {}, body: JSON.stringify(body), bodyText: JSON.stringify(body) }, res, log: () => {}, error: () => {} });
  return { out, store: ma.store };
}
const strip = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith("$") && !/(_at|At)$/.test(k)));
// Wall-clock-dependent values differ between two runs milliseconds apart (created_at, rankDrugs' recency
// "quality" ~1e-9 drift); mask timestamps and compare floats to 6 decimals.
const pick = (o) => JSON.stringify(o, (k, v) => (/(ms|duration|elapsed|took)/i.test(k) ? undefined
  : typeof v === "number" && !Number.isInteger(v) ? Number(v.toFixed(6))
  : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? "<ts>" : v));

for (const [fn, dist, cmpField] of [["rankDrugs", "rank-drugs", "medicines"], ["detectCatalogQuality", "detect-catalog-quality", "catalog_quality_flags"]]) {
  test(`${fn}: AWS port produces the same writes as the Appwrite handler (300 public catalog rows)`, async () => {
    for (const k of ["APPWRITE_ENDPOINT", "APPWRITE_PROJECT_ID", "APPWRITE_API_KEY"]) process.env[k] = "ref";
    const ref = await runRef(fn, { limit: 300 });
    await resetCatalog(MEDS); process.env.WRITES_ENABLED = "true";
    const r = await (await load(dist))(apiPost(`/writers/${dist}`, { limit: 300 }));
    assert.equal(r.statusCode, ref.out.s);
    assert.equal(pick(JSON.parse(r.body)), pick(ref.out.o), "response body (timings dropped)");
    const awsRows = (await admin.query(`SELECT doc FROM catalog."${cmpField}"`)).rows.map((x) => strip(x.doc));
    const refRows = [...(ref.store.get(cmpField)?.values() || [])].map(strip);
    const key = (d) => pick(Object.keys(d).sort().map((k) => [k, d[k]]));
    assert.equal(awsRows.length, refRows.length);
    assert.deepEqual(awsRows.map(key).sort(), refRows.map(key).sort());
    if (fn === "rankDrugs") assert.ok(awsRows.length === 300);
    else console.log(`  detectCatalogQuality: ${awsRows.length} flags created on both sides`);
  });
}
