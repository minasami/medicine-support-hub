#!/usr/bin/env node
/**
 * Strength parsing, measured on the rows the clinical flag calls a medicine.
 *
 *   node --experimental-strip-types scripts/catalog/parse-strengths-medicine.mjs
 *
 * "Before" is what the catalogue-wide run does today: parse the English name only
 * (scripts/catalog/parse-strengths.mjs). "After" also reads the Arabic name when the English one
 * carries no strength, which matters because the two names are not translations of each other:
 * "Panadol Extra 500mg/65mg Tablets" and "بنادول اكسترا أقراص" carry the strength in different
 * places, and 3,878 real-ingredient rows carry a dose token in the Arabic name that the English
 * name does not have.
 *
 * Failures are grouped by the parser's own reason, never listed one by one.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStrength } from "../../apps/web/src/lib/catalog-strength.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const artefact = JSON.parse(readFileSync(resolve(ROOT, "artifacts/catalog/clinical-classification.json"), "utf8"));

const rows = artefact.rows.filter((r) => r.clinical_class === "medicine");
const bump = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };

const before = { parsed: 0, high: 0, reasons: {} };
const after = { parsed: 0, high: 0, reasons: {}, gained_from_arabic: 0, disagreement: [] };
const eligible = { total: 0, parsed: 0 };

for (const r of rows) {
  const en = String(r.name_en || "").trim();
  const ar = String(r.name_ar || "").trim();

  const a = parseStrength(en || ar);
  if (a.value !== null) { before.parsed += 1; if (a.confidence === "high") before.high += 1; }
  else bump(before.reasons, a.reason);

  let b = parseStrength(en);
  let fromArabic = false;
  if (b.value === null && ar) {
    const arParsed = parseStrength(ar);
    if (arParsed.value !== null) { b = arParsed; fromArabic = true; }
  }
  if (b.value !== null) {
    after.parsed += 1;
    if (b.confidence === "high") after.high += 1;
    if (fromArabic) after.gained_from_arabic += 1;
    const enOnly = parseStrength(en);
    if (fromArabic && enOnly.value !== null && enOnly.value !== b.value) {
      after.disagreement.push({ id: r.canonical_id, en: enOnly.value, ar: b.value });
    }
  } else bump(after.reasons, b.reason);

  if (r.clinical_eligible) {
    eligible.total += 1;
    const e = parseStrength(en);
    const ea = e.value === null && ar ? parseStrength(ar) : e;
    if (ea.value !== null) eligible.parsed += 1;
  }
}

const pct = (n, d) => `${((n / d) * 100).toFixed(1)}%`;
const top = (obj) => Object.entries(obj).sort((x, y) => y[1] - x[1]);

console.log(JSON.stringify({
  medicine_rows: rows.length,
  before: { parsed: before.parsed, share: pct(before.parsed, rows.length), high_confidence: before.high, failures: top(before.reasons) },
  after: { parsed: after.parsed, share: pct(after.parsed, rows.length), high_confidence: after.high, gained_from_arabic: after.gained_from_arabic, failures: top(after.reasons) },
  eligible_rows: { total: eligible.total, parsed: eligible.parsed, share: pct(eligible.parsed, eligible.total) },
  still_unparsed_share: pct(rows.length - after.parsed, rows.length),
  disagreements: after.disagreement.length,
}, null, 1));
