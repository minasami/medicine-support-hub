#!/usr/bin/env node
/**
 * Parse structured strength and form out of every catalogue product name.
 *
 *   node --experimental-strip-types scripts/catalog/parse-strengths.mjs [--out artifacts/catalog/strength-parse.json]
 *
 * Writes the data artefact and a summary. Nothing here is deployed and nothing writes to the database.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStrength, doseTokens } from "../../apps/web/src/lib/catalog-strength.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (n, d) => { const i = process.argv.indexOf(n); const v = process.argv[i + 1]; return i > -1 && v && !v.startsWith("--") ? v : d; };
const OUT = resolve(ROOT, arg("--out", "artifacts/catalog/strength-parse.json"));
const dir = join(ROOT, "apps/web/public/data/catalog");
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));

const rows = [];
for (const p of manifest.snapshot.parts) rows.push(...JSON.parse(readFileSync(join(dir, p.url), "utf8")).medicines);

const tally = { total: rows.length, high: 0, medium: 0, none: 0 };
const reasons = {};
const forms = {};
const byCategory = {};
const out = [];
const disagreements = [];

for (const r of rows) {
  const name = String(r.name_en || r.name_ar || "").trim();
  const parsed = parseStrength(name);
  tally[parsed.confidence] += 1;
  reasons[parsed.reason] = (reasons[parsed.reason] || 0) + 1;
  if (parsed.form) forms[parsed.form] = (forms[parsed.form] || 0) + 1;
  const cat = String(r.category || "(none)");
  byCategory[cat] = byCategory[cat] || { total: 0, parsed: 0, high: 0 };
  byCategory[cat].total += 1;
  if (parsed.value !== null) byCategory[cat].parsed += 1;
  if (parsed.confidence === "high") byCategory[cat].high += 1;

  // A parsed value must be the only dose token in the name. If another token exists, record it.
  if (parsed.value !== null) {
    const tokens = doseTokens(name);
    const mine = parsed.unit.includes("/") ? `${parsed.value}${parsed.unit.split("/")[0]}/${parsed.per}` : `${parsed.value}${parsed.unit}`;
    const others = tokens.filter((t) => t !== mine);
    if (others.length) disagreements.push({ id: r.canonical_id, name, parsed: mine, others });
  }

  out.push({
    id: r.canonical_id,
    name,
    category: r.category || null,
    value: parsed.value,
    unit: parsed.unit,
    per: parsed.per,
    form: parsed.form,
    confidence: parsed.confidence,
    reason: parsed.reason,
  });
}

const artefact = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  catalog_version: manifest.version,
  data_as_of: manifest.dataAsOf,
  parser: "apps/web/src/lib/catalog-strength.ts",
  tally,
  reasons,
  forms,
  by_category: byCategory,
  disagreements: disagreements.length,
  rows: out,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(artefact));
console.log(JSON.stringify({
  out: OUT,
  total: tally.total,
  parsed_high: tally.high,
  parsed_medium: tally.medium,
  unparsed: tally.none,
  share_parsed: `${(((tally.high + tally.medium) / tally.total) * 100).toFixed(1)}%`,
  share_high: `${((tally.high / tally.total) * 100).toFixed(1)}%`,
  disagreements: disagreements.length,
  top_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 10),
}, null, 1));
writeFileSync(resolve(ROOT, "artifacts/catalog/strength-parse-disagreements.json"), JSON.stringify(disagreements, null, 1));
