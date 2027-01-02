/**
 * Indexed search over the signed on-device catalog (runs inside the catalog Web Worker).
 *
 * The previous implementation mapped all ~86k rows, re-normalized every field and ran
 * Levenshtein fuzzy scoring against every non-matching row, for every query variant, on every
 * keystroke, on the main thread. Here the normalized search keys are computed once per catalog
 * version (and cached in IndexedDB by the worker), matching is a single pass over precomputed
 * strings (or a token-prefix index for 1-2 letter queries), fuzzy matching only runs against the
 * unique token vocabulary when exact matching finds few rows, and ordered results are cached so
 * infinite-scroll pages are O(page).
 */
import type { CatalogRow } from "./local-catalog";
import type { MedicineListItem, MedicinePageFilters, MedicineSort } from "./medicines-appwrite-page";
import { normalizeSearchKey, hasArabicScript, arabicSoundToken, arabicSkeletonToken, latinSoundToken } from "./arabic-normalize";
import { splitFormWords, nameHasForm } from "./form-words";
import type { AliasLookup } from "./search-aliases/aliases";
import { expandSearchQuery, EXPAND_MAX } from "./expand-search-query";
import { rankMedicineResults } from "./rank-medicine-results";
import { hasActiveFilters, medicineMatchesFilters, type FilterableMedicine } from "./encyclopedia-filters";
import { levenshteinRaw } from "./fuzzy-search";
import { normalizeCompanyName } from "./search-engine";
import { BrandMatcher } from "./brand-matcher";

export const SEARCH_KEYS_SCHEMA = 2; // 2: placeholder ingredients dropped, brand-family ingredient hints
/** Normalized per-row keys. Fields are separated by "\n", which normalization never emits. */
export type CatalogSearchKeys = { schema: number; version: string; hay: string[]; nameEn: string[]; nameAr: string[]; ingr: string[] };

const SEARCH_FIELDS = ["name_en", "name_ar", "scientific_name", "manufacturer", "barcode"] as const;
const SEARCH_STOP = new Set([
  "mg", "ml", "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule",
  "and", "or", "the", "of", "for", "with", "by", "co", "company",
  "pharma", "pharmaceuticals", "egypt", "from",
]);
const WORD_SPLIT = /[^\p{L}\p{N}]+/u;
/** Only this many best matches are re-ranked with the (expensive) fine-grained ranker. */
export const RANK_WINDOW = 60;
const FUZZY_MIN_EXACT = 12;
const RESULT_CACHE_SIZE = 8;
const ALIAS_TOP = 2;

/** Source placeholders that are not an active ingredient (8.5k rows say literally "Active Ingredient"). */
export function isPlaceholderIngredient(value: unknown): boolean {
  const v = String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return !v || v === "active ingredient" || v === "active ingredients" || v === "n/a" || v === "na" || v === "-" ||
    v === "none" || v === "null" || v === "unknown";
}
// Ingredient words too generic to identify a drug.
const INGREDIENT_STOP = new Set(["acid", "sodium", "potassium", "calcium", "hydrochloride", "hcl", "magnesium",
  "vitamin", "extract", "oil", "water", "base", "free", "anhydrous", "monohydrate", "dihydrate", "trihydrate",
  "citrate", "sulphate", "sulfate", "phosphate", "acetate", "maleate", "succinate", "tartrate", "fumarate", "besylate",
  // cosmetic / supplement words: not a drug identity
  "formula", "protection", "aloe", "vera", "zinc", "carbonate", "collagen", "gelatin", "hydrolysate", "panthenol",
  "complex", "minerals", "vitamins", "glycerin", "hyaluronic", "coconut", "caffeine", "menthol", "biotin", "probiotic",
  "protein", "whey", "lactose", "milk", "herbal", "natural", "cream", "lotion", "fragrance", "perfume", "spf", "sun"]);
// Brand stems that are product-type words, not brands.
const STEM_STOP = new Set(["anti", "active", "blue", "red", "green", "white", "black", "gold", "vitamin", "omega", "baby", "sun", "hair", "cream", "gel", "oral", "nasal", "eye", "ear",
  "multi", "super", "natural", "herbal", "kids", "adult", "plus", "forte", "extra", "new", "care", "medical",
  "syrup", "drops", "spray", "lotion", "shampoo", "soap", "wash", "serum", "mask", "tea", "milk", "formula"]);
const brandStem = (nameEn: string) => {
  const first = normalizeSearchKey(nameEn).split(WORD_SPLIT)[0] || "";
  return /^[a-z]{4,}$/.test(first) && !STEM_STOP.has(first) ? first : "";
};
const ingredientTokens = (sci: string) =>
  normalizeSearchKey(sci).split(WORD_SPLIT).filter(t => t.length >= 4 && /^[a-z]+$/.test(t) && !INGREDIENT_STOP.has(t));

