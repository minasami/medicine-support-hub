#!/usr/bin/env node
/**
 * Match a supplier price list to catalogue products.
 *
 * The rule this script exists to enforce: a row that is not a confident,
 * unambiguous match gets NO price. An unmatched row is a result, not a
 * failure - it is the row a human then looks at.
 *
 * Usage:
 *   node scripts/supplier-prices/match.mjs \
 *     --list fixtures/sample-supplier-list.csv \
 *     --catalog catalog-snapshot.json \
 *     --supplier "Supplier name" --effective 2026-12-16 --out out/
 *
 * --catalog is an array of {name, strength, pack, price_egp, url}: a snapshot
 * of the catalogue's own search results, kept as a file so the match is
 * reproducible and reviewable. See README.md in this folder.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const args = {};
{
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) if (a[i].startsWith("--")) args[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith("--") ? a[++i] : "true";
}
const { list: LIST, catalog: CATALOG, supplier: SUPPLIER = "unknown supplier", effective: EFFECTIVE = "", out: OUT = "out" } = args;
if (!LIST || !CATALOG) { console.error("need --list and --catalog"); process.exit(2); }

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const norm = (s) => String(s ?? "")
  .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
  .replace(/[\u064B-\u065F\u0670]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[^0-9a-zA-Z\u0600-\u06FF]+/g, " ").trim().toLowerCase().replace(/\s+/g, " ");

const UNITS = { g: 1000, gm: 1000, gram: 1000, mg: 1, mcg: 0.001, ug: 0.001 };
function strengthKey(s) {
  const t = norm(s), out = [];
  const re = /([0-9]+(?:\.[0-9]+)?)\s*(mcg|ug|mg|gm|g|ml|iu)\b/g;
  let m;
  while ((m = re.exec(t))) {
    const n = parseFloat(m[1]), u = m[2];
    out.push(u === "ml" || u === "iu" ? `${n}${u}` : `${+(n * UNITS[u]).toFixed(4)}mg`);
  }
  return out.sort().join("+");
}

const FORM = { tab: "tab", tabs: "tab", tablet: "tab", tablets: "tab", cap: "cap", caps: "cap", capsule: "cap", capsules: "cap", sachet: "sachet", sachets: "sachet", vial: "vial", vials: "vial", bottle: "bottle", bottles: "bottle", ml: "ml" };
const NOISE = /\b(f\s?c|film coated|sugar coated|prolonged release|extended release|susp|suspension|syrup|syr|for oral|i v|iv|inf)\b/gi;
/** Tokens that name a different product in the same family. If the catalogue row
 *  carries one the supplier did not write, it is not the supplier's product. */
const VARIANTS = new Set(["xr","er","sr","forte","duo","plus","amlo","hct","cold","flu","sinus","night","advance","actifast","optizorb","migraine","joint","mr","cr","retard","triple","max"]);

/** Split a product name into base name, strength, pack quantity and dose form. */
function parseName(raw) {
  const s = String(raw ?? "");
  const strengthStr = (s.match(/\d+(?:[.,]\d+)?\s*(?:mcg|ug|mg|gm|g|ml|iu)(?:\s*\/\s*\d*(?:[.,]\d+)?\s*(?:ml|mg|g))?/i) || [])[0] || "";
  let rest = s.replace(strengthStr, " ");
  const packM = rest.match(/\b(\d{1,4})\s*(?:x\s*)?(f\.?\s?c\.?\s*)?(tabs?|tablets?|caps?|capsules?|sachets?|vials?|bottles?|ml)\b/i);
  const packNum = packM ? packM[1] : "";
  const form = packM ? (FORM[(packM[3] || "").toLowerCase()] ?? "") : "";
  const base = norm(rest.replace(/\b\d{1,4}\s*(?:f\.?\s?c\.?\s*)?(tabs?|tablets?|caps?|capsules?|sachets?|vials?|bottles?|ml)\b/gi, " ").replace(NOISE, " "));
  return { base, tokens: new Set(base.split(" ").filter(Boolean)), strength: strengthKey(strengthStr || s), packNum, form };
}

const containment = (a, b) => { if (!a.size) return 0; let n = 0; for (const t of a) if (b.has(t)) n++; return n / a.size; };
const jaccard = (a, b) => { if (!a.size || !b.size) return 0; let i = 0; for (const t of a) if (b.has(t)) i++; return i / (a.size + b.size - i); };

