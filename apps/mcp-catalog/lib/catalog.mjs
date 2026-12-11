// Read-only client for the public MedS Hub catalog API (AWS, Appwrite-compatible GET subset).
// No auth, no writes, no patient data: only the published medicines and company_profiles collections.

const BASE = process.env.MEDS_HUB_CATALOG_API || "https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1";
const DB = "medicine_support_hub";
const MED = "medicines";
const CO = "company_profiles";
const SITE = process.env.MEDS_HUB_SITE_URL || "https://medicinesupport.app";
const TIMEOUT_MS = Number(process.env.MEDS_HUB_CATALOG_TIMEOUT_MS || 9000);

export const DISCLAIMER =
  "Indicative catalog data from MedS Hub (medicinesupport.app). Not a pharmacy quote, prescription, or medical advice; " +
  "the final price depends on pack, manufacturer and pharmacy. Egypt prices in EGP.";

function encodeQueries(queries) {
  return (queries || []).map((q) => `queries[]=${encodeURIComponent(JSON.stringify(q))}`).join("&");
}

async function request(path, queries) {
  const qs = encodeQueries(queries);
  const url = `${BASE}/databases/${DB}/collections/${path}/documents${qs ? `?${qs}` : ""}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`catalog API ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err?.name === "AbortError") throw new Error("catalog API timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const Q = {
  search: (attribute, values) => ({ method: "search", attribute, values: [].concat(values) }),
  equal: (attribute, values) => ({ method: "equal", attribute, values: [].concat(values) }),
  limit: (n) => ({ method: "limit", values: [n] }),
  orderAsc: (attribute) => ({ method: "orderAsc", attribute }),
  orderDesc: (attribute) => ({ method: "orderDesc", attribute }),
};

export async function listDocuments(collection, queries) {
  const data = await request(collection, queries);
  return { total: data.total ?? (data.documents || []).length, documents: data.documents || [] };
}