/**
 * Search-only hints for rows whose ingredient is missing: the ingredient words shared by >= 80% of the
 * rows of the same brand family (first word of name_en) that do list one, from >= 2 such rows.
 * E.g. most PANADOL rows list PARACETAMOL, so "باراسيتامول"/"paracetamol" also finds PANADOL rows
 * without an ingredient. Never displayed; only appended to the haystack.
 */
const NON_DRUG = new Set(["cosmetic", "fragrance"]);
export function brandIngredientHints(rows: CatalogRow[]): Map<number, string> {
  const fam = new Map<string, { n: number; df: Map<string, number> }>();
  for (const row of rows) {
    if (isPlaceholderIngredient(row.scientific_name) || NON_DRUG.has(String(row.product_type || ""))) continue;
    const stem = brandStem(String(row.name_en || ""));
    if (!stem) continue;
    const f = fam.get(stem) || { n: 0, df: new Map() };
    f.n++;
    for (const t of new Set(ingredientTokens(String(row.scientific_name)))) f.df.set(t, (f.df.get(t) || 0) + 1);
    fam.set(stem, f);
  }
  const shared = new Map<string, string>();
  for (const [stem, f] of fam) {
    if (f.n < 2) continue;
    const toks = [...f.df].filter(([, c]) => c >= 0.8 * f.n).map(([t]) => t).sort();
    if (toks.length) shared.set(stem, toks.join(" "));
  }
  const out = new Map<number, string>();
  rows.forEach((row, i) => {
    if (!isPlaceholderIngredient(row.scientific_name) || NON_DRUG.has(String(row.product_type || ""))) return;
    const hint = shared.get(brandStem(String(row.name_en || "")));
    if (hint) out.set(i, hint);
  });
  return out;
}

export function computeSearchKeys(rows: CatalogRow[], version: string): CatalogSearchKeys {
  const hints = brandIngredientHints(rows);
  const hay = new Array<string>(rows.length);
  const nameEn = new Array<string>(rows.length);
  const nameAr = new Array<string>(rows.length);
  const ingr = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const parts: string[] = [];
    for (const field of SEARCH_FIELDS) {
      const value = row[field];
      if (value == null || value === "") continue;
      if (field === "scientific_name" && isPlaceholderIngredient(value)) continue;
      const key = normalizeSearchKey(String(value));
      if (key) parts.push(key);
      if (field === "name_en") nameEn[i] = key;
      else if (field === "name_ar") nameAr[i] = key;
      else if (field === "scientific_name") ingr[i] = key;
    }
    nameEn[i] = nameEn[i] || "";
    nameAr[i] = nameAr[i] || "";
    const hint = hints.get(i);
    if (hint) { parts.push(hint); ingr[i] = hint; }
    ingr[i] = ingr[i] || "";
    hay[i] = parts.join("\n");
  }
  return { schema: SEARCH_KEYS_SCHEMA, version, hay, nameEn, nameAr, ingr };
}

export function isUsableSearchKeys(keys: unknown, version: string, rowCount: number): keys is CatalogSearchKeys {
  const k = keys as CatalogSearchKeys | null;
  return Boolean(k && k.schema === SEARCH_KEYS_SCHEMA && k.version === version && Array.isArray(k.hay) &&
    k.hay.length === rowCount && Array.isArray(k.nameEn) && k.nameEn.length === rowCount &&
    Array.isArray(k.nameAr) && k.nameAr.length === rowCount && Array.isArray(k.ingr) && k.ingr.length === rowCount);
}

/** Same shape the UI used to get from mapDoc() for local rows. */
export function catalogRowToListItem(row: CatalogRow): MedicineListItem {
  const s = (key: string) => (row[key] == null || row[key] === "" ? null : String(row[key]));
  const n = (key: string) => (row[key] != null && row[key] !== "" && Number.isFinite(Number(row[key])) ? Number(row[key]) : null);
  return {
    canonical_id: row.canonical_id,
    name_en: s("name_en"), name_ar: s("name_ar"), scientific_name: s("scientific_name"),
    manufacturer: s("manufacturer"), category: s("category"), dosage_form: s("dosage_form"),
    strength: s("strength"), drug_class: s("drug_class"), route: s("route"), product_type: s("product_type"),
    current_price_egp: n("current_price_egp"), image_url: s("image_url"), public_url: s("public_url"),
    has_verified_dataset: Boolean(row.has_verified_dataset ?? true), id_source: row.id_source,
    barcode: s("barcode"), code: s("code"), is_medcare_toll: Boolean(row.is_medcare_toll),
    toll_manufacturer: s("toll_manufacturer"), search_score: n("search_score"),
    search_count_30d: n("search_count_30d"), completeness_score: n("completeness_score"),
    description: s("description"), ingredients: s("ingredients"), is_hidden: false,
    merged_into_id: null, merged_into_canonical_id: null,
  };
}

