#!/usr/bin/env node
/**
 * Build the static reviewed-data file from the pharmacist's exported Google Sheet (two CSVs).
 * Publishes ONLY rows marked Approve. Dry by default; --write is deliberately a separate, explicit step
 * and nothing in CI/CD calls it. No Appwrite reads or writes.
 *
 *   node --experimental-strip-types scripts/interactions/publish-from-csv.mjs \
 *     --candidates path/to/candidates.csv --ingredients path/to/ingredients.csv \
 *     --reviewed-by "<pharmacist name>" [--review-date YYYY-MM-DD] \
 *     [--dryrun artifacts/interactions/interactions-dryrun.json] [--allow-class-matches] [--write]
 *
 * Any problem (unknown decision, bad override, dose advice, "safe" claim, …) stops the run and writes nothing.
 * See docs/interactions/review-sheet.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCandidateDecisions, parseReviewedIngredients } from "../../apps/web/src/lib/interactions/review-sheet.ts";
import { buildPublished } from "../../apps/web/src/lib/interactions/publish.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, d) => { const i = process.argv.indexOf(n); const v = process.argv[i + 1]; return i > -1 && v && !v.startsWith("--") ? v : d; };
const need = (n) => { const v = arg(n); if (!v) { console.error(`missing ${n}`); process.exit(2); } return v; };
const OUT = resolve(ROOT, "apps/web/public/data/interactions/interactions.v1.json");

const report = JSON.parse(readFileSync(resolve(ROOT, arg("--dryrun", "artifacts/interactions/interactions-dryrun.json")), "utf8"));
const dataset = report.dataset ?? report;
const cand = parseCandidateDecisions(readFileSync(resolve(need("--candidates")), "utf8"), dataset);
const ing = parseReviewedIngredients(readFileSync(resolve(need("--ingredients")), "utf8"), dataset);
const result = buildPublished(dataset, cand.decisions, {
  reviewedBy: need("--reviewed-by"),
  reviewDate: arg("--review-date", new Date().toISOString().slice(0, 10)),
  allowClassMatches: process.argv.includes("--allow-class-matches"),
  reviewedIngredients: ing.reviewed,
});
const problems = [...cand.issues, ...ing.issues, ...result.problems];
console.log(JSON.stringify({ sheet_tally: cand.tally, ...result.stats, problems: problems.length }, null, 2));
if (problems.length) { console.error(problems.slice(0, 80).join("\n")); process.exit(1); }
if (process.argv.includes("--write")) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(result.published));
  console.log(`wrote ${OUT} (${result.published.records.length} approved records). Not committed or deployed.`);
} else {
  console.log("dry run — nothing written (add --write to write the static file).");
}
