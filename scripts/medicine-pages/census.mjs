#!/usr/bin/env node
/**
 * How wrong is the catalogue?
 *
 * Runs the checks that decide whether a row may become a page over the whole catalogue and
 * reports how the failures cluster, so the number is a fact rather than an impression.
 * Nothing here changes a row; it only counts.
 *
 * Usage: node scripts/medicine-pages/census.mjs [--from-file rows.json]
 */
import { readFile } from "node:fs/promises";
import { fetchAllMedicines } from "./catalog.mjs";
import {
  hasText,
  hasIngredient,
  hasLatinName,
  hasArabicName,
  hasDoseUnit,
  strengthCorroborated,
  formFromName,
  routeFamily,
  brandToken,
  squash,
} from "./quality-bar.mjs";

const args = process.argv.slice(2);
const fromFileIndex = args.indexOf("--from-file");
const FROM_FILE = fromFileIndex >= 0 ? args[fromFileIndex + 1] : null;

function brandIngredientStats(rows) {
  const byBrand = new Map();
  for (const row of rows) {
    if (!hasIngredient(row.scientific_name)) continue;
    const brand = brandToken(row);
    if (!brand) continue;
    if (!byBrand.has(brand)) byBrand.set(brand, new Map());
    const counts = byBrand.get(brand);
    const ingredient = squash(row.scientific_name);
    counts.set(ingredient, (counts.get(ingredient) ?? 0) + 1);
  }
  const stats = new Map();
  for (const [brand, counts] of byBrand) {
    let total = 0;
    let best = null;
    let bestCount = 0;
    for (const [ingredient, count] of counts) {
      total += count;
      if (count > bestCount) {
        best = ingredient;
        bestCount = count;
      }
    }
    stats.set(brand, { total, modal: best, modalCount: bestCount, share: total ? bestCount / total : 0 });
  }
  return stats;
}

function checks(row, brandStats) {
  const flags = [];
  if (!hasLatinName(row.name_en)) flags.push("english-name-not-latin");
  if (!hasArabicName(row.name_ar)) flags.push("arabic-name-missing");
  if (!hasIngredient(row.scientific_name)) flags.push("ingredient-missing");
  if (hasText(row.strength)) {
    if (!hasDoseUnit(row.strength)) flags.push("strength-not-a-dose");
    if (!strengthCorroborated(row)) flags.push("strength-not-in-name");
  }
  const form = formFromName(row);
  const family = routeFamily(row.route);
  if (form && family && family !== "other" && family !== form.family) flags.push("form-vs-route");
  if (!form && hasText(row.name_en)) flags.push("form-unreadable");
  if (!hasText(row.manufacturer)) flags.push("manufacturer-missing");
  if (!(Number(row.current_price_egp) > 0)) flags.push("price-missing");
  if (!/^https?:\/\//i.test(String(row.egyptdwa_source_url ?? ""))) flags.push("source-missing");
  const stats = brandStats.get(brandToken(row));
  if (hasIngredient(row.scientific_name) && stats && stats.total >= 3 && stats.share >= 0.6) {
    if (squash(row.scientific_name) !== stats.modal) flags.push("ingredient-contradicts-brand");
  }
  return flags;
}

function bucketOf(id) {
  const value = Number(id) || 0;
  const start = Math.floor(value / 10000) * 10000;
  return `${start}-${start + 9999}`;
}

async function main() {
  const rows = FROM_FILE ? JSON.parse(await readFile(FROM_FILE, "utf8")) : await fetchAllMedicines();
  const brandStats = brandIngredientStats(rows);
  const counts = new Map();
  const affected = new Set();
  const byBucket = new Map();
  const bySource = new Map();
  const byUpdated = new Map();
  for (const row of rows) {
    const flags = checks(row, brandStats);
    for (const flag of flags) counts.set(flag, (counts.get(flag) ?? 0) + 1);
    const wrong =
      flags.includes("ingredient-contradicts-brand") ||
      flags.includes("strength-not-in-name") ||
      flags.includes("strength-not-a-dose") ||
      flags.includes("form-vs-route") ||
      flags.includes("english-name-not-latin");
    if (wrong) {
      affected.add(row.canonical_id);
      const bucket = bucketOf(row.canonical_id);
      byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + 1);
      const source = /^https?:\/\//i.test(String(row.egyptdwa_source_url ?? "")) ? "with source url" : "no source url";
      bySource.set(source, (bySource.get(source) ?? 0) + 1);
      const updated = String(row.$updatedAt ?? "").slice(0, 10);
      byUpdated.set(updated, (byUpdated.get(updated) ?? 0) + 1);
    }
  }
  const total = rows.length;
  console.log(`rows: ${total}`);
  console.log(`rows with at least one correctness flag: ${affected.size} (${((affected.size / total) * 100).toFixed(1)}%)`);
  console.log("\nflag counts (a row can carry several):");
  for (const [flag, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${flag.padEnd(28)} ${String(count).padStart(6)}  ${((count / total) * 100).toFixed(1)}%`);
  }
  const totalsByDate = new Map();
  for (const row of rows) {
    const updated = String(row.$updatedAt ?? "").slice(0, 10);
    totalsByDate.set(updated, (totalsByDate.get(updated) ?? 0) + 1);
  }
  console.log("\nflag rate by $updatedAt date (flagged / total):");
  for (const [date, count] of [...byUpdated.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    const total = totalsByDate.get(date) ?? 0;
    console.log(`  ${date}  ${String(count).padStart(6)} / ${String(total).padStart(6)}  ${((count / total) * 100).toFixed(1)}%`);
  }

  const clusters = (map, label) => {
    console.log(`\n${label}:`);
    for (const [key, count] of [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
      console.log(`  ${String(key).padEnd(28)} ${String(count).padStart(6)}`);
    }
  };
  clusters(byBucket, "flagged rows by canonical_id range");
  clusters(bySource, "flagged rows by source url");
  clusters(byUpdated, "flagged rows by $updatedAt date");
}

await main();
