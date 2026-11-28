#!/usr/bin/env node
/**
 * Export the dry-run candidates as two CSVs for the pharmacist's review sheet (import into Google Sheets,
 * one tab each). Contains public FDA label text only. No Appwrite access.
 *
 *   node --experimental-strip-types scripts/interactions/build-review-sheet.mjs \
 *     [--dryrun artifacts/interactions/interactions-dryrun.json] [--out-dir artifacts/interactions/review-sheet]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CANDIDATE_HEADERS, INGREDIENT_HEADERS, candidateRows, ingredientRows, toCsv } from "../../apps/web/src/lib/interactions/review-sheet.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, d) => { const i = process.argv.indexOf(n); const v = process.argv[i + 1]; return i > -1 && v && !v.startsWith("--") ? v : d; };
const report = JSON.parse(readFileSync(resolve(ROOT, arg("--dryrun", "artifacts/interactions/interactions-dryrun.json")), "utf8"));
const outDir = resolve(ROOT, arg("--out-dir", "artifacts/interactions/review-sheet"));
mkdirSync(outDir, { recursive: true });
const cand = candidateRows(report.dataset);
const ing = ingredientRows(report.ingredient_map.map((i) => ({ key: i.key, rxnorm_name: i.rxnorm_name, rxcui: i.rxcui, products: i.products, label: i.label ? { url: i.label.url, effective_time: i.label.effective_time } : null })), report.dataset);
writeFileSync(join(outDir, "candidates.csv"), toCsv(CANDIDATE_HEADERS, cand));
writeFileSync(join(outDir, "ingredients.csv"), toCsv(INGREDIENT_HEADERS, ing));
console.log(JSON.stringify({ outDir, candidates: cand.length, ingredients: ing.length }, null, 2));