function splitTokens(normalized: string): string[] {
  return normalized.split(WORD_SPLIT).filter(t => t.length >= 2 && !SEARCH_STOP.has(t));
}
/** True when `word` occurs in `hay` as a whole word. */
function hasWholeWord(hay: string, word: string): boolean {
  let from = 0;
  for (;;) {
    const at = hay.indexOf(word, from);
    if (at < 0) return false;
    const end = at + word.length;
    if ((at === 0 || WORD_SPLIT.test(hay[at - 1])) && (end === hay.length || WORD_SPLIT.test(hay[end]))) return true;
    from = at + 1;
  }
}
/** True when `token` starts a word in `hay` (word = run of letters/digits). */
function hasWordPrefix(hay: string, token: string): boolean {
  let from = 0;
  for (;;) {
    const at = hay.indexOf(token, from);
    if (at < 0) return false;
    if (at === 0 || WORD_SPLIT.test(hay[at - 1])) return true;
    from = at + 1;
  }
}

/**
 * Optimal string alignment distance (Levenshtein plus adjacent transpositions).
 * Typing on a phone and handwriting both swap neighbouring letters constantly: "gaelna" for GALENA is
 * one swap, but two plain insert/delete edits, which the old plain-Levenshtein budget rejected.
 */
export function osaDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  // Three rolling rows (i-2, i-1, i) keep this allocation-free per token: the fuzzy stage compares a
  // query word against tens of thousands of vocabulary tokens on every keystroke.
  let prev2 = new Array<number>(n + 1).fill(0);
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      curr[j] = v;
    }
    const swap = prev2; prev2 = prev; prev = curr; curr = swap;
  }
  return prev[n];
}

type Predicate = { tokens: Array<{ t: string; prefix: boolean }> } | { sub: string; prefix: boolean };

export type SearchRequest = {
  term: string;
  filters?: MedicinePageFilters;
  limit: number;
  cursorAfter?: string | null;
  offset?: number;
};
export type SearchResponse = {
  items: MedicineListItem[];
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
  version: string;
  dataAsOf: string | null;
  tookMs: number;
};

export class CatalogSearchIndex {
  readonly version: string;
  readonly dataAsOf: string | null;
  readonly rows: CatalogRow[];
  readonly keys: CatalogSearchKeys;
  private byId = new Map<number, number>();
  private vocab: string[] | null = null;
  private postings: Uint32Array[] | null = null;
  private soundIndex: Map<string, number[]> | null = null;
  private aliasLookup: AliasLookup | null = null;
  private ingrIndex: { exact: Map<string, number[]>; token: Map<string, number[]> } | null = null;
  private brandMatcher: BrandMatcher | null = null;

  /** Pharmacist-approved aliases (whole query → brand name prefixes). Pass null to disable. */
  setAliases(lookup: AliasLookup | null) {
    this.aliasLookup = lookup;
    this.cache.clear();
  }
  private sortOrders = new Map<string, Int32Array>();
  private cache = new Map<string, Int32Array>();
  private companyKeys: Array<[string, string]> | null = null;

  constructor(snapshot: { version: string; dataAsOf: string | null; medicines: CatalogRow[] }, keys?: CatalogSearchKeys | null) {
    this.version = snapshot.version;
    this.dataAsOf = snapshot.dataAsOf;
    this.rows = snapshot.medicines;
    this.keys = keys && isUsableSearchKeys(keys, snapshot.version, snapshot.medicines.length)
      ? keys : computeSearchKeys(snapshot.medicines, snapshot.version);
    for (let i = 0; i < this.rows.length; i++) this.byId.set(this.rows[i].canonical_id, i);
  }

  get size() { return this.rows.length; }

  getRow(canonicalId: number): CatalogRow | null {
    const i = this.byId.get(Number(canonicalId));
    return i == null ? null : this.rows[i];
  }
  getItem(canonicalId: number): MedicineListItem | null {
    const row = this.getRow(canonicalId);
    return row ? catalogRowToListItem(row) : null;
  }

