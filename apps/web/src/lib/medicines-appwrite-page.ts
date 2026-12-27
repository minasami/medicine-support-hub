import { CATALOG_API_IS_AWS, CATALOG_ENDPOINT } from "./catalog-endpoint";
import { CATALOG_BRIDGE_DEADLINE_MS, CATALOG_BRIDGE_FIRST_PAGE_DEADLINE_MS, CATALOG_BRIDGE_UPGRADE_DEADLINE_MS, readPublicMedicines } from "./catalog-live-bridge";
import { isLocalCatalogEnabled } from "./local-catalog";
import { isLiveCatalogQueryEnabled } from "./catalog-live-query-flag.ts";
import { isLocalCatalogReadyInWorker, isLocalCatalogReadyNow, localCatalogItemStrict, searchLocalCatalogStrict } from "./catalog-client";
/**
 * Appwrite-backed medicines catalog page loader.
 * Resilient: retries without order on failure; static JSON fallback;
 * zero hits ≠ connection error.
 * Supports compound queries: active ingredient + company (any order).
 */

import { Client, Databases, Query } from "appwrite";
import { listCatalogDocumentsFromCloud } from "./appwrite-db-guard";
import { isSyntheticStaticCatalogId } from "./catalog-live-links";
import { publicationBlock } from "./publication-eligibility";
import {
  applyClientFilters as applyEncyclopediaClientFilters,
  FLAG_FILTERS,
  TEXT_FILTERS,
  type EncyclopediaFilters,
} from "@/lib/encyclopedia-filters";
import { isPubliclyVisible } from "@/lib/data-governance";
import { expandSearchQuery, EXPAND_MAX } from "@/lib/expand-search-query";
import { fuzzyMatchScore, isStrongFuzzyMatch, normalizeFuzzy } from "@/lib/fuzzy-search";

const VARIANT_CANDIDATE_CAP = 80;

const ENDPOINT = CATALOG_ENDPOINT; // catalog reads: AWS when VITE_CATALOG_API_ENDPOINT is set
const PROJECT_ID =
  (typeof import.meta !== "undefined" &&
    (import.meta as any).env?.VITE_APPWRITE_PROJECT_ID) ||
  "6a54ac3a00272c02d6e0";
const DATABASE_ID = "medicine_support_hub";
const COLLECTION_ID = "medicines";

export const APPWRITE_PAGE_MAX = 100;

export type MedicineListItem = {
  $id?: string;
  canonical_id: number;
  name_en: string | null;
  name_ar: string | null;
  scientific_name: string | null;
  manufacturer: string | null;
  category: string | null;
  dosage_form: string | null;
  strength: string | null;
  drug_class: string | null;
  route: string | null;
  product_type: string | null;
  current_price_egp: number | null;
  price_history?: { price?: number; rows?: number[] }[] | null;
  image_url?: string | null;
  public_url?: string | null;
  has_verified_dataset?: boolean;
  id_source?: "live_db" | "static_dataset" | "unknown";
  barcode?: string | null;
  code?: string | null;
  is_medcare_toll?: boolean;
  toll_manufacturer?: string | null;
  search_score?: number | null;
  search_count_30d?: number | null;
  completeness_score?: number | null;
  description?: string | null;
  ingredients?: string | null;
  is_hidden?: boolean | null;
  merged_into_id?: string | null;
  merged_into_canonical_id?: number | null;
  /** Content lifecycle (published / withdrawn / archived / ...); null on legacy imported rows. */
  lifecycle_status?: string | null;
  /** Provenance and creation time: inputs of the shared visibility policy (catalog-visibility-policy.mjs). */
  source_kind?: string | null;
  $createdAt?: string | null;
  /** Where this row came from; only "signed_catalog" rows skip the detail page's eligibility check. */
  catalog_data_as_of?: string | null;
  visibility_source?: "signed_catalog" | "cloud" | "static_unverified" | null;
};

/** The cloud could not confirm a record's visibility (quota, 5xx, timeout, offline): never guess. */
export class CatalogVerificationError extends Error {
  type = "msh_catalog_unverified";
  constructor(cause?: unknown) {
    super("Could not verify this product right now.");
    this.name = "CatalogVerificationError";
    (this as { cause?: unknown }).cause = cause;
  }
}
export const LIVE_LOOKUP_TIMEOUT_MS = 10_000;

export type MedicineSort =
  | "search_score"
  | "completeness"
  | "trending"
  | "name";

export type MedicinePageFilters = {
  manufacturer?: string;
  drugClass?: string;
  route?: string;
  category?: string;
  scientificName?: string;
  dosageForm?: string;
  verifiedOnly?: boolean;
  medCareOnly?: boolean;
  query?: string;
  searchAttr?: string | null;
  sort?: MedicineSort;
  includeHidden?: boolean;
};

export type MedicinePageResult = {
  items: MedicineListItem[];
  total: number;
  limit: number;
  source: "appwrite" | "static_fallback" | "local_catalog";
  catalogVersion?: string;
  catalogDataAsOf?: string | null;
  searchAttr?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  connectionError?: boolean;
  errorMessage?: string | null;
  /**
   * Snapshot page rendered first, with a live answer still in flight. The caller swaps to it when it lands,
   * which is why the banner may only ever be cleared by that swap or by a live page.
   */
  liveUpgrade?: Promise<MedicinePageResult | null> | null;
};

