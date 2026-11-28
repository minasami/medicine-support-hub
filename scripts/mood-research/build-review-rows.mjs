#!/usr/bin/env node
/**
 * Dry-run JSON → reviewer rows (JSON) for the review spreadsheet. No network, no Appwrite, no scores.
 *   node scripts/mood-research/build-review-rows.mjs --in label-psychiatric-dryrun.json --out review-rows.json
 */
import fs from "node:fs";
import { FOOD_COLUMNS, MOOD_COLUMNS, buildReviewRows } from "./review-sheet.mjs";

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const input = arg("in");
const out = arg("out");
if (!input || !out) { console.error("usage: build-review-rows.mjs --in <dry-run.json> --out <rows.json>"); process.exit(1); }
const dry = JSON.parse(fs.readFileSync(input, "utf8"));
if (dry.dry_run !== true) { console.error("input is not a dry-run file (dry_run !== true)"); process.exit(1); }
const { mood, food } = buildReviewRows(dry);
fs.writeFileSync(out, JSON.stringify({ generated_from: { generated_at: dry.generated_at, source: dry.source }, mood_columns: MOOD_COLUMNS, food_columns: FOOD_COLUMNS, mood, food }, null, 2));
console.log(`mood rows: ${mood.length}, food rows: ${food.length} → ${out}`);
