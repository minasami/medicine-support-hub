// The public interaction check: read-only, no accounts, no patient data, no database writes.
//
// Data: the same published file the website reads (apps/web/public/data/interactions/interactions.v1.json,
// served at /data/interactions/interactions.v1.json). Only pharmacist-or-label-verified pairs are in it.
//
// The one rule that shapes every answer: this endpoint never says two medicines are safe together.
// A pair that is not in the published file is reported as NOT COVERED, never as "no interaction", and
// if the file cannot be loaded the endpoint fails closed instead of answering.
import { searchMedicines, resolveMedicine } from "./catalog.mjs";

export const DATA_URL = process.env.MSH_INTERACTIONS_DATA_URL || "https://medshub.tech/data/interactions/interactions.v1.json";
const TIMEOUT_MS = Number(process.env.MSH_INTERACTIONS_TIMEOUT_MS || 6000);
const CACHE_TTL_MS = Number(process.env.MSH_INTERACTIONS_CACHE_TTL_MS || 300000);
export const MAX_ITEMS = 10;

export const NOT_COVERED_NOTE =
  "This pair is not in the reviewed set, so nothing is known here. That is not evidence that the combination is safe.";

export const UNDER_REVIEW_NOTE =
  "This pair is in the review queue and no pharmacist has verified it yet. Nothing is asserted about it, and it is not an all-clear.";

export const DISCLAIMER = {
  en: "Educational information taken from official drug labels, not medical advice. It covers only the pairs listed as verified and says nothing about any other pair. Always ask your pharmacist or doctor before starting, stopping or combining medicines.",
  ar: "معلومات تثقيفية مأخوذة من النشرات الرسمية للأدوية وليست نصيحة طبية. وهي تغطي فقط الأزواج المذكورة كمراجَعة ولا تقول شيئًا عن أي زوج آخر. اسأل الصيدلي أو الطبيب دائمًا قبل بدء أي دواء أو إيقافه أو الجمع بين الأدوية.",
};

// ---------------------------------------------------------------------------------------------------
// Ingredient keys: the same normalisation the website uses (apps/web/src/lib/interactions/keys.ts),
// so a name typed here and a name typed on the site land on the same record.
const SYNONYMS = {
  acetaminophen: "paracetamol",
  albuterol: "salbutamol",
  levalbuterol: "levosalbutamol",
  glyburide: "glibenclamide",
  meperidine: "pethidine",
  cyclosporine: "ciclosporin",
  cyclosporin: "ciclosporin",
  rifampin: "rifampicin",
  epinephrine: "adrenaline",
  norepinephrine: "noradrenaline",
  acetylsalicylic_acid: "aspirin",
  frusemide: "furosemide",
  ethanol: "alcohol",
};

const MINERAL_SALT =
  /^(potassium|calcium|magnesium|zinc|ferrous|ferric|iron)(?:_(?:chloride|carbonate|bicarbonate|gluconate|oxide|lactate|citrate|sulfate|sulphate|fumarate|phosphate|acetate|aspartate|glycinate|bisglycinate|hydroxide|polymaltose|orotate|picolinate|succinate|pidolate))?$/;

const SALT_WORDS =
  /\b(hydrochloride|hcl|sodium|potassium|calcium|magnesium|maleate|mesylate|besylate|besilate|succinate|tartrate|citrate|sulfate|sulphate|phosphate|acetate|fumarate|bromide|monohydrate|dihydrate|trihydrate|anhydrous|as)\b/g;
const INORGANIC_ANIONS = new Set(["carbonate", "chloride", "oxide", "hydroxide", "gluconate", "lactate", "bicarbonate", "iodide", "fluoride", "glycinate", "aspartate", "orotate", "pidolate"]);
const DOSE = /\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|g|ml|iu|%|units?|million|mio)(?![a-z])/i;

const tidy = (v) =>
  v
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/^[^a-z]+|[_-]+$/g, "")
    .slice(0, 64);

