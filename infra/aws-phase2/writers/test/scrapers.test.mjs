// eda-tariff-sync + drugeye-refresh (non-VPC) -> REST adapter -> catalog gateway (in-VPC) -> Postgres.
// Local only: throwaway Postgres 17, fixture HTML/JSON served from 127.0.0.1, lambda:Invoke replaced by an
// in-process call to the built gateway handler. Reference side: the unmodified Appwrite handler against a fake
// Appwrite REST server (in-memory, rejects unknown attributes with 400 like Appwrite). No live scraping, no Rx.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(here, "../dist"), REPO = resolve(here, "../../../..");
const BIN = process.env.PG_BIN || join(here, "node_modules/@embedded-postgres/linux-x64/native/bin");
const PORT = 56500 + Math.floor(Math.random() * 1000);
const dir = mkdtempSync(join(tmpdir(), "msh-scrapers-pg-")), pgdata = join(dir, "data");
const ATTRS = new Set(JSON.parse(readFileSync(resolve(here, "../catalog-gateway/medicines-attributes.json"))).attributes);
const fx = (f) => readFileSync(join(here, "fixtures", f), "utf8");
// Small slice of the public catalog; blank 2 prices so drugeye's cron has candidates. No Rx data.
const MEDS = JSON.parse(gunzipSync(readFileSync(join(here, "medicines-fixture.json.gz")))).slice(0, 60).map((m) =>
  ["med_1002", "med_1005"].includes(m.$id) ? { ...m, current_price_egp: null } : m);
let admin, site, siteUrl, calls = [];

before(async () => {
  writeFileSync(join(dir, "pw"), "test");
  execFileSync(join(BIN, "initdb"), ["-D", pgdata, "-U", "postgres", "--pwfile", join(dir, "pw"), "-A", "scram-sha-256"], { stdio: "ignore" });
  execFileSync(join(BIN, "pg_ctl"), ["-D", pgdata, "-o", `-p ${PORT} -k ${dir}`, "-l", join(dir, "log"), "-w", "start"], { stdio: "ignore" });
  admin = new pg.Client({ connectionString: `postgres://postgres:test@localhost:${PORT}/postgres` }); await admin.connect();
  await admin.query(`CREATE ROLE catalog_writer LOGIN PASSWORD 'w'`);
  process.env.PG_URL = `postgres://catalog_writer:w@localhost:${PORT}/postgres`;
  site = http.createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url.startsWith("/drugeye")) { res.setHeader("set-cookie", "ASP.NET_SessionId=fixture; path=/"); return res.end(req.method === "GET" ? fx("drugeye-form.html") : fx("drugeye-results.html")); }
    if (req.url === "/tariff.json") { res.setHeader("content-type", "application/json"); return res.end(fx("tariff.json")); }
    res.statusCode = 404; res.end();
  }).listen(0);
  siteUrl = `http://127.0.0.1:${site.address().port}`;
  process.env.DRUGEYE_SEARCH_URL = `${siteUrl}/drugeye`; process.env.DRUGEYE_CRON_THROTTLE_MS = "0"; process.env.TARIFF_THROTTLE_MS = "0";
});
after(async () => {
  await (await import(pathToFileURL(join(DIST, "catalog-gateway/node_modules/node-appwrite/db.mjs")).href)).closePool();
  await admin?.end(); site?.close();
  execFileSync(join(BIN, "pg_ctl"), ["-D", pgdata, "-m", "fast", "-w", "stop"], { stdio: "ignore" });
});

async function resetCatalog() {
  await admin.query(`DROP SCHEMA IF EXISTS catalog CASCADE; CREATE SCHEMA catalog;`);
  for (const t of ["medicines", "catalog_quality_flags", "pair_interest"]) await admin.query(`CREATE TABLE catalog."${t}" (id text PRIMARY KEY, seq bigint NOT NULL, created_at timestamptz, updated_at timestamptz, perms jsonb NOT NULL DEFAULT '[]', doc jsonb NOT NULL)`);
  await admin.query(readFileSync(resolve(here, "../migrations/011-catalog-writer.sql"), "utf8"));
  await admin.query(`INSERT INTO catalog.medicines SELECT x->>'$id',(x->>'$sequence')::bigint,(x->>'$createdAt')::timestamptz,(x->>'$updatedAt')::timestamptz,x->'$permissions',x FROM jsonb_array_elements($1::jsonb) x`, [JSON.stringify(MEDS)]);
}
const gateway = async () => (await import(pathToFileURL(join(DIST, "catalog-gateway/index.mjs")).href)).handler;
const apiPost = (path, body) => ({ version: "2.0", rawPath: path, rawQueryString: "", headers: { "content-type": "application/json" }, requestContext: { http: { method: "POST", path }, domainName: "x" }, body: JSON.stringify(body), isBase64Encoded: false });

