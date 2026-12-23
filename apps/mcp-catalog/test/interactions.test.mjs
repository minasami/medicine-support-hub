// The public interaction check, tested against (a) the published file the site ships and (b) a synthetic
// fixture with one approved record, so the "found" path is proven without publishing a clinical claim.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(HERE, "../../../apps/web/public/data/interactions/interactions.v1.json");
const published = JSON.parse(readFileSync(FILE, "utf8"));

// A record that does not exist in medicine. Synthetic names, synthetic label id, synthetic date: this
// proves the plumbing and nothing about any real medicine.
const FIXTURE = {
  schema_version: 1,
  generated_at: "2026-12-20T00:00:00.000Z",
  sources: published.sources,
  coverage: { medicine_ingredient: [] },
  records: [
    {
      id: "drug_drug:medicine_ingredient:testsyrup_a|medicine_ingredient:testsyrup_b",
      kind: "drug_drug",
      a: { type: "medicine_ingredient", key: "testsyrup_a" },
      b: { type: "medicine_ingredient", key: "testsyrup_b" },
      severity: "contraindicated",
      severity_basis: "synthetic fixture",
      mechanism: null,
      clinical_effect: "Synthetic warning used only to test the endpoint.",
      management: null,
      source_excerpt: "Synthetic excerpt used only to test the endpoint.",
      citations: [
        {
          source: "dailymed",
          url: "https://example.invalid/label",
          title: "SYNTHETIC — test label",
          section: "drug_interactions",
          set_id: "00000000-0000-0000-0000-000000000000",
          effective: "20260101",
          license: "test fixture",
        },
      ],
      last_reviewed: "2026-12-20",
      review_status: "approved",
      reviewed_by: "synthetic fixture",
      match_type: "name",
    },
  ],
};

let server;
let base;
let ix;

before(async () => {
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.url.includes("fixture") ? FIXTURE : published));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.MSH_INTERACTIONS_DATA_URL = `${base}/interactions.v1.json`;
  ix = await import("../lib/interactions.mjs");
  ix.resetInteractionsCacheForTesting();
});

after(() => server?.close());

/** A fresh module instance pointed at another file (the data URL is read once per instance). */
async function withData(file) {
  process.env.MSH_INTERACTIONS_DATA_URL = `${base}/${file}`;
  const mod = await import(`../lib/interactions.mjs?file=${file}`);
  mod.resetInteractionsCacheForTesting();
  return mod;
}

test("ingredient keys match the site's normalisation, salts included", () => {
  assert.equal(ix.ingredientKey("Rifampin"), "rifampicin");
  assert.equal(ix.ingredientKey("Acetaminophen 500 mg"), "paracetamol");
  assert.equal(ix.ingredientKey("Frusemide"), "furosemide");
  assert.equal(ix.ingredientKey("Potassium chloride"), "potassium");
  assert.equal(ix.ingredientKey("SERTRALINE HYDROCHLORIDE"), "sertraline");
  assert.equal(ix.ingredientKey("BISOPROLOL FUMARATE"), "bisoprolol");
  assert.deepEqual(ix.ingredientKeys("Paracetamol(acetaminophen)+Caffeine"), ["paracetamol", "caffeine"]);
});

test("the shipped file's counts and provenance match its own records", () => {
  // The file now publishes records. The counts it states must be generated from the records, so a
  // summary can never claim more (or a different kind) than the records actually carry.
  const records = published.records;
  assert.ok(records.length > 0);
  const kinds = { label_sentence: 0, written_from_row: 0 };
  for (const r of records) {
    assert.ok(["label_sentence", "written_from_row"].includes(r.source_kind), `${r.id} needs a source_kind`);
    kinds[r.source_kind] += 1;
    assert.equal(r.review_status, "approved");
    assert.ok(r.source_excerpt && r.source_excerpt.length > 10, `${r.id} must quote the label text`);
    assert.doesNotMatch(String(r.reviewed_by || ""), /mena/i, "no record may claim Mena reviewed it");
  }
  assert.equal(published.provenance.published_pairs, records.length);
  assert.deepEqual(published.provenance.by_source_kind, kinds);
  assert.match(published.review_note, new RegExp(`${records.length} pairs are published`));
  assert.match(published.review_note, new RegExp(`${kinds.written_from_row} are a summary`));
  assert.doesNotMatch(published.review_note, /Mena Saad reviewed/i);
  assert.ok(published.candidates.length > 0);
  const REVIEW_STATES = new Set([
    "awaiting_pharmacist_review",
    "grounded_pending_approval",
    "borderline_source",
    "no_source_statement",
  ]);
  for (const c of published.candidates) assert.ok(REVIEW_STATES.has(c.review), `unexpected review state: ${c.review}`);
  assert.doesNotMatch(JSON.stringify(published.candidates).toLowerCase(), /warning|clinical_effect|contraindicated during/);
});

