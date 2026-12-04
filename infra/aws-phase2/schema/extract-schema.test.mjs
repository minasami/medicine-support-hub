// node --test infra/aws-phase2/schema/extract-schema.test.mjs
// Uses synthetic fixture repos in a temp dir (no network, no Appwrite) plus a smoke test on this repo.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractModel } from "./extract-schema.mjs";
import { renderDdl, renderMarkdown, ident } from "./lib/render.mjs";
import { parseAppwriteJson } from "./lib/declared.mjs";
import { compareWithConsole } from "./lib/merge.mjs";
import { inferExprType } from "./lib/usage.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schema-fixture-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}
const col = (model, id) => model.collections.find((c) => c.id === id);
const attr = (c, name) => c.attributes.find((a) => a.name === name);

const PROVISION = `
const s = (key, size = 255, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const b = (key, def) => ({ key, type: "boolean", required: false, default: def });
const dt = (key, required = false) => ({ key, type: "datetime", required });
export const COLLECTIONS = [
  { id: "widgets", name: "Widgets", documentSecurity: true, permissions: [],
    attrs: [s("owner_id", 36, true), s("label", 80), b("active", true), dt("seen_at"), s("tags", 20, false, { array: true })],
    indexes: [["owner", ["owner_id"], "unique"], ["seen", ["active", "seen_at"], "key", ["ASC", "DESC"]]] },
];
await ensureCollection("gadgets", "Gadgets", [
  { key: "user_id", type: "string", size: 64, required: true },
  { key: "score", type: "double" },
  { key: "n", type: "integer", default: 0 },
], [{ key: "idx_user", type: "key", attributes: ["user_id"], orders: ["ASC"] }]);
await databases.createStringAttribute(DB, "legacy_things", "title", 255, true);
await databases.createBooleanAttribute(DB, "legacy_things", "flag", false);
`;

const USAGE = `
import { COLS } from "./cols.js";
const DB = "medicine_support_hub";
const THINGS = process.env.THINGS_COLLECTION_ID || "things";
export async function save(db, q, caller) {
  const base = { owner_id: caller.id, status: "new" };
  const data = { ...base, title: String(q), count: 3, ratio: 0.5, flag: true, at: new Date().toISOString(), blob: JSON.stringify({ a: 1 }), mystery: foo(), labels: ["a", "b"] };
  await db.createDocument(DB, THINGS, ID.unique(), data, []);
  await db.updateDocument(DB, COLS.others, "x", { status: "done", done_at: new Date().toISOString() });
  return db.listDocuments(DB, THINGS, [Query.equal("owner_id", caller.id), Query.orderDesc("at"), Query.limit(5), Query.equal("flag", true)]);
}
export async function dyn(db, collection) { return db.getDocument(DB, collection, "id"); }
`;

test("declared: helper-based object style, positional ensureCollection, and create*Attribute calls", () => {
  const dir = fixture({ "scripts/provision-x.mjs": PROVISION });
  const m = extractModel(dir);
  const w = col(m, "widgets");
  assert.equal(w.status, "declared");
  assert.deepEqual(w.attributes.map((a) => a.name), ["owner_id", "label", "active", "seen_at", "tags"]);
  assert.equal(attr(w, "owner_id").required, true);
  assert.equal(attr(w, "owner_id").size, 36);
  assert.equal(attr(w, "label").required, false);
  assert.equal(attr(w, "active").type, "boolean");
  assert.equal(attr(w, "seen_at").type, "datetime");
  assert.equal(attr(w, "tags").array, true);
  assert.equal(w.name, "Widgets");
  assert.equal(w.row_security, true);
  assert.deepEqual(w.permissions.permissions, []);
  assert.deepEqual(w.indexes.map((i) => [i.key, i.type]), [["owner", "unique"], ["seen", "key"]]);
  assert.match(attr(w, "owner_id").sources[0], /^scripts\/provision-x\.mjs:\d+ \[provision-script\]$/);
  const g = col(m, "gadgets");
  assert.equal(attr(g, "score").type, "double");
  assert.equal(attr(g, "n").type, "integer");
  assert.equal(attr(g, "user_id").required, true);
  assert.equal(attr(g, "score").required, "unknown"); // no `!!required` coercion in this fixture, so never guessed
  assert.equal(g.indexes[0].key, "idx_user");
  const l = col(m, "legacy_things");
  assert.equal(attr(l, "title").required, true);
  assert.equal(attr(l, "title").size, 255);
  assert.equal(attr(l, "flag").type, "boolean");
});

