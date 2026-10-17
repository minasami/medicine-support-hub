#!/usr/bin/env node
/**
 * Apply MOH/EDA official tariffs onto Appwrite medicines.
 *
 * Sets official_tariff_egp + current_price_egp (unless --official-only)
 * and price_source = moh_eda_tariff.
 *
 * Usage:
 *   node scripts/parse-moh-eda-tariff.mjs --input tariff.csv
 *   node scripts/export-appwrite-medicines.mjs
 *   node scripts/enrich-appwrite-from-moh-tariff.mjs --dry-run
 *   node scripts/enrich-appwrite-from-moh-tariff.mjs --write --limit 200
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const reportDir = path.join(root, "scripts/reports");

import { request } from "./lib/tariff-appwrite.mjs";
import { identityMismatch } from "./lib/tariff-identity.mjs";

function argValue(flag, fallback = "") {
  const i = process.argv.indexOf(flag);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return fallback;
}
function hasFlag(flag) {
  return process.argv.includes(flag);
}

const IS_WRITE = hasFlag("--write");
const FORCE = hasFlag("--force");
if (IS_WRITE && hasFlag("--dry-run")) throw new Error("Choose --write or --dry-run");
const OFFICIAL_ONLY = hasFlag("--official-only");
const LIMIT = Number(argValue("--limit", "0")) || 0;
const THROTTLE_MS = Number(argValue("--throttle-ms", "100")) || 100;


const DATA_PATH =
  argValue("--data") || path.join(reportDir, "moh-eda-tariff.json");
const EXPORT_PATH = argValue("--export") || path.join(reportDir, "appwrite-medicines-export.json");
const REPORT_PATH = argValue("--report") || path.join(reportDir, "moh-eda-tariff-enrichment-report.json");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function loadTariff() {
  if (!fs.existsSync(DATA_PATH)) {
    throw new Error(`Missing ${DATA_PATH}. Run parse-moh-eda-tariff.mjs first.`);
  }
  const data = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  if (data.source !== "moh_eda_tariff" || !Array.isArray(data.products)) throw new Error("Expected parsed MOH/EDA tariff file");
  if (IS_WRITE && data.fixture) throw new Error("Synthetic fixtures cannot be written");
  return {
    products: data.products,
    tariff_list_version: data.tariff_list_version || data.input || "unknown",
  };
}

function loadDocs() {
  if (fs.existsSync(EXPORT_PATH)) {
    const data = JSON.parse(fs.readFileSync(EXPORT_PATH, "utf8"));
    return Array.isArray(data)
      ? data
      : data.documents || data.medicines || [];
  }
  throw new Error("Run export-appwrite-medicines.mjs first");
}

function buildIndex(docs) {
  const byEn = new Map();
  const byAr = new Map();
  for (const d of docs) {
    const en = normalizeName(d.name_en);
    const ar = normalizeName(d.name_ar);
    if (en) {
      if (!byEn.has(en)) byEn.set(en, []);
      byEn.get(en).push(d);
    }
    if (ar) {
      if (!byAr.has(ar)) byAr.set(ar, []);
      byAr.get(ar).push(d);
    }
  }
  return { byEn, byAr, docs };
}

function findMatch(product, index) {
  const candidates = [...new Set([
    ...(index.byEn.get(normalizeName(product.name_en)) || []),
    ...(index.byAr.get(normalizeName(product.name_ar)) || []),
  ])].filter((doc) => ["strength", "pack", "registration_no", "dosage_form", "form"].every((key) =>
    !product[key] || normalizeName(product[key]) === normalizeName(doc[key])));
  return candidates.length === 1
    ? { doc: candidates[0], score: 100, method: "exact_unique", matchedKeys: ["name_en", "name_ar"].filter((key) => normalizeName(product[key]) && normalizeName(product[key]) === normalizeName(candidates[0][key])) }
    : { doc: null, score: 0, method: "ambiguous_or_missing" };
}

function empty(value) {
  return value == null || (typeof value === "string" && !value.trim());
}

function buildPatch(doc, product, listVersion) {
  const data = {};
  const reasons = [];
  const price = product.official_tariff_egp;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return { data, reasons };
  if (!FORCE && !empty(doc.official_tariff_egp)) return { data, reasons };

  data.official_tariff_egp = price;
  reasons.push("set_official_tariff");

  if (!OFFICIAL_ONLY && (FORCE || empty(doc.current_price_egp))) {
    data.current_price_egp = price;
    reasons.push("set_display_price");
  }

  if (FORCE || empty(doc.price_source)) data.price_source = "moh_eda_tariff";
  if (FORCE || empty(doc.tariff_updated_at)) data.tariff_updated_at = new Date().toISOString();
  if (FORCE || empty(doc.tariff_list_version)) data.tariff_list_version = listVersion;

  if (product.scientific_name && !doc.scientific_name) {
    data.scientific_name = product.scientific_name;
    reasons.push("fill_scientific_name");
  }
  if (product.manufacturer && !doc.manufacturer) {
    data.manufacturer = product.manufacturer;
    reasons.push("fill_manufacturer");
  }
  if (product.name_ar && !doc.name_ar) {
    data.name_ar = product.name_ar;
    reasons.push("fill_name_ar");
  }

  return { data, reasons };
}

async function main() {
  console.log(`[tariff] mode=${IS_WRITE ? "WRITE" : "DRY-RUN"}`);
  const { products, tariff_list_version } = loadTariff();
  const docs = loadDocs();
  const index = buildIndex(docs);
  console.log(
    `[tariff] products=${products.length} docs=${docs.length} list=${tariff_list_version}`,
  );

  const report = {
    generated_at: new Date().toISOString(),
    mode: IS_WRITE ? "write" : "dry-run",
    tariff_list_version,
    stats: {
      scanned: 0,
      matched: 0,
      unmatched: 0,
      planned: 0,
      skipped: 0,
      patched: 0,
      errors: 0,
    },
    samples: { matched: [], unmatched: [], identity_mismatches: [], errors: [] },
  };

  const conflicts = new Set();
  const seenIds = new Set();
  for (const product of products) {
    const { doc } = findMatch(product, index);
    if (!doc) continue;
    if (seenIds.has(doc)) conflicts.add(doc);
    seenIds.add(doc);
  }
  let list = products;
  if (LIMIT > 0) list = products.slice(0, LIMIT);

  for (const product of list) {
    report.stats.scanned += 1;
    if (product.official_tariff_egp == null) {
      report.stats.unmatched += 1;
      continue;
    }
    const { doc, score, method, matchedKeys } = findMatch(product, index);
    if (!doc || conflicts.has(doc)) {
      report.stats.unmatched += 1;
      if (report.samples.unmatched.length < 25) {
        report.samples.unmatched.push({
          name: product.display_name,
          score,
        });
      }
      continue;
    }
    report.stats.matched += 1;
    const id = doc.$id;
    let current = doc;
    if (IS_WRITE) {
      try {
        if (!id) throw new Error("Missing Appwrite $id");
        current = await request(`/documents/${encodeURIComponent(id)}`);
        const mismatch = identityMismatch(doc, current, product, matchedKeys);
        if (mismatch) {
          report.stats.skipped += 1;
          if (report.samples.identity_mismatches.length < 25) report.samples.identity_mismatches.push({ id, field: mismatch, reason: "live_identity_changed" });
          continue;
        }
      } catch (error) {
        report.stats.errors += 1;
        report.samples.errors.push({ id, error: error.message });
        continue;
      }
    }
    const { data, reasons } = buildPatch(current, product, tariff_list_version);
    if (!Object.keys(data).length) { report.stats.skipped += 1; continue; }
    report.stats.planned += 1;
    Object.assign(doc, data);
    if (report.samples.matched.length < 30) {
      report.samples.matched.push({
        product: product.display_name,
        matched: doc.name_en || doc.name_ar,
        score,
        method,
        matched_keys: matchedKeys,
        id,
        reasons,
        patch: data,
      });
    }
    if (IS_WRITE && id) {
      try {
        await request(`/documents/${encodeURIComponent(id)}`, "PATCH", { data });
        report.stats.patched += 1;
        if (THROTTLE_MS) await sleep(THROTTLE_MS);
      } catch (err) {
        report.stats.errors += 1;
        if (report.samples.errors.length < 15) {
          report.samples.errors.push({
            id,
            error: String(err.message || err),
          });
        }
      }
    }
  }

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8");
  console.log(`[tariff] report → ${REPORT_PATH}`);
  console.log(JSON.stringify(report.stats, null, 2));
  if (report.stats.errors) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