function parseCsv(text) {
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const HEADER_MAP = {
  name: ["الاسم التجاري", "الاسم", "الصنف", "trade name", "name", "product"],
  strength: ["التركيز", "strength", "concentration"],
  pack: ["العبوة", "الحجم", "pack", "package"],
  price: ["السعر", "سعر", "price", "egp"],
};
function headerIndex(header) {
  const h = header.map(norm), idx = {};
  for (const [k, aliases] of Object.entries(HEADER_MAP))
    idx[k] = h.findIndex((cell) => aliases.some((a) => cell === norm(a) || cell.includes(norm(a))));
  return idx;
}

const catalog = JSON.parse(readFileSync(CATALOG, "utf8")).map((c) => {
  const p = parseName(c.pack || c.name);
  return { ...c, _p: p, _full: parseName(c.name) };
});

const rows = parseCsv(readFileSync(LIST, "utf8"));
const idx = headerIndex(rows[0]);
const items = rows.slice(1).map((r) => ({
  raw_name: r[idx.name]?.trim() ?? "",
  raw_strength: idx.strength >= 0 ? r[idx.strength]?.trim() ?? "" : "",
  raw_pack: idx.pack >= 0 ? r[idx.pack]?.trim() ?? "" : "",
  price_egp: Number(String(r[idx.price] ?? "").replace(/[^\d.]/g, "")),
}));

const matched = [], unmatched = [];
for (const item of items) {
  const sp = parseName(`${item.raw_name} ${item.raw_strength}`);
  const base = { ...item, supplier: SUPPLIER, effective_date: EFFECTIVE };
  if (!item.raw_name || !Number.isFinite(item.price_egp) || item.price_egp <= 0) { unmatched.push({ ...base, reason: "unreadable_row" }); continue; }

  const scored = catalog.map((c) => {
    const cp = c._full;
    const both = Math.max(containment(sp.tokens, cp.tokens), containment(cp.tokens, sp.tokens));
    const baseSim = sp.base === cp.base ? 1 : both >= 1 ? 0.95 : Math.max(both * 0.9, jaccard(sp.tokens, cp.tokens));
    let strengthSim = 0;
    if (!sp.strength) strengthSim = 0.5;
    else if (cp.strength === sp.strength) strengthSim = 1;
    else if (cp.strength && (cp.strength.includes(sp.strength) || sp.strength.includes(cp.strength))) strengthSim = 0.85;
    const supPackNum = (parseName(item.raw_pack).packNum || sp.packNum);
    const catPackNum = cp.packNum || c._p.packNum;
    const packSim = !supPackNum || !catPackNum ? 0.9 : supPackNum === catPackNum ? 1 : 0;
    const variantClash = [...cp.tokens].some((t) => VARIANTS.has(t) && !sp.tokens.has(t));
    const score = variantClash ? 0 : 0.5 * baseSim + 0.35 * strengthSim + 0.15 * packSim;
    return { c, score, packSim, baseSim, strengthSim, variantClash };
  }).sort((a, b) => b.score - a.score);

  const best = scored[0], second = scored[1];
  if (!best || best.score < 0.88) { unmatched.push({ ...base, reason: "no_confident_candidate", best_name: best?.c.name ?? "", best_score: +(best?.score ?? 0).toFixed(3) }); continue; }
  if (best.packSim === 0) { unmatched.push({ ...base, reason: "pack_mismatch", best_name: best.c.name, catalog_pack: best.c.pack, best_score: +best.score.toFixed(3) }); continue; }
  if (second && best.score - second.score < 0.08) { unmatched.push({ ...base, reason: "ambiguous", best_name: best.c.name, second_name: second.c.name, best_score: +best.score.toFixed(3) }); continue; }

  matched.push({
    ...base,
    medicine_name: best.c.name,
    pack_text: best.c.pack ?? best.c.name,
    match_method: best.baseSim === 1 && best.strengthSim === 1 ? "exact" : "normalized",
    match_confidence: +best.score.toFixed(3),
    reference_price_egp: best.c.price_egp ?? "",
    catalog_url: best.c.url ?? "",
  });
}

const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v ?? "").replace(/"/g, '""')}"` : String(v ?? ""));
const toCsv = (recs, cols) => [cols.join(","), ...recs.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "matched.csv"), toCsv(matched, ["supplier", "raw_name", "raw_strength", "raw_pack", "price_egp", "medicine_name", "pack_text", "match_method", "match_confidence", "reference_price_egp", "effective_date", "catalog_url"]));
writeFileSync(join(OUT, "unmatched.csv"), toCsv(unmatched, ["supplier", "raw_name", "raw_strength", "raw_pack", "price_egp", "reason", "best_name", "second_name", "best_score", "catalog_pack"]));
const report = {
  supplier: SUPPLIER, effective_date: EFFECTIVE,
  rows: items.length, matched: matched.length, unmatched: unmatched.length,
  match_rate: items.length ? +(matched.length / items.length).toFixed(3) : 0,
  unmatched_reasons: unmatched.reduce((a, u) => ((a[u.reason] = (a[u.reason] ?? 0) + 1), a), {}),
};
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