test("usage: resolves env/object/imported ids, infers types, never invents required-ness, reports dynamic refs", () => {
  const dir = fixture({
    "src/cols.js": 'export const COLS = Object.freeze({ others: process.env.OTHERS_COL || "others" });\n',
    "src/save.js": USAGE,
  });
  const m = extractModel(dir);
  const t = col(m, "things");
  assert.equal(t.status, "usage-only");
  assert.deepEqual(t.usage.env_vars, ["THINGS_COLLECTION_ID"]);
  assert.equal(attr(t, "title").type, "string");
  assert.equal(attr(t, "count").type, "number");
  assert.equal(attr(t, "ratio").type, "number");
  assert.equal(attr(t, "flag").type, "boolean");
  assert.equal(attr(t, "at").type, "datetime");
  assert.equal(attr(t, "blob").type, "string");
  assert.equal(attr(t, "blob").json_text, true);
  assert.equal(attr(t, "labels").type, "string");
  assert.equal(attr(t, "labels").array, true);
  assert.equal(attr(t, "mystery").type, "unknown");
  assert.equal(attr(t, "owner_id").type, "unknown"); // `caller.id` is not a typed literal
  assert.deepEqual(attr(t, "owner_id").usage.queried_with, ["equal"]);
  assert.equal(attr(t, "status").type, "string"); // via ...base spread
  for (const a of t.attributes) assert.equal(a.required, "unknown");
  assert.equal(attr(t, "title").confidence, "inferred-medium");
  assert.equal(t.usage.api_calls.create, 1);
  assert.equal(t.usage.api_calls.list, 1);
  assert.ok(!t.attributes.some((a) => a.name.startsWith("$") || a.name === "limit"));
  const o = col(m, "others");
  assert.equal(attr(o, "status").type, "string");
  assert.equal(attr(o, "done_at").type, "datetime");
  assert.equal(m.unresolved_refs.length, 1);
  assert.equal(m.unresolved_refs[0].api, "getDocument");
});

test("update/get/delete-one take a document id, not queries (no attribute attributed from the id variable's history)", () => {
  const dir = fixture({ "src/u.js": 'export async function f(db, rxId) { const prescriptionId = Query.equal("not_a_field_of_target", rxId); await db.updateDocument(DB, "targets", prescriptionId, { status: "x" }); }\n' });
  const t = col(extractModel(dir), "targets");
  assert.deepEqual(t.attributes.map((a) => a.name), ["status"]);
});

test("declared evidence wins over usage; disagreements are flagged, not overwritten", () => {
  const dir = fixture({
    "scripts/p.mjs": 'await ensureCollection("things", "T", [{ key: "n", type: "integer", required: true }]);\n',
    "src/w.js": 'const db = x; db.createDocument(DB, "things", ID.unique(), { n: "five", extra: 1 });\n',
  });
  const m = extractModel(dir);
  const t = col(m, "things");
  assert.equal(attr(t, "n").type, "integer");
  assert.equal(attr(t, "n").confidence, "declared");
  assert.equal(attr(t, "n").conflicts[0].field, "type");
  assert.equal(attr(t, "extra").confidence, "inferred-medium");
});

test("docs tables enrich collections the code references, but never create collections", () => {
  const dir = fixture({
    "src/a.js": 'db.listDocuments(DB, "docced", [Query.equal("status", "x")]);\n',
    "docs/docced-schema.md": "# Doc\n\n### `docced`\n\n| Column | Type | Size | Required | Default |\n|---|---|---|---|---|\n| status | string | 32 | yes | open |\n| qty | integer | — | no | 0 |\n\n### `orphan_table`\n\n| Column | Type |\n|---|---|\n| a | string |\n",
  });
  const m = extractModel(dir);
  const c = col(m, "docced");
  assert.equal(c.status, "documented");
  assert.equal(attr(c, "status").confidence, "documented");
  assert.equal(attr(c, "status").required, true);
  assert.equal(attr(c, "status").size, 32);
  assert.equal(attr(c, "qty").type, "integer");
  assert.equal(col(m, "orphan_table"), undefined);
  assert.deepEqual(m.documented_only, ["orphan_table"]);
});

test("appwrite.json collections (CLI v1 shape) are the strongest declared source; tables shape also parses", () => {
  const aj = { projectId: "p", functions: [{ $id: "f" }], collections: [{ $id: "k", name: "K", documentSecurity: true, attributes: [{ key: "a", type: "string", size: 10, required: true, array: false }], indexes: [{ key: "i", type: "key", attributes: ["a"], orders: ["ASC"] }] }] };
  const dir = fixture({ "appwrite.json": JSON.stringify(aj), "scripts/p.mjs": 'await ensureCollection("k", "K", [{ key: "a", type: "string", size: 99 }]);\n' });
  const m = extractModel(dir);
  assert.equal(attr(col(m, "k"), "a").size, 10);
  assert.equal(attr(col(m, "k"), "a").sources[0], "appwrite.json [appwrite.json]");
  assert.deepEqual(m.scan.appwrite_json, { present: true, collections: 1, functions: 1 });
  const t = parseAppwriteJson({ tables: [{ $id: "t1", columns: [{ key: "c", type: "integer", required: false }], indexes: [] }] });
  assert.equal(t.collections.get("t1").attrs.get("c").type, "integer");
});