// --- fake Appwrite REST server (reference) ---
function fakeAppwrite() {
  const docs = new Map(MEDS.map((m) => [m.$id, structuredClone(m)]));
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); const m = /\/collections\/medicines\/documents(?:\/([^/]+))?$/.exec(u.pathname);
    let body = ""; for await (const c of req) body += c;
    const send = (s, o) => { res.statusCode = s; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    if (!m) return send(404, {});
    const id = m[1] && decodeURIComponent(m[1]);
    if (req.method === "GET" && !id) {
      let rows = [...docs.values()], limit = 25;
      for (const q of u.searchParams.getAll("queries[]")) {
        const o = JSON.parse(q);
        if (o.method === "limit") limit = o.values[0];
        if (o.method === "equal") rows = rows.filter((r) => o.values.includes(r[o.attribute]));
        if (o.method === "orderDesc") { const a = o.attribute || o.values[0]; rows.sort((x, y) => (x[a] < y[a] ? 1 : x[a] > y[a] ? -1 : x.$sequence - y.$sequence)); }
      }
      return send(200, { total: rows.length, documents: rows.slice(0, limit) });
    }
    if (!docs.has(id)) return send(404, { message: "not found" });
    if (req.method === "GET") return send(200, docs.get(id));
    const data = JSON.parse(body).data; const bad = Object.keys(data).find((k) => !ATTRS.has(k));
    if (bad) return send(400, { message: `Unknown attribute: "${bad}"` });
    Object.assign(docs.get(id), data, { $updatedAt: new Date().toISOString() }); return send(200, docs.get(id));
  }).listen(0);
  return { docs, srv, url: () => `http://127.0.0.1:${srv.address().port}/v1` };
}
async function runRef(fn, body) {
  const fa = fakeAppwrite(); await new Promise((r) => fa.srv.once("listening", r));
  const d = mkdtempSync(join(tmpdir(), `ref-${fn}-`)); cpSync(join(REPO, "functions", fn, "src/main.js"), join(d, "main.mjs"));
  const saved = { ...process.env }; process.env.APPWRITE_ENDPOINT = fa.url(); process.env.APPWRITE_API_KEY = "ref";
  const main = (await import(pathToFileURL(join(d, "main.mjs")).href)).default;
  let out; const res = { json: (o, s = 200) => (out = { s, o }) };
  await main({ req: { method: "POST", headers: {}, body: JSON.stringify(body) }, res, log: () => {}, error: () => {} });
  process.env = saved; fa.srv.close();
  return { out, docs: fa.docs };
}
async function runAws(dist, body) {
  globalThis.__mshGatewayInvoke = async (op) => JSON.parse(JSON.stringify(await (await gateway())(JSON.parse(JSON.stringify(op))))); // serialise like lambda:Invoke
  const h = (await import(pathToFileURL(join(DIST, dist, "index.mjs")).href)).handler;
  const r = await h(apiPost(`/writers/${dist}`, body));
  const rows = new Map((await admin.query(`SELECT doc FROM catalog.medicines`)).rows.map((x) => [x.doc.$id, x.doc]));
  return { r, rows };
}
const norm = (o) => JSON.stringify(o, (k, v) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? "<ts>" : v));
const clean = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith("$")).sort());

test("flag off: scrapers and gateway refuse before any fetch or DB write", async () => {
  await resetCatalog(); delete process.env.WRITES_ENABLED; calls = [];
  for (const fn of ["eda-tariff-sync", "drugeye-refresh"]) {
    const r = await (await import(pathToFileURL(join(DIST, fn, "index.mjs")).href)).handler(apiPost("/", { mode: "cron", url: `${siteUrl}/tariff.json` }));
    assert.equal(r.statusCode, 503);
  }
  assert.equal((await (await gateway())({ op: "update", collection: "medicines", id: "med_1002", data: { current_price_egp: 1 } })).status, 503);
  assert.deepEqual(calls, []);
  assert.equal((await admin.query(`SELECT count(*)::int n FROM catalog.medicines WHERE updated_at > now() - interval '1 minute'`)).rows[0].n, 0);
});

test("gateway is narrow: no create/delete, medicines only, unknown attributes 400, Rx refused, limit capped", async () => {
  await resetCatalog(); process.env.WRITES_ENABLED = "true"; const g = await gateway();
  assert.equal((await g({ op: "create", collection: "medicines", data: {} })).status, 405);
  assert.equal((await g({ op: "delete", collection: "medicines", id: "med_1001" })).status, 405);
  for (const c of ["prescriptions", "annotations", "catalog_quality_flags", "pair_interest"]) assert.equal((await g({ op: "list", collection: c, queries: [] })).status, 404);
  assert.equal((await g({ op: "update", collection: "medicines", id: "med_1001", data: { is_admin: true } })).status, 400);
  assert.equal((await g({ op: "get", collection: "medicines", id: "nope" })).status, 404);
  const l = await g({ op: "list", collection: "medicines", queries: [JSON.stringify({ method: "limit", values: [100000] })] });
  assert.equal(l.status, 200); assert.ok(l.body.documents.length <= 200);
});

for (const [fn, body, label] of [
  ["eda-tariff-sync", { mode: "cron", url: null, limit: 10 }, "cron with fixture tariff JSON"],
  ["eda-tariff-sync", { name_en: "Concor 5mg", document_id: "med_1002", price_egp: 70, tariff_list_version: "manual" }, "single document"],
  ["drugeye-refresh", { mode: "cron", limit: 60 }, "cron with fixture DrugEye HTML"],
  ["drugeye-refresh", { name_en: "Cataflam 50mg Sugar-Coated Tablets", document_id: "med_1004", force_price: true }, "single + force_price"],
]) {
  test(`${fn} (${label}): same response and same medicines rows as the Appwrite handler`, async () => {
    if (body.url === null) body.url = `${siteUrl}/tariff.json`;
    process.env.WRITES_ENABLED = "true";
    const ref = await runRef(fn, body);
    await resetCatalog();
    const aws = await runAws(fn, body);
    assert.equal(aws.r.statusCode, ref.out.s);
    assert.equal(norm(JSON.parse(aws.r.body)), norm(ref.out.o));
    let changed = 0;
    for (const [id, d] of ref.docs) {
      assert.equal(norm(clean(aws.rows.get(id))), norm(clean(d)), `row ${id}`);
      if (norm(clean(d)) !== norm(clean(MEDS.find((m) => m.$id === id)))) changed++;
    }
    assert.ok(changed > 0, "fixture run should change at least one row");
    console.log(`  ${fn} ${label}: ${changed} row(s) changed identically on both sides`);
  });
}
