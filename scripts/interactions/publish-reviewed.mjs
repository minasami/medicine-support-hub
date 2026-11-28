#!/usr/bin/env node
/**
 * Publish ONLY pharmacist-approved interaction records as a static file the web app reads
 * (apps/web/public/data/interactions/interactions.v1.json). No Appwrite reads or writes.
 *
 *   node --experimental-strip-types scripts/interactions/publish-reviewed.mjs \
 *     --dryrun artifacts/interactions/interactions-dryrun.json \
 *     --decisions docs/interactions/review-decisions.json [--write]
 *
 * decisions file: { "<record id>": { "status": "approved" | "rejected", "reviewed_by": "<name>",
 *   "last_reviewed": "YYYY-MM-DD", "severity"?: "...", "management"?: "...", "note"?: "..." } }
 * Without --write it only prints what would be published.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateDataset } from "../../apps/web/src/lib/interactions/core.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : undefined; };
const dryrunPath = resolve(ROOT, arg("--dryrun") || "artifacts/interactions/interactions-dryrun.json");
const decisionsPath = arg("--decisions") ? resolve(ROOT, arg("--decisions")) : null;
const OUT = resolve(ROOT, "apps/web/public/data/interactions/interactions.v1.json");
const SEVERITIES = new Set(["contraindicated", "major", "moderate", "minor"]);

const report = JSON.parse(readFileSync(dryrunPath, "utf8"));
const ds = report.dataset ?? report;
const decisions = decisionsPath ? JSON.parse(readFileSync(decisionsPath, "utf8")) : {};

const approved = [];
const problems = [];
for (const r of ds.records) {
  const d = decisions[r.id];
  if (!d || d.status !== "approved") continue;
  if (!d.reviewed_by || !/^\d{4}-\d{2}-\d{2}$/.test(d.last_reviewed || "")) { problems.push(`${r.id}: approved without reviewed_by/last_reviewed`); continue; }
  if (d.severity && !SEVERITIES.has(d.severity)) { problems.push(`${r.id}: bad severity override`); continue; }
  approved.push({
    ...r,
    severity: d.severity || r.severity,
    severity_basis: d.severity && d.severity !== r.severity ? `${r.severity_basis}; pharmacist override to ${d.severity}` : r.severity_basis,
    management: d.management !== undefined ? d.management : r.management,
    review_status: "approved",
    reviewed_by: d.reviewed_by,
    last_reviewed: d.last_reviewed,
  });
}
const out = { schema_version: 1, generated_at: new Date().toISOString(), sources: ds.sources.filter((s) => s.used), coverage: ds.coverage, records: approved };
problems.push(...validateDataset(out).map((p) => `${p.id}: ${p.problem}`));
console.log(JSON.stringify({ candidates: ds.records.length, approved: approved.length, problems: problems.length }, null, 2));
if (problems.length) { console.error(problems.slice(0, 50).join("\n")); process.exit(1); }
if (process.argv.includes("--write")) {
  if (!approved.length) { console.error("Nothing approved; refusing to publish an empty dataset (the app would claim coverage with no records)."); process.exit(1); }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${OUT}`);
}