test("--compare style diff against a console export", () => {
  const dir = fixture({ "scripts/p.mjs": 'await ensureCollection("k", "K", [{ key: "a", type: "string", size: 10, required: true }, { key: "gone", type: "integer" }]);\n' });
  const m = extractModel(dir);
  const consoleExport = parseAppwriteJson({ collections: [
    { $id: "k", attributes: [{ key: "a", type: "integer", required: false, size: 0 }, { key: "extra", type: "string", size: 5, required: false }], indexes: [] },
    { $id: "only_console", attributes: [], indexes: [] },
  ] });
  const r = compareWithConsole(m.collections, consoleExport);
  assert.deepEqual(r.only_in_console, ["only_console"]);
  assert.equal(r.collections[0].missing_in_repo[0].name, "extra");
  assert.equal(r.collections[0].extra_in_repo[0].name, "gone");
  assert.equal(r.collections[0].type_mismatch[0].name, "a");
  assert.equal(r.collections[0].required_mismatch[0].name, "a");
});

test("inferExprType basics", () => {
  assert.equal(inferExprType('"x"').type, "string");
  assert.equal(inferExprType("42").type, "number");
  assert.equal(inferExprType("true").type, "boolean");
  assert.equal(inferExprType("new Date().toISOString()").type, "datetime");
  assert.equal(inferExprType("cond ? 1 : 2").type, "number");
  assert.equal(inferExprType("something.value"), null);
  assert.equal(inferExprType("null").type, null);
});