const FULLTEXT_SEARCH_ATTRS = [
  "name_en",
  "name_ar",
  "scientific_name",
  "manufacturer",
  "barcode",
] as const;

function getDatabases(): Databases | null {
  try {
    if (!PROJECT_ID) return null;
    const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID);
    return new Databases(client);
  } catch {
    return null;
  }
}

function mapDoc(doc: Record<string, unknown>): MedicineListItem {
  const cid = Number(doc.canonical_id ?? 0);
  const item: MedicineListItem = {
    $id: typeof doc.$id === "string" ? doc.$id : undefined,
    canonical_id: cid || 0,
    name_en: (doc.name_en as string) || null,
    name_ar: (doc.name_ar as string) || null,
    scientific_name: (doc.scientific_name as string) || null,
    manufacturer: (doc.manufacturer as string) || null,
    category: (doc.category as string) || null,
    dosage_form: (doc.dosage_form as string) || null,
    strength: (doc.strength as string) || null,
    drug_class: (doc.drug_class as string) || null,
    route: (doc.route as string) || null,
    product_type: (doc.product_type as string) || null,
    current_price_egp:
      doc.current_price_egp != null ? Number(doc.current_price_egp) : null,
    // Every amount the catalogue records for this barcode, when duplicate rows disagreed. The product
    // screen states that more than one price exists instead of letting one stand as the price.
    price_history: Array.isArray(doc.price_history)
      ? (doc.price_history as { price?: number; rows?: number[] }[])
      : null,
    image_url: (doc.image_url as string) || null,
    public_url: (doc.public_url as string) || null,
    has_verified_dataset: Boolean(doc.has_verified_dataset ?? true),
    id_source: "live_db",
    barcode: (doc.barcode as string) || null,
    code: (doc.code as string) || null,
    is_medcare_toll: Boolean(doc.is_medcare_toll),
    toll_manufacturer: (doc.toll_manufacturer as string) || null,
    search_score: doc.search_score != null ? Number(doc.search_score) : null,
    search_count_30d:
      doc.search_count_30d != null ? Number(doc.search_count_30d) : null,
    completeness_score:
      doc.completeness_score != null ? Number(doc.completeness_score) : null,
    description: (doc.description as string) || null,
    ingredients: (doc.ingredients as string) || null,
    is_hidden: Boolean(doc.is_hidden),
    merged_into_id: (doc.merged_into_id as string) || null,
    merged_into_canonical_id:
      doc.merged_into_canonical_id != null
        ? Number(doc.merged_into_canonical_id)
        : null,
    lifecycle_status:
      typeof doc.lifecycle_status === "string" ? doc.lifecycle_status : null,
    visibility_source: "cloud",
  };
  // Visibility inputs are copied RAW and only when present: the shared policy distinguishes null
  // ("never set", legacy rule) from a missing key (unverifiable -> never public).
  const out = item as Record<string, unknown>;
  for (const key of ["is_hidden", "merged_into_id", "merged_into_canonical_id", "lifecycle_status", "source_kind", "$createdAt"]) {
    if (Object.prototype.hasOwnProperty.call(doc, key)) out[key] = doc[key] ?? null;
    else delete out[key];
  }
  return item;
}

function containsOrSearch(attr: string, value: string): string {
  const v = value.trim();
  if ((FULLTEXT_SEARCH_ATTRS as readonly string[]).includes(attr)) {
    return Query.search(attr, v);
  }
  if (typeof (Query as { contains?: (a: string, b: string) => string }).contains === "function") {
    return Query.contains(attr, v);
  }
  return Query.equal(attr, v);
}

export function applyClientFilters(
  items: MedicineListItem[],
  filters: MedicinePageFilters,
): MedicineListItem[] {
  return applyEncyclopediaClientFilters(items, filters);
}

function baseFilterQueries(filters: MedicinePageFilters): string[] {
  const q: string[] = [];
  const catalog = filters as Partial<EncyclopediaFilters>;
  for (const spec of TEXT_FILTERS) {
    const value = String(catalog[spec.key] || "").trim();
    if (value) q.push(containsOrSearch(spec.appwriteAttr, value));
  }
  for (const spec of FLAG_FILTERS) {
    if (!catalog[spec.key] || !spec.appwrite) continue;
    q.push(Query.equal(spec.appwrite.attr, spec.appwrite.value));
  }
  return q;
}

function looksLikeBarcode(term: string): boolean {
  const t = term.replace(/[\s-]/g, "");
  return /^\d{8,14}$/.test(t);
}

function sortQuery(sort?: MedicineSort): string {
  switch (sort) {
    case "completeness":
      return Query.orderDesc("completeness_score");
    case "trending":
      return Query.orderDesc("search_count_30d");
    case "name":
      return Query.orderAsc("name_en");
    case "search_score":
    default:
      return Query.orderDesc("search_score");
  }
}