/** Same as the site's subjectKey: lowercase, salts and doses removed, digits kept. */
export function subjectKey(raw) {
  let t = String(raw || "").toLowerCase().replace(/\(.*?\)/g, " ");
  const dose = t.search(DOSE);
  if (dose >= 0) t = t.slice(0, dose);
  const stripped = tidy(t.replace(SALT_WORDS, " "));
  const onlyAnions = !stripped || stripped.split("_").every((w) => INORGANIC_ANIONS.has(w));
  return onlyAnions ? tidy(t.replace(/\b(as|anhydrous|monohydrate|dihydrate|trihydrate)\b/g, " ")) : stripped;
}

export function ingredientKey(raw) {
  let key = subjectKey(raw);
  if (!key) return "";
  const mineral = MINERAL_SALT.exec(key);
  if (mineral) key = mineral[1] === "ferrous" || mineral[1] === "ferric" ? "iron" : mineral[1];
  key = SYNONYMS[key] || key;
  return /^[a-z][a-z0-9_]{0,63}$/.test(key) ? key : "";
}

const COMBINATIONS = {
  "co-trimoxazole": ["sulfamethoxazole", "trimethoprim"],
  cotrimoxazole: ["sulfamethoxazole", "trimethoprim"],
  "co-amoxiclav": ["amoxicillin", "clavulanic_acid"],
  coamoxiclav: ["amoxicillin", "clavulanic_acid"],
};

const PLACEHOLDERS = new Set(["active_ingredient", "active_ingredients", "unknown", "n_a", "na", "none"]);

/** "Paracetamol(acetaminophen)+Caffeine" -> ["paracetamol", "caffeine"] */
export function ingredientKeys(scientificName) {
  const out = new Set();
  for (const part of String(scientificName || "").split(/\s*(?:\+|\/|,|&|\band\b)\s*/i)) {
    const k = ingredientKey(part);
    if (!k) continue;
    if (COMBINATIONS[k]) for (const c of COMBINATIONS[k]) out.add(c);
    else if (k.length >= 3 && !PLACEHOLDERS.has(k)) out.add(k);
  }
  return [...out].slice(0, 6);
}

// ---------------------------------------------------------------------------------------------------
// The published file.

let state = { at: 0, value: null, promise: null };

export function resetInteractionsCacheForTesting() {
  state = { at: 0, value: null, promise: null };
}

async function fetchDataset() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(DATA_URL, { signal: ctl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`interaction data ${res.status}`);
    const body = await res.json();
    // Fail closed on a file that carries neither answers nor a review queue. An empty published set is
    // not a failure: it is the honest state before a pharmacist signs anything, and it must still load
    // so the endpoint can answer "under review" instead of 503.
    const hasRecords = Array.isArray(body?.records) && body.records.length > 0;
    const hasQueue = Array.isArray(body?.candidates) && body.candidates.length > 0;
    if (!hasRecords && !hasQueue) throw new Error("interaction data is empty");
    const byPair = new Map();
    const ingredients = new Map(); // key -> display name
    const pending = new Set(); // pair keys in the review queue
    for (const c of body.candidates || []) {
      if (c?.a && c?.b) pending.add(pairKey(c.a, c.b));
    }
    for (const r of body.records || []) {
      if (r.review_status !== "approved") continue;
      const key = pairKey(r.a.key, r.b.key);
      if (!byPair.has(key)) byPair.set(key, []);
      byPair.get(key).push(r);
      ingredients.set(r.a.key, displayName(r.a.key));
      ingredients.set(r.b.key, displayName(r.b.key));
    }
    return { dataset: body, byPair, ingredients, pending };
  } finally {
    clearTimeout(timer);
  }
}

export async function loadInteractions(now = Date.now()) {
  if (state.value && now - state.at < CACHE_TTL_MS) return state.value;
  if (state.promise) return state.promise;
  state.promise = fetchDataset()
    .then((value) => {
      state = { at: Date.now(), value, promise: null };
      return value;
    })
    .catch((err) => {
      state.promise = null;
      throw err;
    });
  return state.promise;
}

const pairKey = (a, b) => [a, b].sort().join("|");

/**
 * Which kind of record this is. A "label_sentence" record quotes the label's own sentence word for word;
 * a "written_from_row" record is a MedS Hub summary of the label's table row, with that row quoted
 * verbatim in source_excerpt. The kind is read off the record so it cannot drift from the text.
 */
