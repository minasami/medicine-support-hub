#!/usr/bin/env node
/**
 * How many catalogue products would show a matched group on the comparison card.
 *
 *   node --experimental-strip-types scripts/catalog/measure-matched-groups.mjs
 *
 * It uses the shipped helpers, not a copy of their logic: strengthAndFormKey decides who may match,
 * and the card's own 24-row fetch window decides who can be seen.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { strengthAndFormKey } from "../../apps/web/src/lib/price-comparison.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dir = join(ROOT, "apps/web/public/data/catalog");
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));

const rows = [];
for (const p of manifest.snapshot.parts) rows.push(...JSON.parse(readFileSync(join(dir, p.url), "utf8")).medicines);

const products = rows.map((r) => ({
  id: String(r.canonical_id),
  nameAsPrinted: String(r.name_en || r.name_ar || ""),
  scientificName: r.scientific_name || null,
  priceEgp: typeof r.current_price_egp === "number" ? r.current_price_egp : null,
  category: r.category || null,
  key: null,
}));
for (const p of products) p.key = strengthAndFormKey(p);

const withIngredient = products.filter((p) => String(p.scientificName || "").trim().length >= 3);
const withKey = products.filter((p) => p.key !== null);

const groups = new Map();
for (const p of withIngredient) {
  const k = String(p.scientificName).trim().toLowerCase();
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(p);
}

const CAP = 24;
let shows = 0;
let showsUncapped = 0;
const examples = [];
for (const p of withKey) {
  const peers = groups.get(String(p.scientificName).trim().toLowerCase()) || [];
  const cheapest = [...peers].sort((a, b) => {
    if (a.priceEgp === null && b.priceEgp === null) return 0;
    if (a.priceEgp === null) return 1;
    if (b.priceEgp === null) return -1;
    return a.priceEgp - b.priceEgp;
  }).slice(0, CAP);
  const inWindow = cheapest.filter((q) => q.id !== p.id && q.key === p.key);
  const anywhere = peers.filter((q) => q.id !== p.id && q.key === p.key);
  if (inWindow.some((q) => q.priceEgp !== null)) shows += 1;
  if (anywhere.some((q) => q.priceEgp !== null)) showsUncapped += 1;
  if (inWindow.length && examples.length < 8) {
    examples.push({ product: p.nameAsPrinted, price: p.priceEgp, peers: inWindow.map((q) => `${q.nameAsPrinted} (${q.priceEgp ?? "no price"})`) });
  }
}

const pct = (n) => `${((100 * n) / products.length).toFixed(2)}%`;
const pctIng = (n) => `${((100 * n) / withIngredient.length).toFixed(2)}%`;
console.log(JSON.stringify({
  rows: products.length,
  rows_with_ingredient: withIngredient.length,
  rows_with_usable_strength_and_form: withKey.length,
  shows_matched_group: shows,
  share_of_all_rows: pct(shows),
  share_of_rows_with_ingredient: pctIng(shows),
  shows_matched_group_without_the_24_row_window: showsUncapped,
  share_without_window: pct(showsUncapped),
  examples,
}, null, 1));