test("DDL draft: marked draft, jsonb for unknown, quoting, indexes, strict mode, system-column collisions", () => {
  const model = {
    collections: [
      { id: "things", name: "Things", status: "declared", in_phase1_rds: false, attributes: [
        { name: "user_id", type: "string", size: 36, required: true, confidence: "declared", sources: [] },
        { name: "score", type: "double", required: false, confidence: "declared", sources: [] },
        { name: "n", type: "integer", required: "unknown", confidence: "declared", sources: [] },
        { name: "seen", type: "datetime", required: false, confidence: "declared", sources: [] },
        { name: "guess", type: "datetime", required: "unknown", confidence: "inferred-medium", sources: [] },
        { name: "mystery", type: "unknown", required: "unknown", confidence: "unknown", sources: [] },
        { name: "amount", type: "number", required: "unknown", confidence: "inferred-medium", sources: [] },
        { name: "tags", type: "string", array: true, required: false, confidence: "declared", sources: [] },
        { name: "mode", type: "enum", elements: ["a", "b"], required: true, confidence: "declared", sources: [] },
        { name: "_id", type: "string", required: false, confidence: "declared", sources: [] },
        { name: "order", type: "string", required: false, confidence: "declared", sources: [] },
        { name: "CamelCase", type: "string", required: false, confidence: "declared", sources: [] },
      ], indexes: [
        { key: "u", type: "unique", attributes: ["user_id"] },
        { key: "c", type: "key", attributes: ["$createdAt", "score"], orders: ["DESC", "ASC"] },
        { key: "bad", type: "key", attributes: ["nope"] },
        { key: "ft", type: "fulltext", attributes: ["user_id"] },
      ] },
      { id: "empty-one", name: null, status: "id-only", in_phase1_rds: "catalog.empty-one (jsonb)", attributes: [], indexes: [] },
    ],
  };
  const sql = renderDdl(model, { schema: "my_schema" });
  assert.match(sql, /^-- =+\n-- DRAFT Postgres DDL/);
  assert.match(sql, /NOT confirmed against the Appwrite console/);
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS my_schema;/);
  assert.match(sql, /CREATE TABLE my_schema\.things \(/);
  assert.match(sql, /\n {2}user_id text,/); // nullable by default
  assert.match(sql, /\n {2}score double precision,/);
  assert.match(sql, /\n {2}n bigint,/);
  assert.match(sql, /\n {2}seen timestamptz,/);
  assert.match(sql, /\n {2}guess text,.*inferred datetime/); // inferred datetime stays text until confirmed
  assert.match(sql, /\n {2}mystery jsonb,.*TYPE UNKNOWN/);
  assert.match(sql, /\n {2}amount numeric,/);
  assert.match(sql, /\n {2}tags text\[\],/);
  assert.match(sql, /\n {2}mode text,.*enum \["a","b"\]/);
  assert.match(sql, /\n {2}"order" text,/); // reserved word quoted
  assert.match(sql, /\n {2}"CamelCase" text,/);
  assert.match(sql, /things\._id: collides with a system column/);
  assert.match(sql, /CREATE UNIQUE INDEX things_u ON my_schema\.things \(user_id\);/);
  assert.match(sql, /CREATE INDEX things_c ON my_schema\.things \(_created_at DESC, score\);/);
  assert.match(sql, /-- skipped index bad/);
  assert.match(sql, /-- CREATE INDEX things_ft .*gin/);
  assert.match(sql, /CREATE TABLE my_schema\."empty-one" \(/);
  assert.match(sql, /already loaded by phase 1/);
  const strict = renderDdl(model, { schema: "s", strictNotNull: true });
  assert.match(strict, /\n {2}user_id text NOT NULL,/);
  assert.match(strict, /\n {2}score double precision,/);
  assert.equal(ident("a_b"), "a_b");
  assert.equal(ident("Select"), '"Select"');
  assert.equal(ident("user"), '"user"');
});

test("DDL for the generated model loads into Postgres when PGlite is available (otherwise skipped)", async (t) => {
  let PGlite;
  try { ({ PGlite } = await import("@electric-sql/pglite")); } catch { t.skip("@electric-sql/pglite not installed"); return; }
  const m = extractModel(REPO_ROOT);
  const db = new PGlite();
  await db.exec(renderDdl(m));
  const r = await db.query("select count(*)::int n from information_schema.tables where table_schema='msh_draft'");
  assert.equal(r.rows[0].n, m.collections.length);
});

test("smoke on this repo: known provision-script collections are found with declared attributes", () => {
  const m = extractModel(REPO_ROOT);
  assert.ok(m.collections.length >= 60, `expected >= 60 collections, got ${m.collections.length}`);
  const b2b = col(m, "b2b_order_requests");
  assert.equal(b2b.status, "declared");
  assert.equal(attr(b2b, "company_slug").type, "string");
  assert.equal(attr(b2b, "company_slug").size, 120);
  assert.equal(attr(b2b, "company_slug").required, true);
  assert.equal(attr(b2b, "quantity").type, "integer");
  for (const id of ["pl_jobs", "prescriptions", "orders", "order_quotes", "medicines", "mkt_listings", "user_trust", "drug_contributions", "mood_reports", "company_team_members"]) {
    assert.ok(col(m, id), `missing ${id}`);
  }
  assert.ok(attr(col(m, "company_team_members"), "user_email").required === true);
  assert.ok(m.scan.call_sites_resolved > 300);
  // every unknown stays unknown: no inferred attribute may claim a required value
  for (const c of m.collections) for (const a of c.attributes) if (a.confidence.startsWith("inferred")) assert.equal(a.required, "unknown");
  // deterministic output
  const again = extractModel(REPO_ROOT);
  assert.equal(JSON.stringify(again), JSON.stringify(m));
  assert.ok(renderMarkdown(m).includes("DRAFT") || renderMarkdown(m).includes("draft"));
});

test("the extractor is read-only: no network, no Appwrite SDK, only `git ls-files` as a subprocess, no dynamic imports", () => {
  const files = ["extract-schema.mjs", ...fs.readdirSync(path.join(HERE, "lib")).map((f) => `lib/${f}`)];
  for (const f of files) {
    const src = fs.readFileSync(path.join(HERE, f), "utf8").replace(/\/\/.*$/gm, "");
    assert.ok(!/\bfetch\s*\(/.test(src), `${f}: no fetch`);
    assert.ok(!/from\s+["'](?:node-appwrite|appwrite|node:https?|node:net|node:dgram)["']/.test(src), `${f}: no network/SDK imports`);
    assert.ok(!/\bimport\s*\(/.test(src), `${f}: no dynamic import`);
    for (const m of src.matchAll(/execFileSync\(\s*"([^"]+)"\s*,\s*\[([^\]]*)\]/g)) {
      assert.equal(m[1], "git", `${f}: only git may be spawned`);
      assert.match(m[2], /"ls-files"/, `${f}: git is used read-only (ls-files)`);
    }
    assert.ok(!/(?<![.\w])(?:spawn|exec|execSync)\s*\(/.test(src), `${f}: no other subprocess APIs`);
    assert.ok(!/writeFileSync|rmSync|unlinkSync/.test(src) || f === "extract-schema.mjs", `${f}: only the CLI writes files`);
  }
});