export async function getDocument(collection, id) {
  try {
    const res = await fetch(`${BASE}/databases/${DB}/collections/${collection}/documents/${encodeURIComponent(id)}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const doc = await res.json();
    return doc && doc.$id ? doc : null;
  } catch {
    return null;
  }
}

/** Light Arabic spelling variant for catalog matching: drop diacritics/tatweel and unify hamza forms. */
export function arabicVariant(value) {
  return String(value ?? "")
    .replace(/[\u064B-\u0652\u0670\u0640\u200c\u200d\u200e\u200f]/g, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .trim();
}

/** Arabic/Latin normalisation used only for matching and ranking, never for what we return. */
export function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640\u200c\u200d\u200e\u200f]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function tokens(value) {
  return normalize(value).split(" ").filter((t) => t.length > 1);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function productUrl(doc) {
  if (doc.public_url) return doc.public_url;
  const id = doc.canonical_id ?? doc.$id;
  return `${SITE}/catalog/${id}`;
}

/** Compact, assistant-friendly product shape. Missing values stay null instead of being invented. */
export function mapMedicine(doc) {
  if (!doc) return null;
  const price = num(doc.current_price_egp);
  return {
    id: String(doc.canonical_id ?? doc.$id),
    document_id: doc.$id,
    name_en: doc.name_en || null,
    name_ar: doc.name_ar || null,
    active_ingredient: doc.scientific_name || null,
    strength: doc.strength || null,
    dosage_form: doc.dosage_form || null,
    route: doc.route || null,
    company: doc.manufacturer || null,
    company_slug: doc.company_slug || null,
    category: doc.category || null,
    drug_class: doc.drug_class || null,
    barcode: doc.barcode || null,
    price_egp: price,
    price_note: price ? "catalog price, indicative" : "no price in the catalog",
    url: productUrl(doc),
    updated_at: doc.$updatedAt || null,
  };
}

export function mapCompany(doc) {
  if (!doc) return null;
  return {
    name: doc.display_name || null,
    slug: doc.company_slug || null,
    origin: doc.origin || null,
    product_count: doc.product_count ?? null,
    active_product_count: doc.active_product_count ?? null,
    price_range_egp: doc.min_price || doc.max_price ? { min: doc.min_price ?? null, max: doc.max_price ?? null } : null,
    verification: doc.verification_status || null,
    url: doc.company_slug ? `${SITE}/companies/${doc.company_slug}` : null,
  };
}

const PLACEHOLDERS = new Set(["active ingredient", "pharmaceutical industry", "general medicine", "therapeutic category", "n a", "n/a", "unknown"]);

/** Catalog rows imported from mixed sources carry placeholder values; rank real records above them. */
function qualityPenalty(doc) {
  let penalty = 0;
  if (PLACEHOLDERS.has(normalize(doc.scientific_name))) penalty -= 12;
  if (PLACEHOLDERS.has(normalize(doc.manufacturer))) penalty -= 6;
  if (/\$|\(N\/A\)/i.test(doc.name_en || "")) penalty -= 8;
  if (PLACEHOLDERS.has(normalize(doc.category)) && PLACEHOLDERS.has(normalize(doc.drug_class))) penalty -= 4;
  return penalty;
}

function scoreRow(doc, query) {
  const q = normalize(query);
  const qTokens = tokens(query);
  const nameEn = normalize(doc.name_en);
  const nameAr = normalize(doc.name_ar);
  const inn = normalize(doc.scientific_name);
  let score = 0;
  if (nameEn === q || nameAr === q) score += 100;
  if (nameEn.startsWith(q) || nameAr.startsWith(q)) score += 60;
  if (qTokens.length && qTokens.every((t) => nameEn.includes(t) || nameAr.includes(t))) score += 40;
  if (qTokens.length && qTokens.every((t) => inn.includes(t))) score += 25;
  else if (inn.includes(q)) score += 15;
  if (num(doc.current_price_egp)) score += 5;
  if (doc.has_verified_dataset === true) score += 8;
  if (doc.is_hidden === true) score -= 50;
  return score + qualityPenalty(doc);
}

/** Brand (English + Arabic) and active-ingredient search, merged, deduped and ranked. */
export const MAX_QUERY_LENGTH = 120;
export const MAX_QUERY_TOKENS = 8;

export async function searchMedicines(query, limit = 8) {
  const text = String(query || "").trim();
  if (!text) throw Object.assign(new Error("query is required"), { code: -32602 });
  if (text.length > MAX_QUERY_LENGTH) throw Object.assign(new Error(`query must be ${MAX_QUERY_LENGTH} characters or fewer`), { code: -32602 });
  if (tokens(text).length > MAX_QUERY_TOKENS) throw Object.assign(new Error(`query must be ${MAX_QUERY_TOKENS} words or fewer`), { code: -32602 });
  const safeLimit = Math.min(Math.max(Number(limit) || 8, 1), 20);
  const perQuery = Math.min(safeLimit * 2, 20);

  if (/^\d{8,14}$/.test(text.replace(/[\s-]/g, ""))) {
    const { documents } = await listDocuments(MED, [Q.equal("barcode", text.replace(/[\s-]/g, "")), Q.limit(safeLimit)]);
    return { strategy: "barcode", rows: documents.map(mapMedicine) };
  }

  // The catalog's search clause is OR-like across words, so the full phrase can bury the real brand.
  // Query the phrase and, when it has several words, the leading word (usually the brand) as well.
  // Upstream budget: at most four catalog searches per tool call. The leading word is queried only when the
  // query has several words, and Arabic input goes out in its light-normalised spelling instead of both.
  const head = tokens(text)[0];
  const isArabic = /[\u0600-\u06FF]/.test(text);
  const pairs = [["name_en", text]];
  if (isArabic) pairs.push(["name_ar", arabicVariant(text) || text]);
  else pairs.push(["name_ar", text]);
  pairs.push(["scientific_name", text]);
  if (head && normalize(head) !== normalize(text)) pairs.push(["name_en", head]);
  const searches = pairs.map(([attribute, value]) => listDocuments(MED, [Q.search(attribute, value), Q.limit(perQuery)]));
  const settled = await Promise.allSettled(searches);
  const byId = new Map();
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const doc of result.value.documents) {
      const key = doc.$id;
      const score = scoreRow(doc, text);
      const prev = byId.get(key);
      if (!prev || score > prev.score) byId.set(key, { doc, score });
    }
  }
  // The catalog's search clause is OR-like across words ("controloc 40mg" also matches any 40mg tablet),
  // so keep only rows that contain every query token whenever such rows exist.
  const qTokens = tokens(text);
  const candidates = [...byId.values()];
  const covered = (entry) => {
    if (!qTokens.length) return true;
    const haystack = normalize(`${entry.doc.name_en} ${entry.doc.name_ar} ${entry.doc.scientific_name}`);
    return qTokens.every((t) => haystack.includes(t));
  };
  const pool = candidates.some(covered) ? candidates.filter(covered) : candidates;
  const rows = pool
    .sort((a, b) => b.score - a.score || String(a.doc.name_en).localeCompare(String(b.doc.name_en)))
    .slice(0, safeLimit)
    .map((entry) => mapMedicine(entry.doc));
  if (!rows.length && /^[a-z][a-z0-9 -]{4,}$/i.test(text)) {
    // Small brand typos ("controlok"): retry once or twice with a shorter prefix, bounded.
    const word = text.split(/\s+/)[0];
    for (const cut of [1]) {
      const stem = word.slice(0, Math.max(4, word.length - cut));
      if (stem === word) break;
      const retry = await listDocuments(MED, [Q.search("name_en", stem), Q.limit(Math.min(perQuery, 10))]).catch(() => ({ documents: [] }));
      const hits = retry.documents
        .filter((doc) => normalize(doc.name_en).startsWith(normalize(stem)))
        .map((doc) => ({ doc, score: scoreRow(doc, text) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, safeLimit)
        .map((entry) => mapMedicine(entry.doc));
      if (hits.length) {
        return { strategy: `typo-corrected (${stem})`, rows: hits, corrected: stem };
      }
    }
  }

  const failed = settled.filter((s) => s.status === "rejected").length;
  return {
    strategy: failed === settled.length ? "error" : failed ? "name+ingredient (partial)" : "name+ingredient",
    rows,
    partial: failed > 0 && failed < settled.length,
  };
}

/** Resolve one product by canonical id, document id, barcode, or exact name. */
export async function resolveMedicine(idOrName) {
  const raw = String(idOrName || "").trim();
  if (!raw) throw Object.assign(new Error("id is required"), { code: -32602 });

  if (/^med_[\w-]+$/.test(raw)) {
    const doc = await getDocument(MED, raw);
    if (doc) return doc;
  }
  if (/^\d+$/.test(raw)) {
    const { documents } = await listDocuments(MED, [Q.equal("canonical_id", raw), Q.limit(1)]);
    if (documents[0]) return documents[0];
  }
  if (/^\d{8,14}$/.test(raw)) {
    const { documents } = await listDocuments(MED, [Q.equal("barcode", raw), Q.limit(1)]);
    if (documents[0]) return documents[0];
  }
  // Name fallback must be an exact or prefix match: an unknown id must never resolve to a random product.
  const found = await searchMedicines(raw, 1);
  const candidate = found.rows[0];
  if (candidate) {
    const target = normalize(raw);
    const name = normalize(candidate.name_en);
    const nameAr = normalize(candidate.name_ar);
    if (name === target || nameAr === target || name.startsWith(target) || nameAr.startsWith(target)) {
      return await getDocument(MED, candidate.document_id);
    }
  }
  return null;
}

export async function findCompanyProfile({ slug }) {
  if (!slug) return null;
  const { documents } = await listDocuments(CO, [Q.equal("company_slug", slug), Q.limit(1)]);
  return documents[0] || null;
}

/** Directory rows that plausibly match a manufacturer string; messy catalog labels mean best-effort. */
export async function findCompanyCandidates(manufacturer, limit = 3) {
  const needle = String(manufacturer || "").trim();
  if (!needle) return [];
  const { rows } = await searchCompanies(needle, limit);
  return rows;
}

function formOf(doc) {
  const text = `${doc.name_en || ""} ${doc.dosage_form || ""} ${doc.route || ""}`.toLowerCase();
  const forms = ["tablet", "capsule", "syrup", "suspension", "injection", "suppositor", "cream", "ointment", "drops", "sachet", "spray", "inhaler", "gel"];
  return forms.find((f) => text.includes(f)) || null;
}

/** Same active-ingredient alternatives, cheapest first; same dosage form marked, not required. */
export async function findAlternatives(doc, limit = 10) {
  const inn = (doc.scientific_name || "").trim();
  if (!inn) return { ingredient: null, rows: [] };
  const exact = await listDocuments(MED, [Q.equal("scientific_name", inn), Q.limit(40)]);
  const exactIds = new Set(exact.documents.map((d) => d.$id));
  let documents = exact.documents.slice();
  let scope = "same active ingredient";
  if (documents.length < 2) {
    // Nothing else shares this exact ingredient string: widen to the leading ingredient and say so.
    const primary = inn.split(/[\/,+]|\bwith\b/i)[0].trim();
    if (primary && normalize(primary) !== normalize(inn)) {
      const loose = await listDocuments(MED, [Q.search("scientific_name", primary), Q.limit(40)]);
      documents = documents.concat(loose.documents);
      scope = `products containing ${primary}`;
    }
  }
  const form = formOf(doc);
  const seen = new Set();
  const rows = [];
  for (const candidate of documents) {
    if (!candidate || seen.has(candidate.$id)) continue;
    seen.add(candidate.$id);
    const mapped = mapMedicine(candidate);
    if (mapped.id === String(doc.canonical_id ?? doc.$id)) continue;
    mapped.same_ingredient_exact = exactIds.has(candidate.$id);
    mapped.same_dosage_form = form ? formOf(candidate) === form : null;
    rows.push(mapped);
  }
  // Order: exact same ingredient first, then the same dosage form (tablet vs syrup), then cheapest.
  rows.sort((a, b) => {
    if (a.same_ingredient_exact !== b.same_ingredient_exact) return a.same_ingredient_exact ? -1 : 1;
    const formRank = (row) => (row.same_dosage_form === true ? 0 : row.same_dosage_form === false ? 1 : 2);
    if (formRank(a) !== formRank(b)) return formRank(a) - formRank(b);
    if (a.price_egp == null && b.price_egp == null) return 0;
    if (a.price_egp == null) return 1;
    if (b.price_egp == null) return -1;
    return a.price_egp - b.price_egp;
  });
  return { ingredient: inn, scope, rows: rows.slice(0, limit), total_same_ingredient: rows.length };
}

export async function searchCompanies(query, limit = 8) {
  const text = String(query || "").trim();
  if (!text) throw Object.assign(new Error("query is required"), { code: -32602 });
  const qTokens = tokens(text);
  const head = qTokens[0];
  const pairs = [text];
  if (head && normalize(head) !== normalize(text)) pairs.push(head);
  const settled = await Promise.allSettled(pairs.map((value) => listDocuments(CO, [Q.search("display_name", value), Q.limit(20)])));
  const bySlug = new Map();
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const doc of result.value.documents) {
      const key = doc.$id;
      const name = normalize(doc.display_name);
      let score = 0;
      if (name === normalize(text)) score += 100;
      if (name.startsWith(normalize(text))) score += 50;
      if (qTokens.length && qTokens.every((t) => name.includes(t))) score += 30;
      score += Math.min(Number(doc.product_count) || 0, 200) / 20;
      const prev = bySlug.get(key);
      if (!prev || score > prev.score) bySlug.set(key, { doc, score });
    }
  }
  const candidates = [...bySlug.values()];
  const covered = (entry) => {
    if (!qTokens.length) return true;
    const haystack = normalize(entry.doc.display_name);
    return qTokens.every((t) => haystack.includes(t));
  };
  const pool = candidates.some(covered) ? candidates.filter(covered) : candidates;
  const rows = pool.sort((a, b) => b.score - a.score).slice(0, limit).map((entry) => mapCompany(entry.doc));
  return { total: rows.length, rows };
}

export { MED, CO };
