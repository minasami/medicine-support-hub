/**
 * Pure text helpers for catalog search (no network). Kept in sync in spirit with the web app's
 * apps/web/src/lib/arabic-normalize.ts, but plain JS so the MCP server stays dependency-free.
 *
 * Two forms of a query are produced:
 *  - dbForm: only "safe" cleanup (NFKC, bidi/format chars, Arabic diacritics + tatweel removed,
 *    Arabic-Indic digits -> ASCII). Letters are NOT folded, because the catalog stores raw text and
 *    Appwrite full-text search compares against that raw text.
 *  - matchForm (normalizeKey): the above + alef/hamza variants -> ا, ى -> ي, ة -> ه, hamza carriers
 *    dropped, lower-case. Used only for in-memory filtering and ranking on both sides.
 */

const BIDI_FORMAT = /[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const TASHKEEL = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;
const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXT_ARABIC_INDIC = /[\u06F0-\u06F9]/g;
const ARABIC_LETTER = /[\u0621-\u064A\u0671-\u06D3]/;
// "40 mg" -> "40mg", "5 ml" -> "5ml" so strength tokens compare the same whatever the spacing.
const UNIT_JOIN = /(\d)\s+(mg|mcg|µg|ug|g|gm|ml|iu|u|%|مجم|مج|ملجم|مل|جم)(?![\p{L}\p{N}])/giu;

/** Words that never decide a match (units, pack/form noise, filler). Used for ranking only. */
export const STOP_TOKENS = new Set([
  "mg", "ml", "mcg", "gm", "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules",
  "and", "or", "the", "of", "for", "with", "by", "co", "company", "pharma", "pharmaceuticals", "egypt", "from",
  "مجم", "مل", "اقراص", "قرص", "كبسول", "كبسولات",
]);

export function cleanForDb(input) {
  return String(input ?? "")
    .normalize("NFKC")
    .replace(BIDI_FORMAT, "")
    .replace(TASHKEEL, "")
    .replace(TATWEEL, "")
    .replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXT_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(UNIT_JOIN, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeKey(input) {
  return cleanForDb(input)
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u0624\u0626\u0621]/g, "")
    .toLowerCase();
}

/** Split into letter/number runs (Unicode aware). */
export function tokenize(text) {
  return String(text || "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export const hasArabic = (s) => ARABIC_LETTER.test(String(s || ""));
export const hasDigit = (s) => /\d/.test(String(s || ""));
const len = (s) => [...s].length;

/**
 * Parse a user query.
 *  - required: normalised tokens a row must contain (every one of them), stop words excluded.
 *  - optional: stop-word tokens (form/unit words), used as ranking boosts.
 *  - dbTokens: raw (dbForm) tokens that are safe to AND together in one Appwrite full-text query
 *    (>= 3 chars, not stop words, in the attribute's script).
 *  - brand: the first alphabetic required token, used for prefix ranking and typo fallback.
 */
export function parseQuery(query) {
  const db = cleanForDb(query);
  const arabic = hasArabic(db);
  const rawTokens = tokenize(db);
  const required = [];
  const optional = [];
  const dbTokens = [];
  for (const raw of rawTokens) {
    const key = normalizeKey(raw);
    if (!key) continue;
    if (STOP_TOKENS.has(key)) {
      optional.push(key);
      continue;
    }
    if (required.includes(key)) continue;
    required.push(key);
    const scriptOk = arabic ? hasArabic(raw) && !hasDigit(raw) : !hasArabic(raw);
    if (scriptOk && len(raw) >= 3 && dbTokens.length < 4) dbTokens.push(arabic ? raw : raw.toLowerCase());
  }
  const brand = required.find((t) => !hasDigit(t) && len(t) >= 3) || null;
  return { db, key: normalizeKey(db), arabic, required, optional, dbTokens, brand };
}

/** Optimal-string-alignment edit distance (Levenshtein + adjacent transposition), early exit at max. */
export function editDistance(a, b, max = Infinity) {
  const s = [...a];
  const t = [...b];
  if (Math.abs(s.length - t.length) > max) return max + 1;
  const d = Array.from({ length: s.length + 1 }, (_, i) => [i, ...Array(t.length).fill(0)]);
  for (let j = 1; j <= t.length; j++) d[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[s.length][t.length];
}

/** Typo budget by token length: short brands get 1 edit, 6+ letters get 2. */
export function typoBudget(token) {
  const n = len(token || "");
  if (n < 4) return 0;
  if (n < 6) return 1;
  return 2;
}

// Egyptian sound-alike folding + long-vowel skeleton (typo candidates only, never display).
const SOUND_MAP = { "ث": "س", "ص": "س", "ذ": "ز", "ظ": "ز", "ض": "د", "ط": "ت", "ق": "ك", "غ": "ج", "چ": "ج", "گ": "ج", "پ": "ب", "ڤ": "ف" };
const ARTICLE = /^(?:بال|وال|فال|كال|ال|لل)(?=[\u0600-\u06FF]{3,}$)/;
export function arabicSkeleton(token) {
  const s = normalizeKey(token).replace(/[ثصذظضطقغچگپڤ]/g, (c) => SOUND_MAP[c] || c).replace(ARTICLE, "");
  if (!hasArabic(s) || len(s) < 3) return s;
  return s[0] + s.slice(1).replace(/[اوي]/g, "").replace(/ه$/, "");
}

function rowWords(row) {
  return tokenize(normalizeKey([row.name_en, row.name_ar].join(" ")));
}

function rowHayWords(row) {
  return tokenize(normalizeKey([row.name_en, row.name_ar, row.scientific_name, row.strength, row.dosage_form, row.manufacturer].join(" ")));
}

/** A token matches a row when some word of the row starts with it ("40" matches "40mg", "pan" matches "panadol"). */
export function tokenInRow(token, words) {
  return words.some((w) => w === token || w.startsWith(token));
}

/**
 * Keep rows that contain every required token. `brandOverride` lets the typo fallback accept a
 * near-miss of the brand (within the edit budget) instead of an exact prefix.
 */
export function filterRows(rows, parsed, { fuzzyBrand = null } = {}) {
  return rows.filter((row) => {
    const hay = rowHayWords(row);
    return parsed.required.every((tok) => {
      if (fuzzyBrand && tok === parsed.brand) return brandDistance(fuzzyBrand, row) <= typoBudget(fuzzyBrand);
      return tokenInRow(tok, hay);
    });
  });
}

/** Smallest edit distance between `brand` and any name word (or the name word's same-length prefix). */
export function brandDistance(brand, row) {
  const budget = typoBudget(brand);
  let best = budget + 1;
  for (const w of rowWords(row)) {
    if (w.startsWith(brand)) return 0;
    const whole = editDistance(brand, w, budget);
    const prefix = len(w) > len(brand) ? editDistance(brand, [...w].slice(0, len(brand)).join(""), budget) : whole;
    best = Math.min(best, whole, prefix);
    if (best === 0) return 0;
  }
  return best;
}

/**
 * Rank rows: exact brand as the first name word, then brand prefix of the first word, then brand
 * anywhere, then near-misses by edit distance; optional (form/unit) tokens and a full-query prefix
 * add small boosts. Ties keep catalog order (stable sort) so single-brand results don't reshuffle.
 */
export function rankRows(rows, parsed, { fuzzyBrand = null } = {}) {
  const brand = fuzzyBrand || parsed.brand;
  const scored = rows.map((row, idx) => {
    const words = rowWords(row);
    const hay = rowHayWords(row);
    let score = 0;
    if (brand) {
      const first = words[0] || "";
      if (first === brand) score += 100;
      else if (first.startsWith(brand)) score += 80;
      else if (words.includes(brand)) score += 60;
      else if (words.some((w) => w.startsWith(brand))) score += 50;
      else score += Math.max(0, 40 - 10 * brandDistance(brand, row));
    }
    for (const tok of parsed.required) if (tok !== parsed.brand && tokenInRow(tok, hay)) score += 5;
    for (const tok of parsed.optional) if (tokenInRow(tok, hay)) score += 2;
    if (parsed.key && normalizeKey(row.name_en).startsWith(parsed.key)) score += 10;
    return { row, idx, score };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map((s) => s.row);
}

/** Closest known brand (POPULAR / nickname list) within the typo budget, or null. */
export function closestKnownBrand(token, brands) {
  if (!token) return null;
  const key = normalizeKey(token);
  const arabic = hasArabic(key);
  let best = null;
  for (const b of brands) {
    const candidates = arabic ? [b.name_ar] : [b.name_en];
    for (const c of candidates) {
      if (!c) continue;
      const ck = normalizeKey(c);
      let dist;
      if (arabic && arabicSkeleton(ck) === arabicSkeleton(key)) dist = ck === key ? 0 : 1;
      else dist = editDistance(key, ck, typoBudget(key));
      if (dist <= typoBudget(key) && (!best || dist < best.dist)) best = { brand: b, dist };
    }
  }
  return best;
}
