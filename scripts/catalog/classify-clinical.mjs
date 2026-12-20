#!/usr/bin/env node
/**
 * Classify every catalogue row for clinical admission, and report the counts.
 *
 *   node --experimental-strip-types scripts/catalog/classify-clinical.mjs [options]
 *
 * Options
 *   --from-api              read the live catalogue from the public catalog API (default)
 *   --ndjson PATH           read rows from a local newline-delimited JSON export instead
 *   --out PATH              write the per-row artefact (default artifacts/catalog/clinical-classification.json)
 *   --emit-sql PATH         also write an UPDATE file that applies the flag to the database
 *   --summary PATH          write the counts-only summary (default artifacts/catalog/clinical-classification-summary.json)
 *   --backlog PATH          write the review queue as CSV (default artifacts/catalog/clinical-backlog.csv)
 *   --sample N              write a hand-reading sample of N rows per group to artifacts/catalog/
 *   --limit N               stop after N rows (for a quick run)
 *
 * Read-only against the catalogue. Nothing here writes to the database; --emit-sql writes a file
 * that a person reviews and runs.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLINICAL_CLASSIFIER_VERSION, classifyClinical } from "../../apps/web/src/lib/clinical-classification.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  const v = argv[i + 1];
  return i > -1 && v && !v.startsWith("--") ? v : fallback;
};
const flag = (name) => argv.includes(name);

const API = "https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1/databases/medicine_support_hub/collections/medicines/documents";
const OUT = resolve(ROOT, arg("--out", "artifacts/catalog/clinical-classification.json"));
const LIMIT = Number(arg("--limit", "0")) || 0;

function queryUrl(limit, offset) {
  const q = (method, values) => `queries[]=${encodeURIComponent(JSON.stringify({ method, values }))}`;
  return `${API}?${q("limit", [limit])}&${q("offset", [offset])}`;
}

async function readApi() {
  const rows = new Map();
  const page = 1000;
  for (let offset = 0; ; offset += page) {
    let payload = null;
    for (let attempt = 0; attempt < 3 && !payload; attempt += 1) {
      try {
        const res = await fetch(queryUrl(page, offset), { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`catalog API ${res.status}`);
        payload = await res.json();
      } catch (err) {
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
    const docs = payload.documents || [];
    if (!docs.length) break;
    for (const doc of docs) rows.set(doc.canonical_id, doc);
    if (LIMIT && rows.size >= LIMIT) break;
  }
  return [...rows.values()];
}

function readNdjson(path) {
  const rows = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const doc = JSON.parse(line);
    rows.set(doc.canonical_id, doc);
  }
  return [...rows.values()];
}

const rows = flag("--from-api") || !arg("--ndjson") ? await readApi() : readNdjson(resolve(ROOT, arg("--ndjson")));
if (LIMIT) rows.length = Math.min(rows.length, LIMIT);

const byClass = { medicine: 0, not_medicine: 0, unclassified: 0 };
const byRule = {};
const eligibleByRule = {};
const out = [];
let eligible = 0;

for (const row of rows) {
  const c = classifyClinical(row);
  byClass[c.clinical_class] += 1;
  byRule[c.rule] = (byRule[c.rule] || 0) + 1;
  if (c.clinical_eligible) {
    eligible += 1;
    eligibleByRule[c.rule] = (eligibleByRule[c.rule] || 0) + 1;
  }
  out.push({
    document_id: row.$id || null,
    canonical_id: row.canonical_id,
    name_en: row.name_en || null,
    name_ar: row.name_ar || null,
    scientific_name: row.scientific_name || null,
    category: row.category || null,
    drug_class: row.drug_class || null,
    route: row.route || null,
    product_type_db: row.product_type || null,
    clinical_class: c.clinical_class,
    clinical_eligible: c.clinical_eligible,
    rule: c.rule,
    ingredient_keys: c.ingredient_keys,
    ingredient_count: c.ingredient_count,
  });
}

const total = rows.length;
const pct = (n) => `${((n / total) * 100).toFixed(1)}%`;
const artefact = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  source: arg("--ndjson") ? `ndjson:${arg("--ndjson")}` : "catalog-api",
  classifier: "apps/web/src/lib/clinical-classification.ts",
  classifier_version: CLINICAL_CLASSIFIER_VERSION,
  total,
  by_class: byClass,
  eligible,
  not_eligible: total - eligible,
  by_rule: Object.fromEntries(Object.entries(byRule).sort((a, b) => b[1] - a[1])),
  eligible_by_rule: eligibleByRule,
  rows: out,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(artefact));

// The summary is what belongs in the repository: the per-row artefact is 33 MB and is reproducible
// with one command, while the counts and the review queue are what a person reads.
const summaryPath = resolve(ROOT, arg("--summary", "artifacts/catalog/clinical-classification-summary.json"));
const { rows: _rows, ...counts } = artefact;
mkdirSync(dirname(summaryPath), { recursive: true });
writeFileSync(summaryPath, JSON.stringify(counts, null, 1));

const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// The actionable queue: a medicine whose ingredient could not be resolved, so it is barred from every
// clinical path until a person fixes the row. Rows that were never classified are counted in the
// summary and listed by catalog.clinical_backlog, but most of them are consumer goods that need
// vocabulary, not individual review, so they are not put in front of a reviewer one row at a time.
const queue = out.filter((r) => r.clinical_class === "medicine" && !r.clinical_eligible);
const backlogPath = resolve(ROOT, arg("--backlog", "artifacts/catalog/clinical-backlog.csv"));
const header = "canonical_id,name_en,scientific_name,category,clinical_class,rule,ingredient_count,backlog_reason\n";
writeFileSync(
  backlogPath,
  header +
    queue
      .map((r) =>
        [
          r.canonical_id,
          r.name_en,
          r.scientific_name,
          r.category,
          r.clinical_class,
          r.rule,
          r.ingredient_count,
          "medicine_needs_ingredient",
        ].map(csvCell).join(","),
      )
      .join("\n") +
    "\n",
);
console.log(JSON.stringify({ summary: summaryPath, backlog: backlogPath, backlog_rows: queue.length }));

if (flag("--emit-sql")) {
  const sqlPath = resolve(ROOT, arg("--emit-sql", "artifacts/catalog/clinical-classification.sql"));
  const values = out
    .map((r) => `('${r.document_id}', '${r.clinical_class}', ${r.clinical_eligible}, '${r.rule}', ${r.ingredient_count})`)
    .join(",\n");
  writeFileSync(
    sqlPath,
    [
      "-- Generated by scripts/catalog/classify-clinical.mjs. Review before running.",
      "-- Applies the clinical flag computed from the classifier to every row in the batch.",
      "BEGIN;",
      "CREATE TEMP TABLE clinical_batch (id text primary key, clinical_class text, clinical_eligible boolean, clinical_rule text, ingredient_count int) ON COMMIT DROP;",
      `INSERT INTO clinical_batch VALUES\n${values};`,
      "UPDATE catalog.medicines m SET",
      "  clinical_class = b.clinical_class,",
      "  clinical_eligible = b.clinical_eligible,",
      "  clinical_rule = b.clinical_rule,",
      "  clinical_ingredient_count = b.ingredient_count,",
      `  clinical_classifier_version = '${CLINICAL_CLASSIFIER_VERSION}',`,
      "  clinical_classified_at = now()",
      "FROM clinical_batch b WHERE m.id = b.id;",
      "COMMIT;",
      "",
    ].join("\n"),
  );
  console.log(JSON.stringify({ sql: sqlPath, rows: out.length }));
}

if (arg("--sample")) {
  const per = Number(arg("--sample"));
  const groups = { real_ingredient: [], placeholder: [], neither: [] };
  const shuffled = out.slice().sort(() => Math.random() - 0.5);
  for (const r of shuffled) {
    const group = r.ingredient_count > 0 ? "real_ingredient" : r.scientific_name ? "placeholder" : "neither";
    if (groups[group].length < per) groups[group].push(r);
  }
  const samplePath = resolve(ROOT, "artifacts/catalog/clinical-sample.json");
  writeFileSync(samplePath, JSON.stringify({ generated_at: new Date().toISOString(), groups }, null, 1));
  console.log(JSON.stringify({ sample: samplePath, sizes: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])) }));
}

console.log(
  JSON.stringify(
    {
      total,
      medicine: byClass.medicine,
      not_medicine: byClass.not_medicine,
      unclassified: byClass.unclassified,
      eligible,
      share_eligible: pct(eligible),
      medicine_but_ineligible: byClass.medicine - eligible,
      by_rule: artefact.by_rule,
      out: OUT,
    },
    null,
    1,
  ),
);
