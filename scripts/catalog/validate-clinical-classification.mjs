#!/usr/bin/env node
/**
 * Check the clinical flag against a person reading the rows.
 *
 *   node --experimental-strip-types scripts/catalog/validate-clinical-classification.mjs \
 *        [--per-group 80] [--seed 20261220] [--sample PATH]
 *
 * Draws a stratified random sample (real ingredient / placeholder ingredient / neither) from the
 * classification artefact, writes it with an empty `hand` field, and — once every row has a `hand`
 * label of "medicine" or "not_medicine" (or "unsure", which is reported and left out of the scores)
 * — reports precision, recall and which rule produced each mistake.
 *
 * The sample is seeded so the same rows come back on every run; the labels live in the artefact, so
 * the check is repeatable rather than a claim.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyClinical } from "../../apps/web/src/lib/clinical-classification.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  const v = argv[i + 1];
  return i > -1 && v && !v.startsWith("--") ? v : fallback;
};

const CLASSIFIED = resolve(ROOT, "artifacts/catalog/clinical-classification.json");
const SAMPLE = resolve(ROOT, arg("--sample", "artifacts/catalog/clinical-validation-sample.json"));
const PER_GROUP = Number(arg("--per-group", "80"));
const SEED = Number(arg("--seed", "20261220"));

const artefact = JSON.parse(readFileSync(CLASSIFIED, "utf8"));
const rows = artefact.rows;
const byId = new Map(rows.map((r) => [String(r.canonical_id), r]));

const groupOf = (r) => (r.ingredient_count > 0 ? "real_ingredient" : r.scientific_name ? "placeholder" : "neither");

// Deterministic sampling: a small LCG, so a run can be repeated and audited.
let state = SEED >>> 0;
const rand = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296);

if (!existsSync(SAMPLE)) {
  const buckets = { real_ingredient: [], placeholder: [], neither: [] };
  for (const r of rows) buckets[groupOf(r)].push(r);
  const groups = {};
  for (const [name, bucket] of Object.entries(buckets)) {
    const pool = bucket.slice();
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    groups[name] = pool.slice(0, PER_GROUP).map((r) => ({
      canonical_id: r.canonical_id,
      group: name,
      name_en: r.name_en,
      name_ar: r.name_ar,
      scientific_name: r.scientific_name,
      category: r.category,
      predicted_class: r.clinical_class,
      predicted_eligible: r.clinical_eligible,
      predicted_rule: r.rule,
      hand: "",
    }));
  }
  writeFileSync(SAMPLE, JSON.stringify({ seed: SEED, per_group: PER_GROUP, generated_at: new Date().toISOString(), groups }, null, 1));
  console.log(JSON.stringify({ wrote: SAMPLE, sizes: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])) }));
  process.exit(0);
}

const sample = JSON.parse(readFileSync(SAMPLE, "utf8"));
const all = Object.values(sample.groups).flat();

// Re-score every sampled row with the current classifier. The stored prediction is kept only so a
// change can be seen; the scores below always come from a fresh classification of the same row.
for (const r of all) {
  const row = byId.get(String(r.canonical_id));
  if (!row) continue;
  const c = classifyClinical(row);
  r.predicted_class_before = r.predicted_class;
  r.predicted_rule_before = r.predicted_rule;
  r.predicted_class = c.clinical_class;
  r.predicted_eligible = c.clinical_eligible;
  r.predicted_rule = c.rule;
}
const unlabelled = all.filter((r) => !r.hand);
if (unlabelled.length) {
  console.log(JSON.stringify({ sample: SAMPLE, unlabelled: unlabelled.length, of: all.length }, null, 1));
  process.exit(0);
}

// The flag's positive prediction is "medicine"; unclassified is a refusal, which is a negative for
// admission. Unsure rows are excluded from the scores and reported separately.
const scored = all.filter((r) => r.hand === "medicine" || r.hand === "not_medicine");
const tp = scored.filter((r) => r.predicted_class === "medicine" && r.hand === "medicine").length;
const fp = scored.filter((r) => r.predicted_class === "medicine" && r.hand === "not_medicine").length;
const fn = scored.filter((r) => r.predicted_class !== "medicine" && r.hand === "medicine").length;
const tn = scored.filter((r) => r.predicted_class !== "medicine" && r.hand === "not_medicine").length;

const errorsByRule = {};
const addError = (rule, kind, row) => {
  const key = `${rule} ${kind}`;
  errorsByRule[key] ??= { count: 0, examples: [] };
  errorsByRule[key].count += 1;
  if (errorsByRule[key].examples.length < 3) errorsByRule[key].examples.push(`${row.canonical_id}: ${row.name_en || row.name_ar}`);
};

for (const r of scored) {
  const predicted = r.predicted_class === "medicine";
  const hand = r.hand === "medicine";
  if (predicted && !hand) addError(r.predicted_rule, "false_positive", r);
  if (!predicted && hand) addError(r.predicted_rule, "false_negative", r);
}

const eligibleCheck = scored.filter((r) => r.hand === "not_medicine" && r.predicted_eligible).length;
const medicineMissedByGate = scored.filter((r) => r.hand === "medicine" && !r.predicted_eligible).length;

const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : "n/a");
const report = {
  sample: { rows: all.length, scored: scored.length, unsure: all.length - scored.length, seed: sample.seed },
  confusion: { tp, fp, fn, tn },
  precision: pct(tp, tp + fp),
  recall: pct(tp, tp + fn),
  accuracy: pct(tp + tn, scored.length),
  gate: {
    note: "clinical_eligible is the gate; a medicine that is not eligible is barred, which is safe but is lost coverage",
    not_medicine_that_would_be_eligible: eligibleCheck,
    medicine_barred_by_the_gate: medicineMissedByGate,
  },
  by_group: Object.fromEntries(
    Object.entries(sample.groups).map(([name, list]) => {
      const s = list.filter((r) => r.hand !== "unsure");
      return [
        name,
        {
          rows: list.length,
          hand_medicine: s.filter((r) => r.hand === "medicine").length,
          predicted_medicine: s.filter((r) => r.predicted_class === "medicine").length,
          correct: s.filter((r) => (r.hand === "medicine") === (r.predicted_class === "medicine")).length,
        },
      ];
    }),
  ),
  errors_by_rule: errorsByRule,
};
console.log(JSON.stringify(report, null, 1));
