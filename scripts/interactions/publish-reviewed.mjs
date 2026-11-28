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
 *   "last_reviewed": "YYYY-MM-DD", "severity"?: "...", "management"?: "...", "clinical_effect"?: "...",
 *   "mechanism"?: "...", "note"?: "..." } }
 * Without --write it only prints what would be published.
 *
 * Coverage: an ingredient is published as "covered" only when the pharmacist lists it in
 * "_reviewed_ingredients" (label + excluded mentions checked, including labels that produced no
 * candidates) AND every candidate involving it has a decision (approved or rejected). Otherwise the app would say "No known interaction found" for a
 * pair whose candidate is still unreviewed.
 * Class matches (match_type "class", ATC-based) are skipped unless --allow-class-matches is passed
 * (confirm WHO ATC terms first; see docs/interactions/README.md).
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
const ALLOW_CLASS = process.argv.includes("--allow-class-matches");

const report = JSON.parse(readFileSync(dryrunPath, "utf8"));
const ds = report.dataset ?? report;
const decisions = decisionsPath ? JSON.parse(readFileSync(decisionsPath, "utf8")) : {};

const approved = [];
const problems = [];
for (const r of ds.records) {
  const d = decisions[r.id];
  if (!d || typeof d !== "object" || d.status !== "approved") continue;
  if (r.match_type === "class" && !ALLOW_CLASS) continue;
  if (!d.reviewed_by || !/^\d{4}-\d{2}-\d{2}$/.test(d.last_reviewed || "")) { problems.push(`${r.id}: approved without reviewed_by/last_reviewed`); continue; }
  if (d.severity && !SEVERITIES.has(d.severity)) { problems.push(`${r.id}: bad severity override`); continue; }
  approved.push({
    ...r,
    severity: d.severity || r.severity,
    severity_basis: d.severity && d.severity !== r.severity ? `${r.severity_basis}; pharmacist override to ${d.severity}` : r.severity_basis,
    management: d.management !== undefined ? d.management : r.management,
    clinical_effect: d.clinical_effect !== undefined ? d.clinical_effect : r.clinical_effect,
    mechanism: d.mechanism !== undefined ? d.mechanism : r.mechanism,
    review_status: "approved",
    reviewed_by: d.reviewed_by,
    last_reviewed: d.last_reviewed,
  });
}
// Coverage: only ingredients whose every candidate was decided (and, for class matches, publishable).
const undecided = new Set();
for (const r of ds.records) {
  const d = decisions[r.id];
  const decided = d && (d.status === "rejected" || (d.status === "approved" && (r.match_type !== "class" || ALLOW_CLASS)));
  if (decided) continue;
  for (const side of [r.a, r.b]) if (side.type === "medicine_ingredient") undecided.add(side.key);
}
const reviewedIngredients = new Set(Array.isArray(decisions._reviewed_ingredients) ? decisions._reviewed_ingredients : []);
const coveredMeds = (ds.coverage?.medicine_ingredient || []).filter((k) => reviewedIngredients.has(k) && !undecided.has(k));
const usedSources = ds.sources.filter((s) => s.used && (s.id !== "rxclass_atc" || approved.some((r) => r.match_type === "class")));
const out = { schema_version: 1, generated_at: new Date().toISOString(), sources: usedSources, coverage: { medicine_ingredient: coveredMeds }, records: approved };
problems.push(...validateDataset(out).map((p) => `${p.id}: ${p.problem}`));
console.log(JSON.stringify({ candidates: ds.records.length, approved: approved.length, covered_ingredients: coveredMeds.length, not_covered_yet: (ds.coverage?.medicine_ingredient?.length || 0) - coveredMeds.length, problems: problems.length }, null, 2));
if (problems.length) { console.error(problems.slice(0, 50).join("\n")); process.exit(1); }
if (process.argv.includes("--write")) {
  if (!approved.length) { console.error("Nothing approved; refusing to publish an empty dataset (the app would claim coverage with no records)."); process.exit(1); }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${OUT}`);
}
