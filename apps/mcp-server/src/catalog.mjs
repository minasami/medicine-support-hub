import {
  parseQuery,
  filterRows,
  rankRows,
  closestKnownBrand,
  brandDistance,
  typoBudget,
} from "./search-text.mjs";
import { inferForm, parseStrength, parsePackCount, dedupeRows } from "./product-form.mjs";

const ENDPOINT = process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1";
const PROJECT = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const DATABASE = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const COLLECTION = process.env.APPWRITE_MEDICINES_COLLECTION_ID || "medicines";
const API_KEY = process.env.APPWRITE_API_KEY || "";

export const DISCLAIMER_EN =
  "Indicative catalog estimate from Medicine Support Hub — not a pharmacy quote, prescription, insurance decision, or medical advice. Final price depends on pack, manufacturer, and pharmacy.";
export const DISCLAIMER_AR =
  "هذا تقدير إرشادي من قاعدة بيانات منصة Medicine Support Hub وليس عرض سعر من صيدلية أو وصفة أو قرار تأمين أو استشارة طبية. السعر النهائي يختلف حسب العبوة والشركة والصيدلية.";

export const POPULAR = [
  { query: "Zurcal", name_ar: "زوركال", name_en: "Zurcal" },
  { query: "Controloc", name_ar: "كونترولوك", name_en: "Controloc" },
  { query: "Augmentin", name_ar: "أوجمنتين", name_en: "Augmentin" },
  { query: "Brufen", name_ar: "بروفين", name_en: "Brufen" },
  { query: "Cataflam", name_ar: "كتافلام", name_en: "Cataflam" },
  { query: "Panadol", name_ar: "بانادول", name_en: "Panadol" },
  { query: "GABIMASH", name_ar: "جابيماش", name_en: "GABIMASH" },
  { query: "Plavix", name_ar: "بلافيكس", name_en: "Plavix" },
  { query: "Concor", name_ar: "كونكور", name_en: "Concor" },
  { query: "Glucophage", name_ar: "جلوكوفاج", name_en: "Glucophage" },
];

function headers() {
  const h = {
    "X-Appwrite-Project": PROJECT,
    "Content-Type": "application/json",
  };
  if (API_KEY) h["X-Appwrite-Key"] = API_KEY;
  return h;
}

function encodeQueries(queries) {
  return queries.map((q) => `queries[]=${encodeURIComponent(JSON.stringify(q))}`).join("&");
}

function mapDoc(doc) {
  const price = Number(doc.current_price_egp);
  const shape = inferForm(doc);
  return {
    canonical_id: doc.canonical_id ?? doc.$id,
    document_id: doc.$id,
    name_en: doc.name_en || "",
    name_ar: doc.name_ar || "",
    scientific_name: doc.scientific_name || "",
    manufacturer: doc.manufacturer || "",
    strength: doc.strength || "",
    // dosage_form is empty in the catalog today; when absent it is inferred from name_en / route.
    dosage_form: doc.dosage_form || shape.form || "",
    dosage_form_source: doc.dosage_form ? "catalog" : shape.source,
    route: shape.route || "",
    strength_normalized: parseStrength(doc),
    pack_count: parsePackCount(doc),
    category: doc.category || "",
    drug_class: doc.drug_class || "",
    barcode: doc.barcode || "",
    current_price_egp: Number.isFinite(price) && price > 0 ? price : null,
    updated_at: doc.$updatedAt || null,
    ...(doc.is_hidden === true ? { is_hidden: true } : {}),
    ...(doc.merged_into_id ? { merged_into_id: doc.merged_into_id } : {}),
    ...(doc.image_url ? { image_url: doc.image_url } : {}),
    url: `${process.env.PUBLIC_SITE_URL || "https://medicinesupport.app"}/catalog/${doc.canonical_id ?? doc.$id}`,
  };
}

/** Rows fetched by a typo-fallback query (ranked by edit distance in memory). Only spent on zero-hit searches. */
export const FALLBACK_FETCH = 20;
/** Hard cap on extra Appwrite list calls a typo / spacing fallback may add to one search. */
export const MAX_FALLBACK_QUERIES = 2;

/** Thrown for bad tool input; rpc.mjs turns it into an isError tool result with code -32602 (SEP-1303). */
export function invalidParams(message) {
  return Object.assign(new Error(message), { code: -32602 });
}