function buildQueries(opts: {
  limit: number;
  cursorAfter?: string | null;
  filters: MedicinePageFilters;
  mode: "browse" | "search" | "startsWith" | "barcode";
  searchAttr?: (typeof FULLTEXT_SEARCH_ATTRS)[number];
  term?: string;
}): string[] {
  const limit = Math.min(Math.max(1, opts.limit), APPWRITE_PAGE_MAX);
  const q: string[] = [
    Query.limit(limit),
    sortQuery(opts.filters.sort),
    ...baseFilterQueries(opts.filters),
  ];
  if (opts.cursorAfter) q.push(Query.cursorAfter(opts.cursorAfter));
  const term = (opts.term || "").trim();
  if (!term || opts.mode === "browse") return q;
  if (opts.mode === "barcode") {
    q.push(Query.search("barcode", `"${term.replace(/"/g, "")}"`));
    return q;
  }
  if (opts.mode === "startsWith" && opts.searchAttr) {
    q.push(Query.startsWith(opts.searchAttr, term));
    return q;
  }
  if (opts.mode === "search" && opts.searchAttr) {
    q.push(Query.search(opts.searchAttr, term));
    return q;
  }
  return q;
}

function toResult(
  res: { documents: unknown[]; total: number },
  limit: number,
  searchAttr: string | null,
  includeHidden = false,
  filters?: MedicinePageFilters,
): MedicinePageResult {
  let items = (res.documents || [])
    .filter((d) => {
      const row = d as Record<string, unknown>;
      const status = typeof row.lifecycle_status === "string" ? row.lifecycle_status : null;
      const hidden = row.is_hidden === true;
      if (!includeHidden) {
        if (hidden) return false;
        return isPubliclyVisible(status);
      }
      if (hidden || status === "archived") return true;
      return isPubliclyVisible(status);
    })
    .map((d) => mapDoc(d as Record<string, unknown>));
  if (filters) items = applyClientFilters(items, filters);
  const last = res.documents[res.documents.length - 1] as { $id?: string } | undefined;
  const nextCursor = last?.$id || null;
  const total = typeof res.total === "number" ? res.total : items.length;
  const hasMoreStrict = res.documents.length >= limit;
  return {
    items,
    total: total || items.length,
    limit,
    source: "appwrite",
    searchAttr,
    nextCursor: hasMoreStrict ? nextCursor : null,
    hasMore: hasMoreStrict,
    connectionError: false,
    errorMessage: null,
  };
}

async function listSafe(
  db: Databases,
  queries: string[],
  filters?: MedicinePageFilters,
): Promise<{ documents: unknown[]; total: number }> {
  try {
    return await db.listDocuments(DATABASE_ID, COLLECTION_ID, queries);
  } catch (err1) {
    let stripped = queries.filter(
      (q) => !String(q).includes("orderAsc") && !String(q).includes("orderDesc"),
    );
    stripped = stripped.filter((q) => !String(q).includes("is_hidden"));
    stripped = stripped.filter((q) => !String(q).includes("contains("));
    if (filters?.medCareOnly) {
      stripped = stripped.filter((q) => !String(q).includes("is_medcare_toll"));
      stripped.push(Query.search("manufacturer", "Med-Care"));
    }
    try {
      return await db.listDocuments(DATABASE_ID, COLLECTION_ID, stripped);
    } catch (err2) {
      throw err2 || err1;
    }
  }
}

const SEARCH_STOP = new Set([
  "mg", "ml", "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule",
  "and", "or", "the", "of", "for", "with", "by", "co", "company",
  "pharma", "pharmaceuticals", "egypt", "from",
]);

function splitSearchTokens(term: string): string[] {
  return term
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !SEARCH_STOP.has(t));
}

function tokenMatchesHay(hay: string, token: string): boolean {
  const t = token.toLowerCase();
  if (t.length <= 3) {
    const parts = hay.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return parts.some((p) => p === t || p.startsWith(t));
  }
  return hay.includes(t);
}

function matchesTerm(m: MedicineListItem, term: string): boolean {
  const fields = [m.name_en, m.name_ar, m.scientific_name, m.manufacturer, m.barcode].filter(Boolean) as string[];
  const hay = fields.map((f) => normalizeFuzzy(f)).join(" ");
  const qn = normalizeFuzzy(term);
  const tokens = splitSearchTokens(term);
  if (tokens.length >= 2) {
    const hitCount = tokens.filter((t) => tokenMatchesHay(hay, normalizeFuzzy(t) || t)).length;
    if (hitCount === tokens.length) return true;
  }
  if (qn && hay.includes(qn)) return true;
  for (const f of fields) {
    if (isStrongFuzzyMatch(term, f) || fuzzyMatchScore(term, f) >= 0.78) return true;
  }
  return false;
}

let staticCache: MedicineListItem[] | null = null;

async function loadLegacyStaticDataset(): Promise<MedicineListItem[]> {
  if (staticCache) return staticCache;
  try {
    const res = await fetch("/data/egyptian-medicines-dataset.json");
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data?.medicines) ? data.medicines : [];
    const mapped: MedicineListItem[] = list.map((d: Record<string, unknown>) => ({
      ...mapDoc(d),
      id_source: "static_dataset" as const,
      visibility_source: "static_unverified" as const,
    }));
    staticCache = mapped;
    return mapped;
  } catch {
    return [];
  }
}

async function legacyStaticPage(
  term: string,
  limit: number,
  cursorAfter: string | null,
  filters: MedicinePageFilters = {},
): Promise<MedicinePageResult> {
  const list = await loadLegacyStaticDataset();
  let filtered = term ? list.filter((m) => matchesTerm(m, term)) : list;
  filtered = applyClientFilters(filtered, filters);
  let start = 0;
  if (cursorAfter) {
    const idx = filtered.findIndex((m) => m.$id === cursorAfter || String(m.canonical_id) === cursorAfter);
    start = idx >= 0 ? idx + 1 : 0;
  }
  const slice = filtered.slice(start, start + limit);
  const last = slice[slice.length - 1];
  return {
    items: slice,
    total: filtered.length,
    limit,
    source: "static_fallback",
    searchAttr: null,
    nextCursor: slice.length >= limit && last ? last.$id || String(last.canonical_id) : null,
    hasMore: start + slice.length < filtered.length,
    connectionError: false,
    errorMessage: null,
  };
}