  /**
   * Rows keyed by their real active ingredient (`scientific_name`), built once on first need.
   * Brand-family hints are deliberately excluded: they are guesses shared by a brand, and a guess must
   * never outrank a row that actually lists the ingredient.
   */
  private ensureIngrIndex() {
    if (this.ingrIndex) return this.ingrIndex;
    const exact = new Map<string, number[]>();
    const token = new Map<string, number[]>();
    for (let i = 0; i < this.rows.length; i++) {
      const sci = this.rows[i].scientific_name;
      if (sci == null || sci === "" || isPlaceholderIngredient(sci)) continue;
      const key = normalizeSearchKey(String(sci));
      if (!key) continue;
      const at = exact.get(key);
      if (at) at.push(i); else exact.set(key, [i]);
      const seen = new Set<string>();
      for (const t of key.split(WORD_SPLIT)) {
        if (t.length < 4 || seen.has(t)) continue;
        seen.add(t);
        const list = token.get(t);
        if (list) list.push(i); else token.set(t, [i]);
      }
    }
    this.ingrIndex = { exact, token };
    return this.ingrIndex;
  }

  /**
   * Rows whose active ingredient is what was typed: the exact ingredient string, or every query word
   * being an ingredient word that the row's ingredient contains. Empty when the query is not an
   * ingredient at all (a brand name), so brand ranking is untouched.
   */
  private ingredientRowsFor(primary: string): Set<number> {
    const out = new Set<number>();
    if (!primary) return out;
    const { exact, token } = this.ensureIngrIndex();
    const direct = exact.get(primary);
    if (direct) { for (const i of direct) out.add(i); return out; }
    const words = primary.split(WORD_SPLIT).filter(t => t.length >= 4 && !/^\d+$/.test(t));
    if (!words.length) return out;
    const lists: number[][] = [];
    for (const w of words) {
      const list = token.get(w);
      if (!list) return out;
      lists.push(list);
    }
    lists.sort((a, b) => a.length - b.length);
    const [first, ...rest] = lists;
    const sets = rest.map(l => new Set(l));
    for (const i of first) if (sets.every(s => s.has(i))) out.add(i);
    return out;
  }

  /** Sorted unique word tokens with posting lists; built once, on first need. */
  private ensureVocab() {
    if (this.vocab && this.postings) return;
    const map = new Map<string, number[]>();
    const hay = this.keys.hay;
    for (let i = 0; i < hay.length; i++) {
      const seen = new Set<string>();
      for (const tok of hay[i].split(WORD_SPLIT)) {
        if (!tok || seen.has(tok)) continue;
        seen.add(tok);
        const list = map.get(tok);
        if (list) list.push(i); else map.set(tok, [i]);
      }
    }
    const vocab = [...map.keys()].sort();
    this.vocab = vocab;
    this.postings = vocab.map(tok => Uint32Array.from(map.get(tok)!));
  }
  /** Arabic vocabulary tokens grouped by sound-alike key and by long-vowel skeleton ("s:"/"k:" prefixed). */
  private ensureSoundIndex() {
    if (this.soundIndex) return this.soundIndex;
    this.ensureVocab();
    const idx = new Map<string, number[]>();
    const add = (k: string, v: number) => { const l = idx.get(k); if (l) l.push(v); else idx.set(k, [v]); };
    this.vocab!.forEach((tok, v) => {
      if (tok.length < 3 || !hasArabicScript(tok)) return;
      add("s:" + arabicSoundToken(tok), v);
      const sk = arabicSkeletonToken(tok);
      if (sk.length >= 4) add("k:" + sk, v);
    });
    this.vocab!.forEach((tok, v) => {
      if (tok.length < 4 || !/^[a-z]+$/.test(tok)) return;
      const ls = latinSoundToken(tok);
      if (ls.length >= 4) add("l:" + ls, v);
    });
    this.soundIndex = idx;
    return idx;
  }
  /**
   * Catalogue-constrained brand matcher, built once on the first query that exact and fuzzy matching
   * could not answer. Spelling tolerance beyond one edit belongs here, not in the per-keystroke path:
   * a wrong medicine is worse than no result, so this abstains when two brands are equally close.
   */
  private ensureBrandMatcher(): BrandMatcher {
    if (!this.brandMatcher) this.brandMatcher = new BrandMatcher({ version: this.version, medicines: this.rows });
    return this.brandMatcher;
  }