async function listDocuments(queries) {
  const qs = encodeQueries(queries);
  const url = `${ENDPOINT}/databases/${DATABASE}/collections/${COLLECTION}/documents?${qs}`;
  const res = await fetch(url, { headers: headers() });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Appwrite ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  return (data.documents || []).map(mapDoc);
}

const searchQ = (attribute, value) => ({ method: "search", attribute, values: [value] });
const limitQ = (n) => ({ method: "limit", values: [n] });

function looksLikeBarcode(q) {
  return /^\d{8,14}$/.test(q.replace(/[\s-]/g, ""));
}

/**
 * Catalog search, bounded in Appwrite reads (billed per returned row; an empty result costs 1).
 *
 * 1. One full-text query on name_en (Latin) or name_ar (Arabic) with every significant token ANDed
 *    as separate `search` clauses, fetching `cap` rows. A single Appwrite search clause is OR-like
 *    ("panadol extra" matched any row containing "extra"), which is why multi-word queries failed.
 *    Arabic spellings of a POPULAR brand (كتافلام / كاتافلام) query the English name instead.
 * 2. If the query has a strength token ("40mg") and (1) did not fill the page: one brand-only
 *    refetch (FALLBACK_FETCH rows) with strength matched in memory ("50mg" vs "50 MG").
 * 3. Latin only, if still short: the alphabetic tokens ANDed on scientific_name (as before).
 * 4. Only if nothing matched: typo fallback — a POPULAR-brand correction (edit distance <= 1-2),
 *    then a shorter brand prefix — ranked by edit distance in memory. Steps 2 and 4 share a budget
 *    of MAX_FALLBACK_QUERIES extra list calls.
 * Every returned row contains every required token; ranking puts exact/prefix brand matches first
 * and is stable otherwise. Old zero-hit path cost 3 searches + a 40-row unfiltered scan (43 reads).
 *
 * Returns { items, strategy, corrected_brand, appwrite_queries }.
 */