/**
 * Local-catalog page: answered by the catalog Web Worker from a precomputed index
 * (catalog-search-core.ts), so typing never scans ~86k rows on the UI thread.
 */
async function staticPage(
  term: string,
  limit: number,
  cursorAfter: string | null,
  filters: MedicinePageFilters = {},
  offset = 0,
  signedOnly = false,
): Promise<MedicinePageResult> {
  if (!isLocalCatalogEnabled() || (!signedOnly && !await isLocalCatalogReadyInWorker())) {
    return legacyStaticPage(term, limit, cursorAfter && cursorAfter.includes(":") ? null : cursorAfter, filters);
  }
  try {
    const page = await searchLocalCatalogStrict({ term, limit, cursorAfter, offset,
      filters: { ...filters, query: undefined, searchAttr: undefined, includeHidden: undefined } });
    // No complete verified catalog (e.g. a missing or corrupt piece): keep the pre-catalog behaviour.
    if (!page) {
      if (signedOnly) return { items: [], total: 0, limit, source: "local_catalog", nextCursor: null, hasMore: false,
        connectionError: true, errorMessage: "Verified catalog unavailable" };
      return legacyStaticPage(term, limit, cursorAfter && cursorAfter.includes(":") ? null : cursorAfter, filters);
    }
    return { items: page.items.map((item) => ({ ...item, visibility_source: "signed_catalog" as const })), total: page.total, limit, source: "local_catalog", searchAttr: null,
      catalogVersion: page.version, catalogDataAsOf: page.dataAsOf,
      nextCursor: page.nextCursor, hasMore: page.hasMore, connectionError: false, errorMessage: null };
  } catch (error) {
    return { items: [], total: 0, limit, source: "local_catalog", nextCursor: null, hasMore: false,
      connectionError: true, errorMessage: error instanceof Error ? error.message : "Catalog unavailable offline" };
  }
}

/**
 * Single-record lookup in the live collection (used when the verified on-device catalog is unavailable).
 * Returns the live document (the detail page then applies the shared visibility policy) or null when the
 * collection authoritatively has no such record. ANY failure to get that answer (read quota 402, 5xx, timeout,
 * offline, no client) throws CatalogVerificationError: the bundled static dataset is NOT used here, because its
 * rows carry no visibility fields and could show a hidden / merged record or supply an unverified merge target.
 */
export async function fetchLiveMedicineByCanonicalId(canonicalId: number, opts: LookupOptions = {}): Promise<MedicineListItem | null> {
  const id = Number(canonicalId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const db = getDatabases();
  if (!db) throw new CatalogVerificationError("no Appwrite client");
  const queries = [Query.equal("canonical_id", [id]), Query.limit(1)];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // With the local catalog enabled the db guard blocks ordinary `medicines` reads; use the narrow,
    // read-limit-aware cloud read instead.
    const read = listCatalogDocumentsFromCloud(db, DATABASE_ID, COLLECTION_ID, queries, { fresh: opts.fresh });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${LIVE_LOOKUP_TIMEOUT_MS} ms`)), LIVE_LOOKUP_TIMEOUT_MS);
    });
    const res = (await Promise.race([read, timeout])) as { documents?: unknown[] };
    const docs = res?.documents || [];
    return docs.length ? mapDoc(docs[0] as Record<string, unknown>) : null;
  } catch (error) {
    throw new CatalogVerificationError(error);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Capped exact-name lookup in the live medicines collection. Used when a
 * name-keyed catalog URL (e.g. /catalog/n~Actonil%20(Small)) is not in the
 * signed catalog. Does not scan the catalog.
 */
export async function fetchLiveMedicineByName(name: string, opts: LookupOptions = {}): Promise<MedicineListItem | null> {
  const term = String(name || "").trim();
  if (!term) return null;
  const db = getDatabases();
  if (!db) throw new CatalogVerificationError("no Appwrite client");
  const tryEqual = async (attribute: "name_en" | "name_ar") => {
    const queries = [Query.equal(attribute, term), Query.limit(5)];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const read = listCatalogDocumentsFromCloud(db, DATABASE_ID, COLLECTION_ID, queries, { fresh: opts.fresh });
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${LIVE_LOOKUP_TIMEOUT_MS} ms`)), LIVE_LOOKUP_TIMEOUT_MS);
      });
      const res = (await Promise.race([read, timeout])) as { documents?: unknown[] };
      return (res?.documents || []).map((doc) => mapDoc(doc as Record<string, unknown>));
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  try {
    const english = await tryEqual("name_en");
    const exact = english.find((item) => {
      const sameName = (item.name_en || "").trim() === term
        || (item.name_en || "").trim().toLowerCase() === term.toLowerCase();
      return sameName && publicationBlock(item) == null;
    });
    return exact || null;
  } catch (error) {
    throw new CatalogVerificationError(error);
  }
}

/** `fresh`: user-initiated retry; performs a new live request (no reuse of a previous error or breaker state). */
export type LookupOptions = { fresh?: boolean };

