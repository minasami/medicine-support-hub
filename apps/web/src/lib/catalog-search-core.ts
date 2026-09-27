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
import { normalizeSearchKey } from "./search-normalize";
import { expandSearchQuery, EXPAND_MAX } from "./expand-search-query";
import { rankMedicineResults } from "./rank-medicine-results";
import { hasActiveFilters, medicineMatchesFilters, type FilterableMedicine } from "./encyclopedia-filters";
import { levenshteinRaw } from "./fuzzy-search";
import { normalizeCompanyName } from "./search-engine";

export const SEARCH_KEYS_SCHEMA = 1;
/** Normalized per-row keys. Fields are separated by "\n", which normalization never emits. */
export type CatalogSearchKeys = { schema: number; version: string; hay: string[]; nameEn: string[]; nameAr: string[] };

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

export function computeSearchKeys(rows: CatalogRow[], version: string): CatalogSearchKeys {
  const hay = new Array<string>(rows.length);
  const nameEn = new Array<string>(rows.length);
  const nameAr = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const parts: string[] = [];
    for (const field of SEARCH_FIELDS) {
      const value = row[field];
      if (value == null || value === "") continue;
      const key = normalizeSearchKey(String(value));
      if (key) parts.push(key);
      if (field === "name_en") nameEn[i] = key;
      else if (field === "name_ar") nameAr[i] = key;
    }
    nameEn[i] = nameEn[i] || "";
    nameAr[i] = nameAr[i] || "";
    hay[i] = parts.join("\n");
  }
  return { schema: SEARCH_KEYS_SCHEMA, version, hay, nameEn, nameAr };
}

export function isUsableSearchKeys(keys: unknown, version: string, rowCount: number): keys is CatalogSearchKeys {
  const k = keys as CatalogSearchKeys | null;
  return Boolean(k && k.schema === SEARCH_KEYS_SCHEMA && k.version === version && Array.isArray(k.hay) &&
    k.hay.length === rowCount && Array.isArray(k.nameEn) && k.nameEn.length === rowCount &&
    Array.isArray(k.nameAr) && k.nameAr.length === rowCount);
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

  private predicates(term: string): { preds: Predicate[]; primary: string } {
    const variants = expandSearchQuery(term, EXPAND_MAX);
    const preds: Predicate[] = [];
    const seen = new Set<string>();
    const primary = normalizeSearchKey(term);
    const barcodeLike = /^\d{6,}$/.test(primary.replace(/\s+/g, ""));
    for (const variant of variants) {
      const qn = normalizeSearchKey(variant);
      if (!qn || seen.has(qn)) continue;
      // Truncated prefix probes of a barcode would match every product of that manufacturer.
      if (barcodeLike && qn !== primary && primary.startsWith(qn)) continue;
      seen.add(qn);
      const tokens = splitTokens(qn);
      if (tokens.length >= 2) preds.push({ tokens: tokens.map(t => ({ t, prefix: t.length <= 3 })) });
      preds.push({ sub: qn, prefix: qn.length <= 2 });
    }
    return { preds, primary };
  }

  /** Row indices matching the text term (unordered), plus which ones only matched by fuzziness. */
  private match(term: string): { hits: number[]; fuzzy: Set<number>; primary: string } {
    const { preds, primary } = this.predicates(term);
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
    const qTokens = primary.split(WORD_SPLIT).filter(t => t.length >= 4 && !/^\d+$/.test(t));
    if (hits.length < FUZZY_MIN_EXACT && qTokens.length) {
      // Typo tolerance: compare against the unique vocabulary (tens of thousands of short tokens),
      // never against every row. A row qualifies when every long query token has a close token.
      this.ensureVocab();
      const vocab = this.vocab!;
      const perToken: Uint8Array[] = qTokens.map(q => {
        const rowsFor = new Uint8Array(n);
        const threshold = q.length <= 4 ? 0.75 : q.length <= 6 ? 0.78 : 0.7;
        const maxEdits = Math.floor(q.length * (1 - threshold) + 1e-9);
        for (let v = 0; v < vocab.length; v++) {
          const tok = vocab[v];
          if (tok.length < 3) continue;
          // Prefix of a longer word (typing in progress) with one typo, or whole-word typo.
          const cand = tok.length > q.length + maxEdits ? tok.slice(0, q.length) : tok;
          if (Math.abs(cand.length - q.length) > maxEdits) continue;
          const d = levenshteinRaw(q, cand);
          if (d <= maxEdits && 1 - d / Math.max(q.length, cand.length) >= threshold) {
            for (const i of this.postings![v]) rowsFor[i] = 1;
          }
        }
        return rowsFor;
      });
      for (let i = 0; i < n; i++) {
        if (mark[i]) continue;
        if (perToken.every(r => r[i])) { hits.push(i); fuzzy.add(i); }
      }
    }
    return { hits, fuzzy, primary };
  }

  /** 0 = exact name … 6 = fuzzy only. */
  private tier(i: number, q: string, fuzzy: Set<number>): number {
    if (fuzzy.has(i)) return 6;
    const en = this.keys.nameEn[i];
    const ar = this.keys.nameAr[i];
    if (!q) return 5;
    if (en === q || ar === q) return 0;
    if (en.startsWith(q) || ar.startsWith(q)) return 1;
    if (en.includes(" " + q) || ar.includes(" " + q)) return 2;
    if (en.includes(q) || ar.includes(q)) return 3;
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
      const { hits, fuzzy, primary } = this.match(term);
      const filtered = useFilters ? hits.filter(i => medicineMatchesFilters(this.rows[i] as FilterableMedicine, rest)) : hits;
      if (sort === "search_score") {
        const tiers = new Map<number, number>();
        for (const i of filtered) tiers.set(i, this.tier(i, primary, fuzzy));
        const nameLen = (i: number) => (this.keys.nameEn[i] || this.keys.nameAr[i]).length;
        filtered.sort((a, b) => tiers.get(a)! - tiers.get(b)! || rank[a] - rank[b] || nameLen(a) - nameLen(b) ||
          this.rows[a].canonical_id - this.rows[b].canonical_id);
        // Fine-grained relevance (same ranker as before) only for the visible top of the list.
        const head = filtered.slice(0, RANK_WINDOW);
        const byItem = new Map<MedicineListItem, number>();
        const items = head.map(i => { const it = catalogRowToListItem(this.rows[i]); byItem.set(it, i); return it; });
        const reranked = rankMedicineResults(items, term).map(it => byItem.get(it)!);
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