export async function searchMedicinesDetailed(query, limit = 8) {
  const cap = Math.min(Math.max(Number(limit) || 8, 1), 20);
  const parsed = parseQuery(query);
  const out = { items: [], strategy: "none", corrected_brand: null, appwrite_queries: 0, duplicates_collapsed: 0 };
  // Duplicate catalog rows (same normalized name + strength + form + manufacturer) are collapsed
  // to the most complete / most recently updated row before the page is cut.
  const finish = (rows) => {
    const d = dedupeRows(rows);
    out.duplicates_collapsed = d.collapsed;
    return d.rows.slice(0, cap);
  };
  if (!parsed.required.length && !parsed.optional.length) return out;

  const run = async (queries) => {
    out.appwrite_queries += 1;
    try {
      return await listDocuments(queries);
    } catch {
      return [];
    }
  };
  const seen = new Set();
  const collect = (rows) => {
    for (const row of rows) {
      const k = String(row.canonical_id);
      if (seen.has(k)) continue;
      seen.add(k);
      out.items.push(row);
    }
  };

  if (looksLikeBarcode(parsed.db)) {
    collect(await run([searchQ("barcode", `"${parsed.db.replace(/[\s-]/g, "")}"`), limitQ(cap)]));
    if (out.items.length) {
      out.strategy = "barcode";
      out.items = finish(out.items);
      return out;
    }
  }

  // Arabic spelling of a known brand (كتافلام / كاتافلام): search the English name instead, same cost.
  let primaryAttr = parsed.arabic ? "name_ar" : "name_en";
  let primaryTokens = parsed.dbTokens;
  let effective = parsed;
  if (parsed.arabic && parsed.brand && parsed.required.filter((t) => !/\d/.test(t)).length === 1) {
    const known = closestKnownBrand(parsed.brand, POPULAR);
    if (known) {
      const en = known.brand.name_en.toLowerCase();
      primaryAttr = "name_en";
      primaryTokens = [en];
      effective = { ...parsed, required: parsed.required.map((t) => (t === parsed.brand ? en : t)), brand: en };
      out.corrected_brand = known.dist ? known.brand.name_en : null;
    }
  }

  let budget = MAX_FALLBACK_QUERIES;
  const alphaTokens = primaryTokens.filter((t) => !/\d/.test(t));
  const hasStrengthToken = effective.required.some((t) => /\d/.test(t));
  let brandOnlyDone = false;
  if (primaryTokens.length) {
    collect(filterRows(await run([...primaryTokens.map((t) => searchQ(primaryAttr, t)), limitQ(cap)]), effective));
    // Strength spelled differently in the catalog ("50mg" vs "50 MG"): one brand-only refetch,
    // strength matched in memory. Counts against the fallback budget.
    if (hasStrengthToken && out.items.length < cap && alphaTokens.length && alphaTokens.length < primaryTokens.length) {
      budget -= 1;
      brandOnlyDone = true;
      collect(filterRows(await run([...alphaTokens.map((t) => searchQ(primaryAttr, t)), limitQ(FALLBACK_FETCH)]), effective));
    }
    // Scientific (INN) name, as before; strength tokens are matched in memory (name_en / strength).
    if (!parsed.arabic && out.items.length < cap && alphaTokens.length) {
      collect(filterRows(await run([...alphaTokens.map((t) => searchQ("scientific_name", t)), limitQ(cap)]), effective));
    }
  }
  if (out.items.length) {
    out.strategy = brandOnlyDone ? "all_tokens_strength_in_memory" : "all_tokens";
    out.items = finish(rankRows(out.items, effective));
    return out;
  }

  // ---- zero hits: typo fallback, sharing the MAX_FALLBACK_QUERIES budget ----
  const brand = effective.brand;
  if (!brand || budget <= 0) return out;
  const brandAttr = /[\u0600-\u06FF]/.test(brand) ? "name_ar" : "name_en";
  const plans = [];
  const known = closestKnownBrand(brand, POPULAR);
  if (known && known.dist > 0) {
    const fixed = (brandAttr === "name_ar" ? known.brand.name_ar : known.brand.name_en).toLowerCase();
    plans.push({ token: fixed, fuzzy: brand, strategy: "known_brand_correction", corrected: known.brand.name_en });
  }
  if (typoBudget(brand) > 0) {
    const chars = [...brand];
    const p1 = chars.slice(0, Math.max(4, chars.length - 2)).join("");
    const p2 = chars.slice(0, Math.max(3, Math.floor(chars.length / 2))).join("");
    if (p1.length < brand.length) plans.push({ token: p1, fuzzy: brand, strategy: "typo_prefix" });
    if (p2.length < p1.length) plans.push({ token: p2, fuzzy: brand, strategy: "typo_prefix" });
  }

  for (const plan of plans.slice(0, budget)) {
    const rows = await run([searchQ(brandAttr, plan.token), limitQ(FALLBACK_FETCH)]);
    const kept = filterRows(rows, effective, { fuzzyBrand: plan.fuzzy });
    if (!kept.length) continue;
    const ranked = rankRows(kept, effective, { fuzzyBrand: plan.fuzzy }).sort(
      (a, b) => brandDistance(plan.fuzzy, a) - brandDistance(plan.fuzzy, b),
    );
    out.items = finish(ranked);
    out.strategy = plan.strategy;
    out.corrected_brand = plan.corrected || (ranked[0]?.name_en.split(/\s+/)[0] ?? null);
    return out;
  }
  return out;
}

/** Max rows one compare_inn_prices peer query may return (Appwrite bills per returned row). */
export const PEER_FETCH = 50;

/** "40mg" -> ["40MG", "40 MG"]; "1000mg" -> also ["1 GM", "1GM", "1G", "1 G"]; used as a name_en contains() OR-list. */
export function strengthNameVariants(strength) {
  const first = String(strength || "").split("/")[0];
  const m = /^(\d+(?:\.\d+)?)(mg|iu|%)$/.exec(first);
  if (!m) return [];
  const [, n, u] = m;
  const U = u.toUpperCase();
  const v = new Set([`${n}${U}`, `${n} ${U}`]);
  if (u === "mg" && Number(n) >= 100 && Number(n) % 100 === 0) {
    const g = String(Number(n) / 1000);
    for (const gu of ["GM", "G", "GRAM"]) {
      v.add(`${g}${gu}`);
      v.add(`${g} ${gu}`);
    }
  }
  if (u === "iu") ["I.U.", "IU", "UNIT"].forEach((x) => v.add(`${n} ${x}`) && v.add(`${n}${x}`));
  return [...v];
}

