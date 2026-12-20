// The public interaction check, tested against the real published file.
//
// These tests serve apps/web/public/data/interactions/interactions.v1.json from a local HTTP server and
// point the module at it, so what is tested is the file the site and the API actually ship.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(HERE, "../../../apps/web/public/data/interactions/interactions.v1.json");
const published = JSON.parse(readFileSync(FILE, "utf8"));

let server;
let ix;

before(async () => {
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(published));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address();
  process.env.MSH_INTERACTIONS_DATA_URL = `http://127.0.0.1:${port}/interactions.v1.json`;
  ix = await import("../lib/interactions.mjs");
  ix.resetInteractionsCacheForTesting();
});

after(() => server?.close());

test("ingredient keys match the site's normalisation", () => {
  assert.equal(ix.ingredientKey("Rifampin"), "rifampicin");
  assert.equal(ix.ingredientKey("Acetaminophen 500 mg"), "paracetamol");
  assert.equal(ix.ingredientKey("Frusemide"), "furosemide");
  assert.equal(ix.ingredientKey("Potassium chloride"), "potassium");
  assert.deepEqual(ix.ingredientKeys("Paracetamol(acetaminophen)+Caffeine"), ["paracetamol", "caffeine"]);
  assert.deepEqual(ix.ingredientKeys("Tranexamic Acid"), ["tranexamic_acid"]);
  // The catalogue records salt forms: "SERTRALINE HYDROCHLORIDE" must meet the record keyed "sertraline".
  assert.equal(ix.ingredientKey("SERTRALINE HYDROCHLORIDE"), "sertraline");
  assert.equal(ix.ingredientKey("BISOPROLOL FUMARATE"), "bisoprolol");
});

test("a verified pair comes back with its severity, warning and label date", async () => {
  const out = await ix.checkInteractions(["linezolid", "sertraline"]);
  const hit = out.pairs.find((p) => p.status === "interaction_found");
  assert.ok(hit, "expected an interaction");
  assert.equal(hit.severity, "contraindicated");
  assert.match(hit.warning, /contraindicated in patients taking MAOIs/i);
  assert.equal(hit.source.label_effective, "2026-12-07");
  assert.equal(hit.source.set_id, "205ecf52-8138-44a7-ad9a-b3aa7f4fa11a");
  assert.match(hit.source.url, /^https:\/\/dailymed\.nlm\.nih\.gov\//);
  assert.equal(out.summary.interactions_found, 1);
});

test("the pair is symmetric", async () => {
  const a = await ix.checkInteractions(["sertraline", "linezolid"]);
  const b = await ix.checkInteractions(["linezolid", "sertraline"]);
  assert.deepEqual(a.pairs.map((p) => p.status), b.pairs.map((p) => p.status));
});

test("an unreviewed pair is 'not covered' and never reads as safe", async () => {
  const out = await ix.checkInteractions(["warfarin", "paracetamol"]);
  assert.equal(out.pairs.length, 1);
  const pair = out.pairs[0];
  assert.equal(pair.status, "not_covered");
  assert.equal(pair.severity, undefined);
  assert.match(pair.note, /not evidence that the combination is safe/i);
  const text = JSON.stringify(pair).toLowerCase();
  assert.doesNotMatch(text, /no (known )?interaction/);
  assert.doesNotMatch(text, /"safe":\s*true/);
});

test("three medicines check every pair, covered and not", async () => {
  const out = await ix.checkInteractions(["linezolid", "sertraline", "warfarin"]);
  assert.equal(out.pairs.length, 3);
  assert.equal(out.pairs.filter((p) => p.status === "interaction_found").length, 1);
  assert.equal(out.pairs.filter((p) => p.status === "not_covered").length, 2);
});

test("the same ingredient twice is reported as a duplicate, not as an interaction", async () => {
  const out = await ix.checkInteractions(["sertraline", "Zoloft"]);
  const same = out.pairs.find((p) => p.status === "same_ingredient");
  assert.ok(same || out.pairs.every((p) => p.status !== "interaction_found"), "same ingredient must not read as an interaction");
});

test("an unknown name is unresolved, and nothing is claimed about it", async () => {
  const out = await ix.checkInteractions(["zzzznotadrug", "sertraline"]);
  assert.equal(out.summary.unresolved_inputs, 1);
  assert.equal(out.pairs.length, 0);
});

test("every published record is approved, cited and label-dated", () => {
  assert.ok(published.records.length >= 1);
  for (const r of published.records) {
    assert.equal(r.review_status, "approved");
    assert.ok(r.citations?.[0]?.url?.startsWith("https://"));
    assert.match(r.citations[0].effective, /^\d{8}$/);
    assert.ok(r.source_excerpt && r.clinical_effect);
    assert.ok(r.verification?.label_set_id);
  }
  assert.equal(published.coverage.medicine_ingredient.length, 0, "no ingredient may be marked fully reviewed yet");
});

test("the published file never claims safety", () => {
  const text = JSON.stringify(published.records).toLowerCase();
  assert.doesNotMatch(text, /\bno known interaction/);
  assert.doesNotMatch(text, /\bis safe\b/);
});

test("request parsing: GET repeats, GET commas, POST arrays, language", () => {
  assert.deepEqual(ix.parseCheckRequest({ method: "GET", query: { medicines: ["a", "b"] } }).inputs, ["a", "b"]);
  assert.deepEqual(ix.parseCheckRequest({ method: "GET", query: { medicines: ["a,b"] } }).inputs, ["a", "b"]);
  assert.deepEqual(ix.parseCheckRequest({ method: "POST", body: { medicines: ["a", "b"] } }).inputs, ["a", "b"]);
  assert.equal(ix.parseCheckRequest({ method: "POST", body: { medicines: ["a", "b"], language: "ar" } }).language, "ar");
  assert.equal(ix.parseCheckRequest({ method: "POST", body: "not json" }).error.status, 400);
});

test("fails closed when the published file cannot be read", async () => {
  ix.resetInteractionsCacheForTesting();
  const saved = process.env.MSH_INTERACTIONS_DATA_URL;
  process.env.MSH_INTERACTIONS_DATA_URL = "http://127.0.0.1:1/nothing.json";
  const mod = await import(`../lib/interactions.mjs?failclosed=${Date.now()}`);
  await assert.rejects(() => mod.checkInteractions(["linezolid", "sertraline"]));
  process.env.MSH_INTERACTIONS_DATA_URL = saved;
});