test("a candidate pair is 'under review', not a warning and not an all-clear", async () => {
  const candidate = published.candidates[0];
  const out = await ix.checkInteractions([candidate.a, candidate.b]);
  assert.equal(out.pairs.length, 1);
  const pair = out.pairs[0];
  assert.equal(pair.status, "under_review");
  assert.equal(pair.severity, undefined);
  assert.equal(pair.warning, undefined);
  assert.match(pair.note, /not an all-clear/i);
  assert.equal(out.summary.under_review, 1);
  assert.equal(out.coverage.published_pairs, published.records.length);
  assert.deepEqual(out.coverage.by_source_kind, published.provenance.by_source_kind);
});

test("a pair outside the candidate set is 'not covered'", async () => {
  const out = await ix.checkInteractions(["warfarin", "paracetamol"]);
  assert.equal(out.pairs[0].status, "not_covered");
  assert.equal(out.pairs[0].severity, undefined);
  assert.match(out.pairs[0].note, /not evidence that the combination is safe/i);
});

test("the 'found' path works end to end on the synthetic fixture", async () => {
  const mod = await withData("fixture.json");
  const out = await mod.checkInteractions(["testsyrup_a", "testsyrup_b"]);
  const hit = out.pairs.find((p) => p.status === "interaction_found");
  assert.ok(hit, "expected the synthetic interaction");
  assert.equal(hit.severity, "contraindicated");
  assert.equal(hit.warning, "Synthetic warning used only to test the endpoint.");
  assert.equal(hit.source.label_effective, "2026-01-01");
  assert.equal(out.summary.interactions_found, 1);
  const other = await mod.checkInteractions(["testsyrup_a", "warfarin"]);
  assert.equal(other.pairs[0].status, "not_covered");
});

test("the same ingredient twice is reported as a duplicate, never as an interaction", async () => {
  const mod = await withData("fixture.json");
  const out = await mod.checkInteractions(["testsyrup_a", "Test Syrup A 5 mg"]);
  assert.ok(out.pairs.every((p) => p.status !== "interaction_found"));
});

test("an unknown name is unresolved, and nothing is claimed about it", async () => {
  const out = await ix.checkInteractions(["zzzznotadrug", "sertraline"]);
  assert.equal(out.summary.unresolved_inputs, 1);
  assert.equal(out.pairs.length, 0);
});

test("request parsing: GET repeats, GET commas, POST arrays, language", () => {
  assert.deepEqual(ix.parseCheckRequest({ method: "GET", query: { medicines: ["a", "b"] } }).inputs, ["a", "b"]);
  assert.deepEqual(ix.parseCheckRequest({ method: "GET", query: { medicines: ["a,b"] } }).inputs, ["a", "b"]);
  assert.deepEqual(ix.parseCheckRequest({ method: "POST", body: { medicines: ["a", "b"] } }).inputs, ["a", "b"]);
  assert.equal(ix.parseCheckRequest({ method: "POST", body: { medicines: ["a", "b"], language: "ar" } }).language, "ar");
  assert.equal(ix.parseCheckRequest({ method: "POST", body: "not json" }).error.status, 400);
});

test("fails closed when the published file cannot be read", async () => {
  process.env.MSH_INTERACTIONS_DATA_URL = "http://127.0.0.1:1/nothing.json";
  const mod = await import(`../lib/interactions.mjs?failclosed=${Date.now()}`);
  mod.resetInteractionsCacheForTesting();
  await assert.rejects(() => mod.checkInteractions(["linezolid", "sertraline"]));
});