/**
 * Same-INN peers for compare_inn_prices in ONE Appwrite call: exact scientific_name match, plus
 * (when the strength is known) a name_en contains() OR-list of strength spellings so only that
 * strength comes back. Bounded by PEER_FETCH rows. Returns { rows, truncated, appwrite_queries }.
 */
export async function listSameInn(scientificName, { strength = null, limit = PEER_FETCH } = {}) {
  const n = Math.min(Math.max(Number(limit) || PEER_FETCH, 1), PEER_FETCH);
  const queries = [{ method: "equal", attribute: "scientific_name", values: [String(scientificName)] }];
  const variants = strengthNameVariants(strength);
  if (variants.length) queries.push({ method: "contains", attribute: "name_en", values: variants });
  queries.push(limitQ(n));
  try {
    const rows = await listDocuments(queries);
    return { rows, truncated: rows.length >= n, appwrite_queries: 1 };
  } catch {
    return { rows: [], truncated: false, appwrite_queries: 1, error: true };
  }
}

export async function searchMedicines(query, limit = 8) {
  return (await searchMedicinesDetailed(query, limit)).items;
}

/**
 * Exact lookup by canonical_id (numeric) or Appwrite document id. Never falls back to a fuzzy
 * search: a nonexistent id returns null (it used to return whatever full-text matched the digits).
 * Throws only when the catalog could not be reached for every lookup, so callers can tell
 * "not found" from "backend down".
 */
export async function getMedicine(id) {
  const key = String(id ?? "").trim();
  if (!key) return null;
  let failures = 0;
  let attempts = 0;
  if (/^\d{1,16}$/.test(key) && Number.isSafeInteger(Number(key))) {
    attempts += 1;
    try {
      const rows = await listDocuments([
        { method: "equal", attribute: "canonical_id", values: [Number(key)] },
        { method: "limit", values: [1] },
      ]);
      const hit = rows.find((r) => String(r.canonical_id) === key);
      if (hit) return hit;
    } catch {
      failures += 1;
    }
  }
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(key)) {
    attempts += 1;
    try {
      const url = `${ENDPOINT}/databases/${DATABASE}/collections/${COLLECTION}/documents/${encodeURIComponent(key)}`;
      const res = await fetch(url, { headers: headers() });
      if (res.ok) {
        const row = mapDoc(await res.json());
        if (row.document_id === key || String(row.canonical_id) === key) return row;
      } else if (res.status !== 404 && res.status !== 400) {
        failures += 1;
      }
    } catch {
      failures += 1;
    }
  }
  if (attempts > 0 && failures === attempts) throw new Error("Catalog lookup failed; try again later.");
  return null;
}

export async function estimateCost(lines) {
  const results = [];
  for (const line of lines || []) {
    const qty = Math.max(1, Number(line.quantity) || 1);
    let product = null;
    if (line.canonical_id) product = await getMedicine(line.canonical_id);
    if (!product && line.query) {
      const hits = await searchMedicines(line.query, 5);
      product = hits[0] || null;
    }
    if (!product) {
      results.push({
        query: line.query || String(line.canonical_id || ""),
        quantity: qty,
        matched: false,
        name_en: null,
        name_ar: null,
        canonical_id: null,
        unit_egp: null,
        line_egp: null,
      });
      continue;
    }
    const unit = product.current_price_egp;
    results.push({
      query: line.query || String(line.canonical_id),
      quantity: qty,
      matched: true,
      name_en: product.name_en,
      name_ar: product.name_ar,
      strength: product.strength,
      manufacturer: product.manufacturer,
      canonical_id: product.canonical_id,
      unit_egp: unit,
      line_egp: unit == null ? null : Number((unit * qty).toFixed(2)),
      url: product.url,
    });
  }
  const priced = results.filter((r) => r.line_egp != null);
  const total = priced.reduce((s, r) => s + r.line_egp, 0);
  return {
    currency: "EGP",
    lines: results,
    total_egp: Number(total.toFixed(2)),
    priced_lines: priced.length,
    unpriced_lines: results.length - priced.length,
    unmatched_lines: results.filter((r) => !r.matched).length,
    disclaimer_en: DISCLAIMER_EN,
    disclaimer_ar: DISCLAIMER_AR,
  };
}

export async function listPopular() {
  const items = [];
  for (const seed of POPULAR) {
    const hits = await searchMedicines(seed.query, 1);
    items.push({
      ...seed,
      product: hits[0] || null,
    });
  }
  return items;
}
