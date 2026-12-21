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
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validatePublished } from "../../apps/web/src/lib/interactions/publish.ts";
import { recordId } from "../../apps/web/src/lib/interactions/core.ts";
import { ingredientKey } from "../../apps/web/src/lib/interactions/keys.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(ROOT, "apps/web/public/data/interactions/interactions.v1.json");
const REVIEW_DATE = "2026-12-21";
const REVIEWED_BY = "Mena Saad approved piles 1 and 2 of the 149-pair review on 21 Dec 2026; each statement matched to its FDA label by MedS Hub";
const LICENCE = "Public domain (FDA SPL via openFDA, CC0)";

const seed = JSON.parse(readFileSync("/tmp/msh-seed-records.json", "utf8"));
const batch = JSON.parse(readFileSync("/tmp/ixbuild/batch.json", "utf8"));
const triage = JSON.parse(readFileSync(resolve(ROOT, "artifacts/interactions/triage-2026-12-21.json"), "utf8")).triage;
const cands = JSON.parse(readFileSync(resolve(ROOT, "artifacts/interactions/candidates-149.json"), "utf8")).pairs;

const SEVERITY_FIX = { 23: "moderate", 35: "major", 40: "minor", 57: "minor", 66: "moderate", 67: "moderate", 129: "minor" };

const records = seed.map((r) => ({ ...r, last_reviewed: REVIEW_DATE, reviewed_by: REVIEWED_BY }));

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
    reviewed_by: REVIEWED_BY,
    match_type: "name",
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

const publishedKeys = new Set(records.map((r) => r.id));
const key = (x, y) => recordId("drug_drug", { type: "medicine_ingredient", key: ingredientKey(x) }, { type: "medicine_ingredient", key: ingredientKey(y) });

const skipByIdx = new Map(batch.skips.map((s) => [s.idx, s.reason]));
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
  review_note: `Mena Saad reviewed the 149 staged pairs on 21 Dec 2026 and approved two piles. ${records.length} pairs are published here, each as a sentence matched word for word to the FDA label it cites. The rest of the approved set is not published yet: the label states those pairs in a table row rather than a sentence, so they need a written sentence before they can go out. Pairs that are not in this file are not covered by it, and that is not evidence that a combination is safe.`,
  candidates,
  rejected,
  coverage_note: "No ingredient is marked fully reviewed, so the site and the API never answer 'no known interaction'. A pair that is not in this file is reported as not covered.",
  verification: {
    checked_on: REVIEW_DATE,
    method: "Each published statement is a sentence extracted from the FDA label the record cites and re-found in the label text character for character.",
    reviewed_by: REVIEWED_BY,
    pharmacist_review: "Pile-level review by Mena Saad on 21 Dec 2026; see docs/interactions/review-batch-2026-12-21.md",
  },
};

const issues = validatePublished(dataset);
if (issues.length) {
  console.error(`validation failed (${issues.length}):`);
  for (const i of issues.slice(0, 20)) console.error(`  - ${i.id}: ${i.problem}`);
  process.exit(1);
}
writeFileSync(OUT, `${JSON.stringify(dataset, null, 1)}\n`);
console.log(`wrote ${records.length} records (${seed.length} label-verified seed + ${records.length - seed.length} review batch); ${candidates.length} still under review; ${rejected.length} listed as not publishable`);
