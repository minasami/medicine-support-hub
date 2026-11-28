#!/usr/bin/env node
/**
 * Publish ONLY approved interaction records from a JSON decisions file (alternative to the Google Sheet flow in
 * publish-from-csv.mjs; both share apps/web/src/lib/interactions/publish.ts). Dry by default. No Appwrite access.
 *
 *   node --experimental-strip-types scripts/interactions/publish-reviewed.mjs \
 *     --decisions decisions.json --reviewed-by "<name>" [--review-date YYYY-MM-DD] [--dryrun <json>] [--allow-class-matches] [--write]
 *
 * decisions.json: { "<record id>": { "status": "approve"|"reject"|"edit", "severity"?: "...", "clinical_effect"?: "..." },
 *                   "_reviewed_ingredients": ["ingredient_key", ...] }
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPublished, parseSeverity } from "../../apps/web/src/lib/interactions/publish.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, d) => { const i = process.argv.indexOf(n); const v = process.argv[i + 1]; return i > -1 && v && !v.startsWith("--") ? v : d; };
const need = (n) => { const v = arg(n); if (!v) { console.error(`missing ${n}`); process.exit(2); } return v; };
const OUT = resolve(ROOT, "apps/web/public/data/interactions/interactions.v1.json");

const report = JSON.parse(readFileSync(resolve(ROOT, arg("--dryrun", "artifacts/interactions/interactions-dryrun.json")), "utf8"));
const dataset = report.dataset ?? report;
const raw = JSON.parse(readFileSync(resolve(need("--decisions")), "utf8"));
const problems = [];
const decisions = {};
for (const [id, d] of Object.entries(raw)) {
  if (id === "_reviewed_ingredients") continue;
  const status = String(d?.status || "").toLowerCase().replace(/^approved$/, "approve").replace(/^rejected$/, "reject");
  if (!["approve", "reject", "edit"].includes(status)) { problems.push(`${id}: unknown status`); continue; }
  const dec = { status };
  if (d.severity) { const sev = parseSeverity(d.severity); if (sev) dec.severity = sev; else problems.push(`${id}: bad severity`); }
  if (d.clinical_effect) dec.clinical_effect = String(d.clinical_effect);
  decisions[id] = dec;
}
const result = buildPublished(dataset, decisions, {
  reviewedBy: need("--reviewed-by"),
  reviewDate: arg("--review-date", new Date().toISOString().slice(0, 10)),
  allowClassMatches: process.argv.includes("--allow-class-matches"),
  reviewedIngredients: new Set(Array.isArray(raw._reviewed_ingredients) ? raw._reviewed_ingredients : []),
});
problems.push(...result.problems);
console.log(JSON.stringify({ ...result.stats, problems: problems.length }, null, 2));
if (problems.length) { console.error(problems.slice(0, 80).join("\n")); process.exit(1); }
if (process.argv.includes("--write")) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(result.published));
  console.log(`wrote ${OUT}. Not committed or deployed.`);
}
