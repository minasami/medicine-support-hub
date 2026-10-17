#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tariff-test-"));
const data = path.join(tmp, "tariff.json");
const report = path.join(tmp, "report.json");
function run(script, args, success = true) {
  const result = spawnSync(process.execPath, [`scripts/${script}.mjs`, ...args], { encoding: "utf8" });
  assert.equal(result.status === 0, success, result.stderr || result.stdout);
}
function enrich(extra = [], success = true) {
  run("enrich-appwrite-from-moh-tariff", ["--data", data, "--export", "scripts/fixtures/moh-eda-medicines.json", "--report", report, ...extra], success);
  return JSON.parse(fs.readFileSync(report));
}
try {
  run("parse-moh-eda-tariff", ["--fixture", "--input", "scripts/fixtures/moh-eda-tariff.csv", "--out", data]);
  const parsed = JSON.parse(fs.readFileSync(data));
  assert.equal(parsed.products[0].official_tariff_egp, 12.5);
  assert.equal(parsed.products[3].official_tariff_egp, null);
  let result = enrich(["--dry-run"]);
  assert.equal(result.stats.planned, 2);
  assert.equal(result.stats.skipped, 1);
  const observed = result.samples.matched.find((row) => row.id === "fixture-observed").patch;
  assert.equal(observed.official_tariff_egp, 30);
  assert.ok(!("current_price_egp" in observed));
  assert.ok(!("price_source" in observed));
  result = enrich(["--dry-run", "--force"]);
  assert.equal(result.stats.planned, 3);
  assert.equal(result.samples.matched.find((row) => row.id === "fixture-existing").patch.official_tariff_egp, 99);
  result = enrich(["--dry-run", "--official-only"]);
  assert.ok(result.samples.matched.every((row) => !("current_price_egp" in row.patch)));
  enrich(["--write"], false);
  enrich(["--write", "--dry-run"], false);
  parsed.source = "drugeye";
  fs.writeFileSync(data, JSON.stringify(parsed));
  enrich(["--dry-run"], false);
  parsed.source = "moh_eda_tariff";
  parsed.products.push({ ...parsed.products[0], official_tariff_egp: 55 });
  fs.writeFileSync(data, JSON.stringify(parsed));
  result = enrich(["--dry-run"]);
  assert.equal(result.stats.planned, 1);
  const bad = path.join(tmp, "bad.csv");
  fs.writeFileSync(bad, 'Trade Name,Price\n"Unclosed,10\n');
  run("parse-moh-eda-tariff", ["--fixture", "--input", bad, "--out", path.join(tmp, "bad.json")], false);
  console.log("Tariff safeguards passed");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// Exercise the scheduled writer without network or real credentials.
process.env.APPWRITE_API_KEY = "fixture-test-key";
const originalFetch = globalThis.fetch;
const { default: handler } = await import("../functions/eda-tariff-sync/src/main.js");
let patches = [];
let existing = 22;
globalThis.fetch = async (url, options = {}) => {
  if (url === "https://fixture.invalid/tariff.json") return Response.json({
    source: "moh_eda_tariff", products: [{ name_en: "Fixture", official_tariff_egp: 50 }],
  });
  if (options.method === "PATCH") {
    patches.push(JSON.parse(options.body).data);
    return new Response("schema failure", { status: 400 });
  }
  return Response.json({ total: 1, documents: [{ $id: "fixture", name_en: "Fixture", official_tariff_egp: existing }] });
};
async function invoke(body) {
  return handler({ req: { body }, res: { json: (data) => data }, log: () => {}, error: () => {} });
}
process.env.TARIFF_JSON_URL = "https://fixture.invalid/tariff.json";
delete process.env.TARIFF_SYNC_WRITE;
try {
  let result = await invoke({ url: "https://attacker.invalid/tariff.json" });
  assert.equal(result.success, false, "Caller-supplied tariff URLs must be refused");
  existing = null;
  result = await invoke({});
  assert.equal(result.dry_run, true, "Scheduled sync must default to dry-run");
  assert.equal(result.planned, 1);
  assert.equal(patches.length, 0, "Dry-run must not PATCH");
  process.env.TARIFF_SYNC_WRITE = "true";
  result = await invoke({ dry_run: true });
  assert.equal(result.dry_run, true);
  assert.equal(patches.length, 0, "Body dry_run must override the write flag");
  existing = 22;
  result = await invoke({});
  assert.equal(result.patched, 0);
  assert.equal(patches.length, 0);
  existing = null;
  result = await invoke({});
  assert.equal(result.errors, 1);
  assert.equal(patches.length, 1, "Schema failure must not retry a display-only patch");
  assert.equal(patches[0].official_tariff_egp, 50);
  result = await invoke({ name_en: "Fixture", price_egp: 99 });
  assert.equal(result.success, false);
  assert.equal(patches.length, 1);
  console.log("Scheduled tariff safeguards passed");
} finally {
  globalThis.fetch = originalFetch;
  delete process.env.TARIFF_SYNC_WRITE;
  delete process.env.TARIFF_JSON_URL;
}

// Additional offline regressions: live identity changes, rotating batches and failed PATCH status.
await import('./test-moh-tariff-regressions.mjs');
