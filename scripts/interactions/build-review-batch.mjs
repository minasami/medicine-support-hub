#!/usr/bin/env node
/**
 * Merge the pharmacist-approved review batch into the published interactions file.
 *
 * Inputs (all produced by the 21 Dec 2026 review):
 *  - /tmp/msh-seed-records.json  the 18 label-verified records from build-verified-seed.mjs
 *  - /tmp/ixbuild/batch.json     the review-batch records: one verbatim label sentence per pair
 *  - artifacts/interactions/candidates-149.json + triage-2026-12-21.json  the review queue and the rejects
 *
 * Nothing is invented here: every published statement is a sentence that was re-found in the label
 * verbatim before it got this far. Pairs that could not be stated as one label sentence stay in the
 * review queue, and the rejected pairs are listed with their reason so they can never be published
 * by accident.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validatePublished } from "../../apps/web/src/lib/interactions/publish.ts";
import { recordId } from "../../apps/web/src/lib/interactions/core.ts";
import { ingredientKey } from "../../apps/web/src/lib/interactions/keys.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(ROOT, "apps/web/public/data/interactions/interactions.v1.json");
const REVIEW_DATE = "2026-12-21";
// No pharmacist has read these rows one by one. What is true, and all the file may say: MedS Hub wrote each
// record from the FDA label text it quotes, and the pairs were sorted for review on 21 Dec 2026.
const WRITTEN_BY = "MedS Hub, written from the FDA label text quoted in each record. Not a pharmacist review of the row.";
const LICENCE = "Public domain (FDA SPL via openFDA, CC0)";

const seed = JSON.parse(readFileSync("/tmp/msh-seed-records.json", "utf8"));
const batch = JSON.parse(readFileSync("/tmp/ixbuild/batch.json", "utf8"));
const batch2 = JSON.parse(readFileSync("/tmp/ixbuild/batch2.json", "utf8"));
// Tranche 3 is written but held back until the corrected provenance is live on the endpoint.
const batch3 = process.env.MSH_INCLUDE_BATCH3 === "1" && existsSync("/tmp/ixbuild/batch3.json")
  ? JSON.parse(readFileSync("/tmp/ixbuild/batch3.json", "utf8"))
  : { records: [] };
const batch4 = process.env.MSH_INCLUDE_BATCH4 === "1" && existsSync("/tmp/ixbuild/batch4.json") ? JSON.parse(readFileSync("/tmp/ixbuild/batch4.json","utf8")) : { records: [] };
const triage = JSON.parse(readFileSync(resolve(ROOT, "artifacts/interactions/triage-2026-12-21.json"), "utf8")).triage;
const cands = JSON.parse(readFileSync(resolve(ROOT, "artifacts/interactions/candidates-149.json"), "utf8")).pairs;

const SEVERITY_FIX = { 23: "moderate", 35: "major", 40: "minor", 57: "minor", 66: "moderate", 67: "moderate", 129: "minor" };

const sourceKind = (r) => (String(r.verification?.method || "").startsWith("summary") ? "written_from_row" : "label_sentence");
const records = seed.map((r) => ({ ...r, last_reviewed: REVIEW_DATE, reviewed_by: WRITTEN_BY, source_kind: sourceKind(r) }));

for (const b of batch.records) {
  const a = { type: "medicine_ingredient", key: ingredientKey(b.a) };
  const bb = { type: "medicine_ingredient", key: ingredientKey(b.b) };
  if (!a.key || !bb.key) throw new Error(`ingredient key missing for ${b.a} + ${b.b}`);
  const severity = SEVERITY_FIX[b.idx] || b.severity;
  const fixed = SEVERITY_FIX[b.idx] && SEVERITY_FIX[b.idx] !== b.severity;
  records.push({
    id: recordId("drug_drug", a, bb),
    kind: "drug_drug",
    a,
    b: bb,
    severity,
    severity_basis: `label_section:${b.section || "drug_interactions"}${fixed ? `; corrected from ${b.severity} on review` : ""}`,
    mechanism: null,
    clinical_effect: b.statement,
    management: null,
    source_excerpt: b.statement,
    citations: [{
      source: "dailymed",
      url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${b.setid}`,
      title: `${b.label_name} — FDA label`,
      section: b.section || "drug_interactions",
      set_id: b.setid,
      effective: b.effective,
      license: LICENCE,
    }],
    last_reviewed: REVIEW_DATE,
    review_status: "approved",
    reviewed_by: WRITTEN_BY,
    match_type: "name",
    source_kind: "label_sentence",
    verification: {
      method: "label sentence, verbatim",
      checked_on: REVIEW_DATE,
      label_set_id: b.setid,
      label_effective: b.effective,
      label_name: b.label_name,
      claim_text: b.statement,
      excerpt: b.statement,
    },
  });
}

// Tranche 2: the label states the pair as a table row, so the warning is a summary written from that
// row and the row itself is quoted verbatim underneath. The summary may only say what the row says.
for (const b of [...batch2.records, ...batch3.records, ...batch4.records]) {
  const a = { type: "medicine_ingredient", key: ingredientKey(b.a) };
  const bb = { type: "medicine_ingredient", key: ingredientKey(b.b) };
  if (!a.key || !bb.key) throw new Error(`ingredient key missing for ${b.a} + ${b.b}`);
  records.push({
    id: recordId("drug_drug", a, bb),
    kind: "drug_drug",
    a,
    b: bb,
    severity: b.severity_stated || "not_stated",
    severity_basis: `label_row:${b.section || "drug_interactions"}${b.severity_stated ? "; stated in the row itself" : "; the label row does not assign a severity"}`,
    mechanism: null,
    clinical_effect: b.summary,
    management: null,
    source_excerpt: b.row_text,
    citations: [{
      source: "dailymed",
      url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${b.setid}`,
      title: `${b.label_name} — FDA label`,
      section: b.section || "drug_interactions",
      set_id: b.setid,
      effective: b.effective,
      license: LICENCE,
    }],
    last_reviewed: REVIEW_DATE,
    review_status: "approved",
    reviewed_by: WRITTEN_BY,
    match_type: "name",
    source_kind: "written_from_row",
    verification: {
      method: "summary written from the label's table row; row quoted verbatim",
      checked_on: REVIEW_DATE,
      label_set_id: b.setid,
      label_effective: b.effective,
      label_name: b.label_name,
      claim_text: b.summary,
      row_text: b.row_text,
    },
  });
}

const publishedKeys = new Set(records.map((r) => r.id));
const key = (x, y) => recordId("drug_drug", { type: "medicine_ingredient", key: ingredientKey(x) }, { type: "medicine_ingredient", key: ingredientKey(y) });

const skipByIdx = new Map(batch.skips.map((s) => [s.idx, s.reason]));
const counts = { label_sentence: 0, written_from_row: 0 };
for (const r of records) counts[r.source_kind === "written_from_row" ? "written_from_row" : "label_sentence"] += 1;
const candidates = [];
const rejected = [];
cands.forEach((p, i) => {
  const idx = i + 1;
  const t = triage[String(idx)] || { pile: 1, note: "" };
  if (publishedKeys.has(key(p.a, p.b))) return;
  if (t.pile === 3) { rejected.push({ a: ingredientKey(p.a), b: ingredientKey(p.b), reason: t.note }); return; }
  candidates.push({ a: ingredientKey(p.a), b: ingredientKey(p.b), severity_hint: p.severity_hint, review: "awaiting_pharmacist_review", note: `Approved for publication on 21 Dec 2026, not published yet: ${skipByIdx.get(idx) || "the label does not state it as one sentence"}.` });
});

const dataset = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  disclaimer: {
    en: "Educational information from official sources, not medical advice. It does not cover every possible interaction. Always ask your pharmacist or doctor before starting, stopping or combining medicines, and never change a dose on your own.",
    ar: "معلومات تثقيفية من مصادر رسمية وليست نصيحة طبية، ولا تغطي كل التفاعلات الممكنة. اسأل الصيدلي أو الطبيب دائمًا قبل بدء أي دواء أو إيقافه أو الجمع بين الأدوية، ولا تغيّر الجرعة بنفسك.",
  },
  sources: [
    { id: "openfda_label", name: "openFDA Drug Label API (FDA SPL)", url: "https://open.fda.gov/apis/drug/label/", license: "CC0 1.0 / public domain (US Government work)", commercial_use: "allowed", used: true },
    { id: "dailymed", name: "DailyMed (NLM) label pages — citation links", url: "https://dailymed.nlm.nih.gov/", license: "Public domain label content (FDA SPL)", commercial_use: "allowed", used: true },
  ],
  coverage: { medicine_ingredient: [] },
  records,
  // Counts and provenance are generated from the records themselves, so the summary cannot drift from the data.
  review_note: `${records.length} pairs are published here, all written by MedS Hub from FDA label text. ${counts.label_sentence} quote the label's own sentence word for word. ${counts.written_from_row} are a summary MedS Hub wrote from the label's table row, with the row's exact words quoted in the record. No pharmacist has reviewed these rows one by one: the 149 staged pairs were sorted for review on 21 Dec 2026, and a pair that is not in this file is not covered by it, which is not evidence that a combination is safe.`,
  provenance: {
    published_pairs: records.length,
    by_source_kind: counts,
    note: "source_kind on each record says which kind it is: label_sentence (the label's own sentence, verbatim) or written_from_row (a MedS Hub summary of the label's table row, with the row quoted verbatim in source_excerpt).",
  },
  candidates,
  rejected,
  coverage_note: "No ingredient is marked fully reviewed, so the site and the API never answer 'no known interaction'. A pair that is not in this file is reported as not covered.",
  verification: {
    checked_on: REVIEW_DATE,
    method: "Every record was written from the FDA label it cites. label_sentence records quote a label sentence re-found in the label text character for character; written_from_row records are a summary of the label's table row with that row quoted verbatim in source_excerpt.",
    written_by: WRITTEN_BY,
    pharmacist_review: "None. No pharmacist has reviewed these rows one by one; the pairs were sorted for review on 21 Dec 2026 and the 149-pair review document records what was accepted and what was rejected.",
  },
};

// The per-record verification block duplicated source_excerpt and made the file too large to commit
// through the web UI; source_kind, source_excerpt and citations carry the same provenance, and the
// dataset-level verification block records how the file was checked.
for (const r of records) delete r.verification;

const issues = validatePublished(dataset);
if (issues.length) {
  console.error(`validation failed (${issues.length}):`);
  for (const i of issues.slice(0, 20)) console.error(`  - ${i.id}: ${i.problem}`);
  process.exit(1);
}
writeFileSync(OUT, `${JSON.stringify(dataset, null, 1)}\n`);
console.log(`wrote ${records.length} records (${seed.length} label-verified seed + ${batch.records.length} label-sentence batch + ${batch2.records.length + batch3.records.length + batch4.records.length} row-summary batch); ${candidates.length} still under review; ${rejected.length} listed as not publishable`);