export async function fetchMedicineByCanonicalId(canonicalId: number, opts: LookupOptions = {}): Promise<MedicineListItem | null> {
  if (!isLocalCatalogEnabled()) return fetchLiveMedicineByCanonicalId(canonicalId, opts);
  const id = Number(canonicalId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  // Legacy med_ IDs may refer to live rows in the range reserved by the signed catalog.
  // Never swap an ID from that range across sources during an outage.
  if (CATALOG_API_IS_AWS && isSyntheticStaticCatalogId(id)) return fetchLiveMedicineByCanonicalId(id, opts);
  // Not loaded yet: give the live read a short head start while the worker warms.
  const ready = CATALOG_API_IS_AWS ? await isLocalCatalogReadyNow() : await isLocalCatalogReadyInWorker();
  if (!ready) {
    if (!CATALOG_API_IS_AWS) return fetchLiveMedicineByCanonicalId(id, opts);
    const answer = await readPublicMedicines(ENDPOINT, [Query.equal("canonical_id", [id]), Query.limit(1)], opts);
    // An authoritative live miss or a record with a new visibility status must not fall back.
    if (answer) return answer.documents.length ? mapDoc(answer.documents[0] as Record<string, unknown>) : null;
    const cached = await localCatalogItemStrict(id).catch(error => { throw new CatalogVerificationError(error); });
    if (!cached) throw new CatalogVerificationError(); // Absence from a dated snapshot is not a live 404.
    return { ...cached, visibility_source: "signed_catalog" };
  }
  const item = await localCatalogItemStrict(id).catch(error => { throw new CatalogVerificationError(error); });
  return item ? { ...item, visibility_source: "signed_catalog" } : null;
}

export async function fetchMedicineByName(name: string): Promise<MedicineListItem | null> {
  const term = (name || "").trim();
  if (!term) return null;
  try {
    const page = await fetchMedicinesPage({ limit: 24, filters: { query: term } });
    const items = page?.items || [];
    if (!items.length) return null;
    const key = term.toUpperCase();
    const exact = items.find((p) => (p.name_en || "").trim().toUpperCase() === key);
    if (exact) return exact;
    const starts = items.find((p) => (p.name_en || "").trim().toUpperCase().startsWith(key));
    if (starts) return starts;
    const live = items.find((p) => p.id_source === "live_db");
    return live || items[0] || null;
  } catch {
    return null;
  }
}

function mergeDocs(batches: Array<{ documents: unknown[]; total: number }>): {
  documents: unknown[];
  total: number;
} {
  const seen = new Set<string>();
  const documents: unknown[] = [];
  for (const batch of batches) {
    for (const doc of batch.documents || []) {
      const d = doc as Record<string, unknown>;
      const key = (typeof d.$id === "string" && d.$id) || `c:${d.canonical_id ?? ""}|${d.name_en ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      documents.push(doc);
    }
  }
  return { documents, total: documents.length };
}

type ListRes = { documents: unknown[]; total: number };
type Runner = (queries: string[]) => Promise<ListRes>;

/**
 * Speculative, memoized request runner. `prefetch` starts a request early (FIFO, at most
 * `maxInFlight` at once); `run` returns the memoized result (or throws its error), so the
 * sequential decision logic below stays exactly the same while requests overlap.
 */
function makeRunner(db: Databases, filters: MedicinePageFilters, maxInFlight = 3) {
  const memo = new Map<string, Promise<{ ok: true; v: ListRes } | { ok: false; e: unknown }>>();
  const waiting: Array<() => void> = [];
  let active = 0;
  const slot = async () => {
    if (active >= maxInFlight) await new Promise<void>((r) => waiting.push(r));
    active++;
  };
  const release = () => {
    active--;
    waiting.shift()?.();
  };
  const get = (queries: string[]) => {
    const key = JSON.stringify(queries);
    let p = memo.get(key);
    if (!p) {
      p = (async () => {
        await slot();
        try {
          return { ok: true as const, v: await listSafe(db, queries, filters) };
        } catch (e) {
          return { ok: false as const, e };
        } finally {
          release();
        }
      })();
      memo.set(key, p);
    }
    return p;
  };
  const run: Runner = async (queries) => {
    const r = await get(queries);
    if (!r.ok) throw r.e;
    return r.v;
  };
  const prefetch = (queries: string[]) => {
    void get(queries);
  };
  return { run, prefetch };
}

async function multiTokenSearch(
  db: Databases,
  term: string,
  limit: number,
  cursorAfter: string | null,
  filters: MedicinePageFilters,
): Promise<{ documents: unknown[]; total: number } | null> {
  const tokens = splitSearchTokens(term);
  if (tokens.length < 2) return null;
  const probe = tokens.slice(0, 4);
  const attrs = ["name_en", "scientific_name", "manufacturer"] as const;
  const runner = makeRunner(db, filters);
  const plan: string[][] = [];
  for (const token of probe) {
    for (const attr of attrs) {
      const mode = token.length < 3 ? "startsWith" : "search";
      plan.push(
        buildQueries({
          limit: Math.min(limit, 40),
          cursorAfter: null,
          filters,
          mode: mode as "search" | "startsWith",
          searchAttr: attr,
          term: token,
        }),
      );
    }
  }
  // Same requests and same merge order as before; they now overlap instead of running one by one.
  const settled = await Promise.all(plan.map((q) => runner.run(q).catch(() => null)));
  const batches = settled.filter((r): r is ListRes => Boolean(r?.documents?.length));
  if (!batches.length) return null;
  const merged = mergeDocs(batches);
  if (!merged.documents.length) return null;
  const tokenInField = (field: string, token: string): boolean => {
    const f = (field || "").toLowerCase();
    const t = token.toLowerCase();
    if (!f || !t) return false;
    if (t.length <= 3) {
      const parts = f.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      return parts.some((p) => p === t || p.startsWith(t));
    }
    return f.includes(t);
  };
  const scored = merged.documents
    .map((doc) => {
      const m = mapDoc(doc as Record<string, unknown>);
      const en = String(m.name_en || "").toLowerCase();
      const ar = String(m.name_ar || "");
      const sci = String(m.scientific_name || "").toLowerCase();
      const mfr = String(m.manufacturer || "").toLowerCase();
      let cover = 0, sciHits = 0, mfrHits = 0, nameHits = 0;
      for (const t of probe) {
        const inSci = tokenInField(sci, t);
        const inMfr = tokenInField(mfr, t);
        const inName = tokenInField(en, t) || (ar && ar.includes(t));
        if (inSci || inMfr || inName) cover++;
        if (inSci) sciHits++;
        if (inMfr) mfrHits++;
        if (inName) nameHits++;
      }
      const sciMfrCross = sciHits >= 1 && mfrHits >= 1;
      const nameMfrCross = nameHits >= 1 && mfrHits >= 1;
      let rank = 1000;
      if (cover >= probe.length && sciMfrCross) rank = 1;
      else if (cover >= probe.length && nameMfrCross) rank = 2;
      else if (cover >= probe.length && sciHits >= 1) rank = 3;
      else if (cover >= probe.length) rank = 4;
      else if (cover >= 2 && sciMfrCross) rank = 5;
      else if (cover >= 2 && nameMfrCross) rank = 6;
      else if (cover >= 2) rank = 10;
      else if (sciHits >= 1) rank = 40;
      else if (mfrHits >= 1) rank = 50;
      else rank = 80;
      return { doc, cover, rank, m };
    })
    .filter((x) => x.cover >= 1)
    .sort((a, b) => a.rank - b.rank || b.cover - a.cover || String(a.m.name_en || "").localeCompare(String(b.m.name_en || "")));
  const full = scored.filter((x) => x.cover >= probe.length);
  const strongPartial = scored.filter((x) => x.cover >= 2 && x.rank <= 10);
  const chosen = (full.length ? full : strongPartial.length ? strongPartial : scored.filter((x) => x.rank <= 40)).slice(0, Math.max(limit * 3, 60));
  let start = 0;
  if (cursorAfter) {
    const idx = chosen.findIndex((x) => (x.doc as Record<string, unknown>).$id === cursorAfter);
    start = idx >= 0 ? idx + 1 : 0;
  }
  const page = chosen.slice(start, start + limit);
  return { documents: page.map((x) => x.doc), total: chosen.length };
}

/** Every request the variant pass may need, in the order the sequential loop consumes them. */
function variantPlan(term: string, limit: number, filters: MedicinePageFilters) {
  const variants = expandSearchQuery(term, Math.min(EXPAND_MAX, 8));
  if (variants.length <= 1) return null;
  const attrs = ["name_en", "name_ar", "scientific_name"] as const;
  const queries: string[][] = [];
  for (const variant of variants.slice(1, 6)) {
    for (const attr of attrs) {
      const mode = variant.length < 3 ? "startsWith" : "search";
      queries.push(buildQueries({ limit: Math.min(limit, 40), cursorAfter: null, filters, mode: mode as "search" | "startsWith", searchAttr: attr, term: variant }));
    }
    if (variant.length >= 4 && variant.length <= 10) {
      queries.push(buildQueries({ limit: Math.min(limit, 40), cursorAfter: null, filters, mode: "startsWith", searchAttr: "name_en", term: variant }));
    }
  }
  return { variants, attrs, queries };
}

async function variantExpandedSearch(
  db: Databases,
  term: string,
  limit: number,
  filters: MedicinePageFilters,
  runner: { run: Runner; prefetch: (q: string[]) => void } = makeRunner(db, filters),
): Promise<{ documents: unknown[]; total: number; searchAttr: string | null } | null> {
  const plan = variantPlan(term, limit, filters);
  if (!plan) return null;
  const { variants, attrs } = plan;
  for (const q of plan.queries) runner.prefetch(q);
  const batches: Array<{ documents: unknown[]; total: number }> = [];
  let hitAttr: string | null = null;
  for (const variant of variants.slice(1, 6)) {
    if (batches.length >= 6) break;
    for (const attr of attrs) {
      try {
        const mode = variant.length < 3 ? "startsWith" : "search";
        const res = await runner.run(
          buildQueries({
            limit: Math.min(limit, 40),
            cursorAfter: null,
            filters,
            mode: mode as "search" | "startsWith",
            searchAttr: attr,
            term: variant,
          }),
        );
        if (res.documents?.length) {
          batches.push(res);
          if (!hitAttr) hitAttr = attr;
          break;
        }
      } catch {
        /* next */
      }
    }
    if (variant.length >= 4 && variant.length <= 10) {
      try {
        const res = await runner.run(
          buildQueries({
            limit: Math.min(limit, 40),
            cursorAfter: null,
            filters,
            mode: "startsWith",
            searchAttr: "name_en",
            term: variant,
          }),
        );
        if (res.documents?.length) {
          batches.push(res);
          if (!hitAttr) hitAttr = "name_en";
        }
      } catch {
        /* ignore */
      }
    }
  }
  if (!batches.length) return null;
  const merged = mergeDocs(batches);
  if (!merged.documents.length) return null;
  return {
    documents: merged.documents.slice(0, Math.max(limit, VARIANT_CANDIDATE_CAP)),
    total: Math.min(merged.total, VARIANT_CANDIDATE_CAP),
    searchAttr: hitAttr || "name_en",
  };
}

export async function fetchMedicinesPage(opts: {
  limit?: number;
  cursorAfter?: string | null;
  offset?: number;
  filters?: MedicinePageFilters;
}): Promise<MedicinePageResult> {
  const limit = Math.min(APPWRITE_PAGE_MAX, Math.max(1, opts.limit ?? 24));
  const filters = opts.filters || {};
  const cursorAfter = opts.cursorAfter || null;
  const term = (filters.query || "").trim();
  if (isLocalCatalogEnabled() && !filters.includeHidden) {
    // Live catalogue query switched off (VITE_CATALOG_LIVE_QUERY_ENABLED): answer from the verified
    // snapshot only, so the database is never asked for a connection it cannot serve.
    if (CATALOG_API_IS_AWS && !isLiveCatalogQueryEnabled()) {
      return staticPage(term, limit, cursorAfter, filters, opts.offset, true);
    }
    // A new public AWS search tries live prices first, even with a signed snapshot ready.
    // Local cursors are "<version>:<id>" and stay pinned to the snapshot that supplied them;
    // cloud cursors stay on the live path. Never mix the two versions within one page sequence.
    const localCursor = Boolean(cursorAfter && cursorAfter.includes(":"));
    const firstPage = !cursorAfter && !opts.offset;
    if (localCursor || (!cursorAfter && opts.offset)) {
      if (CATALOG_API_IS_AWS || await isLocalCatalogReadyInWorker()) {
        return staticPage(term, limit, cursorAfter, filters, opts.offset, CATALOG_API_IS_AWS);
      }
    } else if (!CATALOG_API_IS_AWS) {
      // Appwrite-backed builds keep the original rule (wait for the catalog; no cloud medicines reads).
      if (await isLocalCatalogReadyInWorker()) return staticPage(term, limit, cursorAfter, filters, opts.offset);
    } else {
      // Give the live API one bounded query, not the old cascade of retries. A successful
      // live result (including zero hits) is authoritative, even with the snapshot ready.
      const queries = buildQueries({ limit, cursorAfter, filters, mode: "browse" });
      if (looksLikeBarcode(term)) {
        queries.push(Query.equal("barcode", [term.replace(/[\s-]/g, "")]));
      } else if (term) {
        queries.push(Query.or(FULLTEXT_SEARCH_ATTRS.map(attr => term.length < 3
          ? Query.startsWith(attr, term) : Query.search(attr, term))));
      }
      // A new explicit search gets a live attempt even if an earlier lookup hit the backoff.
      // The first page of a cold visit may be genuinely slow (cold TLS, cold Lambda, busy browser),
      // so it gets a realistic budget; anything after it keeps the fast-fail.
      let liveAnswer: { documents: unknown[]; total: number } | null | undefined;
      const livePromise = readPublicMedicines(ENDPOINT, queries, {
        fresh: firstPage,
        // With the snapshot already on screen the live answer is an upgrade, not a blocker, so it is
        // never thrown away at the first-page budget.
        timeoutMs: firstPage ? CATALOG_BRIDGE_UPGRADE_DEADLINE_MS : CATALOG_BRIDGE_DEADLINE_MS,
      }).then((answer) => { liveAnswer = answer; return answer; });
      if (firstPage) {
        // Render the snapshot immediately, then swap to live when it lands: a visitor sees a page at once
        // and still ends on live prices. The banner marks the snapshot until that swap clears it.
        const snapshot = await staticPage(term, limit, null, filters, 0, true);
        if (liveAnswer) return toResult(liveAnswer, limit, null, false, filters);
        return { ...snapshot, liveUpgrade: livePromise.then((answer) => (answer ? toResult(answer, limit, null, false, filters) : null)) };
      }
      const live = await livePromise;
      if (live) return toResult(live, limit, null, false, filters);
      // Live cursors are not valid against the snapshot. Ask for a fresh first page instead of mixing lists.
      return { items: [], total: 0, limit, source: "appwrite", nextCursor: null, hasMore: false,
        connectionError: true, errorMessage: "Catalog connection changed. Start a new search to see cached results." };
    }
  }
  const db = getDatabases();
  const emptyOk = (): MedicinePageResult => ({
    items: [],
    total: 0,
    limit,
    source: "appwrite",
    searchAttr: null,
    nextCursor: null,
    hasMore: false,
    connectionError: false,
    errorMessage: null,
  });
  if (!db) {
    const fb = await staticPage(term, limit, cursorAfter, filters);
    return { ...fb, connectionError: true, errorMessage: "Appwrite client not configured" };
  }
  try {
    if (!term) {
      const res = await listSafe(db, buildQueries({ limit, cursorAfter, filters, mode: "browse" }), filters);
      if ((res.documents || []).length || res.total > 0) {
        return toResult(res, limit, null, Boolean(filters.includeHidden), filters);
      }
      return staticPage("", limit, cursorAfter, filters);
    }
    const sticky = (filters.searchAttr || "").trim();
    if (sticky && sticky !== "compound" && (FULLTEXT_SEARCH_ATTRS as readonly string[]).includes(sticky)) {
      try {
        const mode = term.length < 3 && sticky !== "barcode" ? "startsWith" : "search";
        const res = await listSafe(
          db,
          buildQueries({
            limit,
            cursorAfter,
            filters,
            mode: mode as "search" | "startsWith",
            searchAttr: sticky as (typeof FULLTEXT_SEARCH_ATTRS)[number],
            term,
          }),
          filters,
        );
        if (res.documents?.length) return toResult(res, limit, sticky, Boolean(filters.includeHidden), filters);
      } catch {
        /* fall through */
      }
    }
    if (looksLikeBarcode(term)) {
      try {
        const res = await listSafe(db, buildQueries({ limit, cursorAfter, filters, mode: "barcode", term }), filters);
        if (res.documents?.length) return toResult(res, limit, "barcode", Boolean(filters.includeHidden), filters);
      } catch {
        /* continue */
      }
    }
    if (splitSearchTokens(term).length >= 2) {
      try {
        const multi = await multiTokenSearch(db, term, limit, cursorAfter, filters);
        if (multi?.documents?.length) {
          return toResult(multi, limit, "compound", Boolean(filters.includeHidden), filters);
        }
      } catch {
        /* fall through */
      }
    }
    if (term.length < 3) {
      for (const attr of ["name_en", "name_ar"] as const) {
        try {
          const res = await listSafe(
            db,
            buildQueries({ limit, cursorAfter, filters, mode: "startsWith", searchAttr: attr, term }),
            filters,
          );
          if (res.documents?.length) return toResult(res, limit, attr, Boolean(filters.includeHidden), filters);
        } catch {
          /* next */
        }
      }
      const fb = await staticPage(term, limit, cursorAfter, filters);
      if (fb.items.length) return fb;
      return emptyOk();
    }
    let lastError: unknown = null;
    const primaryBatches: Array<{ documents: unknown[]; total: number }> = [];
    let primaryAttr: string | null = null;
    const runner = makeRunner(db, filters);
    const primaryQuery = (attr: (typeof FULLTEXT_SEARCH_ATTRS)[number], first: boolean) =>
      buildQueries({ limit, cursorAfter: first ? cursorAfter : null, filters, mode: "search", searchAttr: attr, term });
    // Start every primary probe at once; the loop below still consumes them in order.
    FULLTEXT_SEARCH_ATTRS.forEach((attr, i) => runner.prefetch(primaryQuery(attr, i === 0)));
    let variantsStarted = false;
    const startVariants = () => {
      if (variantsStarted || cursorAfter) return;
      variantsStarted = true;
      for (const q of variantPlan(term, limit, filters)?.queries || []) runner.prefetch(q);
    };
    for (const attr of FULLTEXT_SEARCH_ATTRS) {
      try {
        const res = await runner.run(
          buildQueries({
            limit,
            cursorAfter: primaryBatches.length ? null : cursorAfter,
            filters,
            mode: "search",
            searchAttr: attr,
            term,
          }),
        );
        if (res.documents?.length) {
          primaryBatches.push(res);
          if (!primaryAttr) primaryAttr = attr;
          // First hit decides needVariants below; start those requests now if they will be needed.
          if (primaryBatches.length === 1 && res.documents.length < Math.min(6, limit)) startVariants();
          if (res.documents.length >= Math.min(8, limit)) break;
        }
      } catch (e) {
        lastError = e;
      }
    }
    const needVariants =
      !primaryBatches.length || (primaryBatches[0]?.documents?.length || 0) < Math.min(6, limit);
    if (needVariants && !cursorAfter) {
      try {
        const expanded = await variantExpandedSearch(db, term, limit, filters, runner);
        if (expanded?.documents?.length) {
          primaryBatches.push(expanded);
          if (!primaryAttr) primaryAttr = expanded.searchAttr;
        }
      } catch (e) {
        lastError = e;
      }
    }
    if (primaryBatches.length) {
      const merged = mergeDocs(primaryBatches);
      return toResult(
        { documents: merged.documents.slice(0, Math.max(limit, VARIANT_CANDIDATE_CAP)), total: merged.total },
        limit,
        primaryAttr,
        Boolean(filters.includeHidden),
        filters,
      );
    }
    try {
      const res = await listSafe(
        db,
        buildQueries({ limit, cursorAfter, filters, mode: "startsWith", searchAttr: "name_en", term }),
        filters,
      );
      if (res.documents?.length) return toResult(res, limit, "name_en", Boolean(filters.includeHidden), filters);
    } catch (e) {
      lastError = e;
    }
    const fb = await staticPage(term, limit, cursorAfter, filters);
    if (fb.items.length) return fb;
    if (!lastError) return emptyOk();
    return {
      ...fb,
      connectionError: true,
      errorMessage: String((lastError as { message?: string })?.message || lastError || "query failed"),
    };
  } catch (err) {
    console.warn("[medicines-appwrite-page] listDocuments failed:", err);
    const fb = await staticPage(term, limit, cursorAfter, filters);
    return {
      ...fb,
      connectionError: fb.items.length === 0,
      errorMessage: String((err as { message?: string })?.message || err),
    };
  }
}