const sourceKind = (r) =>
  r.source_kind === "written_from_row" || String(r.verification?.method || "").startsWith("summary")
    ? "written_from_row"
    : "label_sentence";
const displayName = (key) => String(key || "").replace(/_/g, " ");

const kindCounts = (records) => {
  const out = { label_sentence: 0, written_from_row: 0 };
  for (const r of records || []) out[sourceKind(r)] += 1;
  return out;
};

const isoDate = (yyyymmdd) => {
  const s = String(yyyymmdd || "");
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s || null;
};

/**
 * Read a check request off the wire, for both GET (repeated or comma-separated `medicines`) and POST
 * ({"medicines": [...]}). Returns { inputs, language, error } where error is { status, body }.
 */
export function parseCheckRequest(req) {
  let inputs = [];
  let language = "en";
  if (req.method === "POST") {
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return { inputs: [], language, error: { status: 400, body: { error: "invalid_json", message: "The body must be JSON." } } };
      }
    }
    if (Array.isArray(body?.medicines)) inputs = body.medicines;
    else if (typeof body?.medicines === "string") inputs = body.medicines.split(",");
    if (body?.language === "ar") language = "ar";
  } else {
    const q = req.query || {};
    inputs = [...(q.medicines || []), ...(q.medicine || []), ...(q.m || [])];
    if ((q.language || [])[0] === "ar") language = "ar";
  }
  inputs = inputs.flatMap((v) => String(v ?? "").split(",")).map((v) => v.trim()).filter(Boolean);
  return { inputs, language, error: null };
}

// ---------------------------------------------------------------------------------------------------
// Resolving what the caller typed to an ingredient.

async function resolveOne(input, index) {
  const raw = String(input || "").trim();
  if (!raw) return { input, status: "unresolved", reason: "empty" };

  const direct = ingredientKey(raw);
  if (direct && index.ingredients.has(direct)) {
    return { input, status: "resolved", ingredient: direct, name: index.ingredients.get(direct), via: "ingredient_name" };
  }

  // A catalogue id or a brand: ask the catalogue, which is the only place a trade name lives.
  let product = null;
  try {
    if (/^[0-9]{6,}$/.test(raw) || /^[0-9a-f]{20}$/i.test(raw)) product = await resolveMedicine(raw);
    if (!product) {
      const { rows } = await searchMedicines(raw, 5);
      product = rows.find((r) => r.active_ingredient) || null;
    }
  } catch (err) {
    return { input, status: "unresolved", reason: "catalogue_unavailable" };
  }
  if (!product) return { input, status: "unresolved", reason: "not_found" };

  const keys = ingredientKeys(product.active_ingredient);
  if (!keys.length) return { input, status: "unresolved", reason: "no_active_ingredient", product: product.name_en || null };
  return {
    input,
    status: "resolved",
    ingredients: keys,
    name: product.active_ingredient,
    via: "catalog_product",
    product: { id: product.id, name: product.name_en || null, name_ar: product.name_ar || null },
  };
}

// ---------------------------------------------------------------------------------------------------

/**
 * Check a list of medicines.
 * Returns the public response body. Throws if the published file cannot be loaded (caller answers 503).
 */