  /** Rows having a word that starts with `prefix` (binary search over the sorted vocabulary). */
  private prefixRows(prefix: string, mark: Uint8Array) {
    this.ensureVocab();
    const vocab = this.vocab!;
    let lo = 0, hi = vocab.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (vocab[mid] < prefix) lo = mid + 1; else hi = mid; }
    for (let v = lo; v < vocab.length && vocab[v].startsWith(prefix); v++) {
      for (const i of this.postings![v]) mark[i] = 1;
    }
  }

  private predicates(term: string): { preds: Predicate[]; primary: string; probes: string[]; aliasTargets: string[] } {
    const aliasTargets = this.aliasLookup ? this.aliasLookup(normalizeSearchKey(term)) : [];
    const variants = [...expandSearchQuery(term, EXPAND_MAX), ...aliasTargets];
    const preds: Predicate[] = [];
    const seen = new Set<string>();
    const primary = normalizeSearchKey(term);
    const barcodeLike = /^\d{6,}$/.test(primary.replace(/\s+/g, ""));
    for (const variant of variants) {
      const qn = normalizeSearchKey(variant);
      if (!qn || seen.has(qn)) continue;
      // Truncated prefix probes of a barcode would match every product of that manufacturer.
      if (barcodeLike && qn !== primary && primary.startsWith(qn)) continue;
      // Truncated prefix probes of an Arabic word ("فلتارين" → "فلتار") match hundreds of unrelated rows;
      // Arabic typos are handled by the vocabulary fuzzy stage instead.
      if (qn !== primary && !primary.includes(" ") && hasArabicScript(primary) && primary.startsWith(qn)) continue;
      seen.add(qn);
      const tokens = splitTokens(qn);
      if (tokens.length >= 2) preds.push({ tokens: tokens.map(t => ({ t, prefix: t.length <= 3 })) });
      preds.push({ sub: qn, prefix: qn.length <= 2 });
    }
    // Single-word probes (the term and its spelling/transliteration variants) for ingredient ranking.
    const probes = [...seen].filter(k => k.length >= 4 && !k.includes(" ") && !(k !== primary && primary.startsWith(k)));
    return { preds, primary, probes, aliasTargets };
  }

  /** Row indices matching the text term (unordered), plus which ones only matched by fuzziness. */
  private match(term: string): { hits: number[]; fuzzy: Set<number>; strongFuzzy: Set<number>; primary: string; probes: string[]; aliasTargets: string[]; ingredientRows: Set<number> } {
    const { preds, primary, probes, aliasTargets } = this.predicates(term);
    const ingredientRows = this.ingredientRowsFor(primary);
    const hay = this.keys.hay;
    const n = hay.length;
    const mark = new Uint8Array(n);
    const scan: Predicate[] = [];
    for (const p of preds) {
      if ("sub" in p && p.prefix && !p.sub.includes(" ")) this.prefixRows(p.sub, mark);
      else scan.push(p);
    }
    if (scan.length) {
      for (let i = 0; i < n; i++) {
        if (mark[i]) continue;
        const h = hay[i];
        for (const p of scan) {
          if ("sub" in p) {
            if (p.prefix ? hasWordPrefix(h, p.sub) : h.includes(p.sub)) { mark[i] = 1; break; }
          } else if (p.tokens.every(({ t, prefix }) => (prefix ? hasWordPrefix(h, t) : h.includes(t)))) {
            mark[i] = 1; break;
          }
        }
      }
    }
    const hits: number[] = [];
    for (let i = 0; i < n; i++) if (mark[i]) hits.push(i);
    const fuzzy = new Set<number>();
    const strongFuzzy = new Set<number>();
    const qTokens = primary.split(WORD_SPLIT).filter(t => t.length >= 4 && !/^\d+$/.test(t));
    // Gate typo tolerance on hit QUALITY, not count: substring/prefix hits such as "بندولين" for "بندول"
    // must not suppress the fuzzy stage. A strong hit has every query word as a whole word.
    let strong = 0;
    if (qTokens.length) {
      const words = primary.split(WORD_SPLIT).filter(Boolean);
      for (const i of hits) {
        if (words.every(w => hasWholeWord(hay[i], w)) && ++strong >= FUZZY_MIN_EXACT) break;
      }
    }
    if (strong < FUZZY_MIN_EXACT && qTokens.length) {
      // Compare against the unique vocabulary (tens of thousands of short tokens), never every row.
      // Per row and query token: 1 = weak (edit distance / typing prefix), 2 = strong (whole-word
      // 1-edit typo for words >= 5 letters, or Arabic sound-alike / long-vowel-skeleton equality).
      this.ensureVocab();
      const vocab = this.vocab!;
      const sound = this.ensureSoundIndex();
      const perToken: Uint8Array[] = qTokens.map(q => {
        const rowsFor = new Uint8Array(n);
        const mark2 = (v: number, level: number) => { for (const i of this.postings![v]) if (rowsFor[i] < level) rowsFor[i] = level; };
        const threshold = q.length <= 4 ? 0.75 : q.length <= 6 ? 0.78 : 0.7;
        const baseEdits = Math.floor(q.length * (1 - threshold) + 1e-9);
        // Candidates are collected first and marked afterwards, so the safety rule below can see them all.
        const base: Array<{ v: number; strong: boolean }> = [];
        const extra: number[] = [];
        for (let v = 0; v < vocab.length; v++) {
          const tok = vocab[v];
          if (tok.length < 3) continue;
          // Prefix of a longer word (typing in progress) with one typo, or whole-word typo.
          const cand = tok.length > q.length + baseEdits + 1 ? tok.slice(0, q.length) : tok;
          const budget = baseEdits + (q.length >= 6 && cand[0] === q[0] ? 1 : 0);
          if (Math.abs(cand.length - q.length) > budget) continue;
          // Transpositions only matter when the word still starts with the same letter, so the plain
          // (cheaper) distance covers the rest.
          const d = cand[0] === q[0] ? osaDistance(q, cand) : levenshteinRaw(q, cand);
          if (d > budget) continue;
          if (d <= baseEdits) {
            if (1 - d / Math.max(q.length, cand.length) < threshold) continue;
            base.push({ v, strong: cand === tok && d <= 1 && q.length >= 5 });
          } else {
            extra.push(v);
          }
        }
        for (const c of base) mark2(c.v, c.strong ? 2 : 1);
        // A word reachable only through the extra edit ("slieva" → SLEEVAR, "atilne" → ARTILANE) is
        // used when it is the single such word and nothing closer matched. Two equally close words mean
        // the drug is ambiguous, and guessing would show the wrong medicine, so neither is marked.
        if (!base.length && extra.length === 1) mark2(extra[0], 1);
        if (/^[a-z]+$/.test(q)) {
          // English/Arabizi sound-alike ("bandol" → PANADOL): same skeleton AND a bounded edit distance.
          const ls = latinSoundToken(q);
          const maxD = Math.max(2, Math.floor(q.length * 0.34));
          if (ls.length >= 4) for (const v of sound.get("l:" + ls) || []) {
            if (levenshteinRaw(q, vocab[v]) <= maxD) mark2(v, 2);
          }
        }
        if (hasArabicScript(q)) {
          for (const v of sound.get("s:" + arabicSoundToken(q)) || []) mark2(v, 2);
          const sk = arabicSkeletonToken(q);
          // Skeletons of 3 letters collide too often (ميلجه vs ملغي "cancelled"), so they need >= 4.
          if (sk.length >= 4) for (const v of sound.get("k:" + sk) || []) mark2(v, 2);
        }
        return rowsFor;
      });
      for (let i = 0; i < n; i++) {
        if (mark[i]) continue;
        if (perToken.every(r => r[i])) {
          hits.push(i); fuzzy.add(i);
          if (perToken.every(r => r[i] === 2)) strongFuzzy.add(i);
        }
      }
    }
    // Miss path: nothing exact and no strong typo match, so ask the brand matcher once. Its rows join the
    // results as typo-strength hits; a correct spelling never reaches this branch.
    if (strong < FUZZY_MIN_EXACT && hits.length === 0) {
      const guess = this.ensureBrandMatcher().match(term);
      if (guess.answer) {
        for (const i of guess.answer.fam.rows) {
          if (mark[i]) continue;
          mark[i] = 1;
          hits.push(i);
          fuzzy.add(i);
          if (guess.answer.score >= 0.9) strongFuzzy.add(i);
        }
      }
    }
    return { hits, fuzzy, strongFuzzy, primary, probes, aliasTargets, ingredientRows };
  }

  /**
   * 0 = exact name … 6 = weak fuzzy only. A strong typo match (whole word one edit away, or the same
   * Arabic sound-alike/skeleton key) ranks just below names that start with the query (tier 1.5),
   * never above an exact name or a whole-word prefix.
   */
  private tier(i: number, q: string, fuzzy: Set<number>, strongFuzzy?: Set<number>, probes: string[] = [], aliasTargets: string[] = [], ingredientRows?: Set<number>): number {
    // Single-word queries only: for "كيتوفان حقن" rows matching both words exactly must win.
    if (strongFuzzy?.has(i)) return q.includes(" ") ? 5.5 : 1.5;
    if (fuzzy.has(i)) return 6;
    const en = this.keys.nameEn[i];
    const ar = this.keys.nameAr[i];
    if (!q) return 5;
    if (en === q || ar === q) return 0;
    // Approved alias ("باراسيتامول" → PANADOL): pharmacist-curated, so the brand ranks right after exact names.
    for (const a of aliasTargets) {
      if (en.startsWith(a) && (en.length === a.length || WORD_SPLIT.test(en[a.length]))) return 0.5;
    }
    if (en.startsWith(q) || ar.startsWith(q)) {
      // Whole-word prefix ("panadol" in "panadol extra") stays tier 1. A partial-word prefix of a
      // query of >= 5 letters ("بندول" in "بندولين") ranks just after whole-word typo matches (1.5), so the
      // common Egyptian spelling "بندول" shows PANADOL (بنادول) before PENDULINE (بندولين).
      const boundary = (s: string) => s.startsWith(q) && (s.length === q.length || WORD_SPLIT.test(s[q.length]));
      return boundary(en) || boundary(ar) || q.length < 5 ? 1 : 1.6;
    }
    if (en.includes(" " + q) || ar.includes(" " + q)) return 2;
    if (en.includes(q) || ar.includes(q)) return 3;
    // Typed active ingredient ("ibuprofen paracetamol", "oseltamivir"): a product that actually lists
    // it ranks above products that only matched through a token combination or a brand-family hint.
    // Rows whose NAME matches keep their name tier above this.
    if (ingredientRows?.has(i)) return 1.2;
    // Generic → brand: the query (or its transliteration, "باراسيتامول" → "paracetamol") is a whole word of
    // the active ingredient. Ranks after products whose NAME has the word, before plain substring matches.
    const ing = this.keys.ingr[i];
    if (ing && probes.some(p => hasWholeWord(ing, p))) return 2.5;
    if (this.keys.hay[i].includes(q)) return 4;
    return 5; // matched through a variant (alias/transliteration) or token combination
  }

  private sortOrder(sort: MedicineSort): Int32Array {
    const cached = this.sortOrders.get(sort);
    if (cached) return cached;
    const idx = Array.from({ length: this.rows.length }, (_, i) => i);
    const rows = this.rows;
    if (sort === "name") {
      const collator = new Intl.Collator(undefined, { sensitivity: "base" });
      idx.sort((a, b) => collator.compare(String(rows[a].name_en || ""), String(rows[b].name_en || "")) ||
        rows[a].canonical_id - rows[b].canonical_id);
    } else {
      const field = sort === "trending" ? "search_count_30d" : sort === "completeness" ? "completeness_score" : "search_score";
      idx.sort((a, b) => Number(rows[b][field] || 0) - Number(rows[a][field] || 0) || rows[a].canonical_id - rows[b].canonical_id);
    }
    // rank[i] = position of row i in this order
    const rank = new Int32Array(idx.length);
    idx.forEach((rowIndex, pos) => { rank[rowIndex] = pos; });
    this.sortOrders.set(sort, rank);
    return rank;
  }

  /** Full ordered result (row indices) for a query; cached per query/filters/sort. */
  ordered(term: string, filters: MedicinePageFilters = {}): Int32Array {
    const sort: MedicineSort = filters.sort || "search_score";
    const { query: _q, searchAttr: _a, includeHidden: _h, sort: _s, ...rest } = filters;
    const key = JSON.stringify([term, sort, rest]);
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit; }
    const rank = this.sortOrder(sort);
    const useFilters = hasActiveFilters(rest);
    let result: number[];
    if (!term) {
      result = [];
      for (let i = 0; i < this.rows.length; i++) {
        if (!useFilters || medicineMatchesFilters(this.rows[i] as FilterableMedicine, rest)) result.push(i);
      }
      result.sort((a, b) => rank[a] - rank[b]);
    } else {
      // Dosage-form / audience words are optional: match on the rest, boost rows of that form.
      const { core, groups } = splitFormWords(normalizeSearchKey(term));
      const matchTerm = groups.length ? core : term;
      const { hits, fuzzy, strongFuzzy, primary, probes, aliasTargets, ingredientRows } = this.match(matchTerm);
      const filtered = useFilters ? hits.filter(i => medicineMatchesFilters(this.rows[i] as FilterableMedicine, rest)) : hits;
      if (sort === "search_score") {
        const tiers = new Map<number, number>();
        for (const i of filtered) {
          const t = this.tier(i, primary, fuzzy, strongFuzzy, probes, aliasTargets, ingredientRows);
          // Within its tier only (never across tiers): rows whose name has the requested form first.
          const formBoost = groups.length && (nameHasForm(this.keys.nameEn[i], groups) || nameHasForm(this.keys.nameAr[i], groups));
          tiers.set(i, formBoost ? t - 0.001 : t);
        }
        const nameLen = (i: number) => (this.keys.nameEn[i] || this.keys.nameAr[i]).length;
        // Alias boost is capped at ALIAS_TOP rows per target brand (most popular, shortest name first),
        // so "paracetamol" still shows generic PARACETAMOL products in the top 10.
        if (aliasTargets.length) {
          const boosted = filtered.filter(i => tiers.get(i) === 0.5)
            .sort((a, b) => rank[a] - rank[b] || nameLen(a) - nameLen(b));
          const used = new Map<string, number>();
          for (const i of boosted) {
            const t = aliasTargets.find(x => this.keys.nameEn[i].startsWith(x)) || "";
            const n = (used.get(t) || 0) + 1;
            used.set(t, n);
            if (n > ALIAS_TOP) tiers.set(i, 1);
          }
        }
        filtered.sort((a, b) => tiers.get(a)! - tiers.get(b)! || rank[a] - rank[b] || nameLen(a) - nameLen(b) ||
          this.rows[a].canonical_id - this.rows[b].canonical_id);
        // Fine-grained relevance (same ranker as before) only for the visible top of the list.
        const head = filtered.slice(0, RANK_WINDOW);
        const byItem = new Map<MedicineListItem, number>();
        const items = head.map(i => { const it = catalogRowToListItem(this.rows[i]); byItem.set(it, i); return it; });
        // Re-rank inside each tier only, so the coarse tier order (exact > prefix > strong typo > …) is kept.
        const reranked: number[] = [];
        for (let a = 0; a < items.length;) {
          let b = a;
          const t = tiers.get(byItem.get(items[a])!);
          while (b < items.length && tiers.get(byItem.get(items[b])!) === t) b++;
          reranked.push(...rankMedicineResults(items.slice(a, b), matchTerm).map(it => byItem.get(it)!));
          a = b;
        }
        result = reranked.concat(filtered.slice(RANK_WINDOW));
      } else {
        result = filtered.sort((a, b) => rank[a] - rank[b]);
      }
    }
    const out = Int32Array.from(result);
    this.cache.set(key, out);
    if (this.cache.size > RESULT_CACHE_SIZE) this.cache.delete(this.cache.keys().next().value as string);
    return out;
  }

  search(req: SearchRequest): SearchResponse {
    const started = Date.now();
    const term = (req.term || "").trim();
    const order = this.ordered(term, req.filters || {});
    const limit = Math.max(1, Math.floor(req.limit || 24));
    let start = Math.max(0, Math.floor(req.offset || 0));
    if (req.cursorAfter) {
      const [version, id] = String(req.cursorAfter).split(":");
      if (version !== this.version) throw new Error("Catalog updated. Search again to refresh results.");
      const rowIndex = this.byId.get(Number(id));
      const pos = rowIndex == null ? -1 : order.indexOf(rowIndex);
      if (pos < 0) throw new Error("Catalog page changed. Search again to refresh results.");
      start = pos + 1;
    }
    const slice = order.subarray(start, start + limit);
    const items = Array.from(slice, i => catalogRowToListItem(this.rows[i]));
    const hasMore = start + items.length < order.length;
    return {
      items, total: order.length, hasMore,
      nextCursor: hasMore && items.length ? `${this.version}:${items[items.length - 1].canonical_id}` : null,
      version: this.version, dataAsOf: this.dataAsOf, tookMs: Date.now() - started,
    };
  }

  byBarcode(barcode: string, limit = 10): MedicineListItem[] {
    const digits = (value: string) => value.replace(/\D/g, "");
    const want = digits(barcode);
    if (!want) return [];
    const out: MedicineListItem[] = [];
    for (const row of this.rows) {
      const have = digits(String(row.barcode || ""));
      if (!have) continue;
      if (have === want || (have.length === 12 && want === `0${have}`) || (want.length === 12 && have === `0${want}`)) {
        out.push(catalogRowToListItem(row));
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /** Company portfolio rows (company_slug or normalized manufacturer), sorted by name. */
  company(companySlug: string, query: string): { items: MedicineListItem[]; total: number } {
    const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const slug = slugify(companySlug);
    if (!slug) return { items: [], total: 0 };
    if (!this.companyKeys) {
      this.companyKeys = this.rows.map(row => [
        row.company_slug ? slugify(String(row.company_slug)) : "",
        [row.manufacturer, row.toll_manufacturer].filter(Boolean).map(v => normalizeCompanyName(String(v))).join("\n"),
      ]);
    }
    // Directory slugs often end with a numeric id ("fresenius-kabi-112" or compact "freseniuskabi112").
    const full = normalizeCompanyName(companySlug.replace(/-/g, " "));
    const withoutId = normalizeCompanyName(companySlug.replace(/-?\d+$/, "").replace(/-/g, " "));
    const q = normalizeSearchKey(query || "");
    const collect = (target: string) => {
      const out: number[] = [];
      for (let i = 0; i < this.rows.length; i++) {
        const [rowSlug, mfrs] = this.companyKeys![i];
        let ok = rowSlug === slug;
        if (!ok && target && mfrs) {
          for (const key of mfrs.split("\n")) {
            if (key && (key === target || (target.length >= 4 && key.startsWith(target)))) { ok = true; break; }
          }
        }
        if (ok && q && !this.keys.hay[i].includes(q)) ok = false;
        if (ok) out.push(i);
      }
      return out;
    };
    let matches = collect(full);
    if (withoutId && withoutId !== full) matches = [...new Set([...matches, ...collect(withoutId)])];
    const rank = this.sortOrder("name");
    matches.sort((a, b) => rank[a] - rank[b]);
    return { items: matches.map(i => catalogRowToListItem(this.rows[i])), total: matches.length };
  }
}