export async function checkInteractions(inputs, { language = "en" } = {}) {
  const index = await loadInteractions();
  const list = (Array.isArray(inputs) ? inputs : [inputs]).map((v) => String(v || "").trim()).filter(Boolean).slice(0, MAX_ITEMS);

  const resolved = [];
  for (const input of list) resolved.push(await resolveOne(input, index));

  // Flatten to one entry per ingredient, remembering which input it came from.
  const items = [];
  for (const r of resolved) {
    if (r.status !== "resolved") continue;
    const keys = r.ingredients || [r.ingredient];
    for (const key of keys) items.push({ key, input: r.input, name: index.ingredients.get(key) || r.name || displayName(key) });
  }

  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a.key === b.key) {
        pairs.push({
          a: a.key,
          b: b.key,
          status: "same_ingredient",
          note: "Both inputs resolve to the same active ingredient. Two products with the same ingredient can add up; ask the pharmacist.",
        });
        continue;
      }
      const found = index.byPair.get(pairKey(a.key, b.key)) || [];
      if (!found.length) {
        pairs.push(
          index.pending.has(pairKey(a.key, b.key))
            ? { a: a.key, b: b.key, status: "under_review", note: UNDER_REVIEW_NOTE }
            : { a: a.key, b: b.key, status: "not_covered", note: NOT_COVERED_NOTE },
        );
        continue;
      }
      for (const record of found) {
        const cite = record.citations?.[0] || {};
        pairs.push({
          a: record.a.key,
          b: record.b.key,
          status: "interaction_found",
          severity: record.severity,
          warning: record.clinical_effect,
          source_kind: sourceKind(record),
          summary_written_by: sourceKind(record) === "written_from_row" ? "medshub" : null,
          source_text: record.source_excerpt,
          source: {
            label: cite.title || null,
            set_id: cite.set_id || null,
            section: cite.section || null,
            label_effective: isoDate(cite.effective),
            url: cite.url || null,
            checked_on: record.verification?.checked_on || record.last_reviewed || null,
            checked_by: record.reviewed_by || null,
          },
        });
      }
    }
  }

  const unresolved = resolved.filter((r) => r.status !== "resolved");
  const found = pairs.filter((p) => p.status === "interaction_found");
  const dataset = index.dataset;

  return {
    api_version: "1.0",
    checked_at: new Date().toISOString(),
    request: { medicines: list, language },
    resolved: resolved.map((r) =>
      r.status === "resolved"
        ? { input: r.input, status: "resolved", ingredient: r.ingredients ? r.ingredients.join("+") : r.ingredient, name: r.name || null, via: r.via, ...(r.product ? { product: r.product } : {}) }
        : { input: r.input, status: "unresolved", reason: r.reason, ...(r.product ? { product: r.product } : {}) },
    ),
    pairs,
    summary: {
      pairs_checked: pairs.length,
      interactions_found: found.length,
      not_covered: pairs.filter((p) => p.status === "not_covered").length,
      under_review: pairs.filter((p) => p.status === "under_review").length,
      unresolved_inputs: unresolved.length,
    },
    coverage: {
      published_pairs: (dataset.records || []).length,
      by_source_kind: kindCounts(dataset.records),
      review_queue: (dataset.candidates || []).length,
      review_state: dataset.review_state || "published",
      fully_reviewed_ingredients: (dataset.coverage?.medicine_ingredient || []).length,
      note:
        dataset.coverage_note ||
        "No ingredient is marked fully reviewed, so this check never answers 'no known interaction'.",
      source_file: DATA_URL,
      data_generated_at: dataset.generated_at || null,
      verified_on: dataset.verification?.checked_on || null,
    },
    disclaimer: DISCLAIMER,
  };
}

/** What is covered, and what is only in the review queue. Never clinical text for an unreviewed pair. */
export async function listVerifiedPairs() {
  const index = await loadInteractions();
  const rows = [];
  for (const [, records] of index.byPair) {
    for (const r of records) {
      const cite = r.citations?.[0] || {};
      rows.push({
        a: r.a.key,
        b: r.b.key,
        severity: r.severity,
        warning: r.clinical_effect,
        source_kind: sourceKind(r),
        quoted_label_text: r.source_excerpt,
        label: cite.title || null,
        label_effective: isoDate(cite.effective),
        url: cite.url || null,
      });
    }
  }
  rows.sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  const CLASSIFIED = new Set(["grounded_pending_approval", "borderline_source", "no_source_statement"]);
  const priorStates = new Map(
    (index.dataset.candidates || []).map((c) => [`${c.a}|${c.b}`, c.review]),
  );
  const queue = [...index.pending].map((k) => {
    const [a, b] = k.split("|");
    const prior = priorStates.get(k);
    return { a, b, review: CLASSIFIED.has(prior) ? prior : "awaiting_pharmacist_review" };
  });
  return {
    api_version: "1.0",
    count: rows.length,
    by_source_kind: kindCounts(index.dataset.records),
    provenance: index.dataset.provenance || null,
    review_state: index.dataset.review_state || "published",
    review_note: index.dataset.review_note || null,
    review_queue_count: queue.length,
    verified_on: index.dataset.verification?.checked_on || null,
    pairs: rows,
    under_review: queue,
    disclaimer: DISCLAIMER,
  };
}
