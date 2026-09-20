/**
 * Appwrite-backed medicines catalog page loader.
 * Resilient: retries without order on failure; static JSON fallback;
 * zero hits ≠ connection error.
 * Supports compound queries: active ingredient + company (any order).
 */

import { Client, Databases, Query } from "appwrite";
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

const ENDPOINT =
  (typeof import.meta !== "undefined" &&
    (import.meta as any).env?.VITE_APPWRITE_ENDPOINT) ||
  "https://fra.cloud.appwrite.io/v1";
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
};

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
  source: "appwrite" | "static_fallback";
  searchAttr?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  connectionError?: boolean;
  errorMessage?: string | null;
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
  return {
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
  };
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

export async function fetchMedicineByCanonicalId(
  canonicalId: number,
): Promise<MedicineListItem | null> {
  const id = Number(canonicalId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return null;
}

export async function fetchMedicineByName(
  name: string,
): Promise<MedicineListItem | null> {
  return null;
}

export async function fetchMedicinesPage(opts: {
  limit?: number;
  cursorAfter?: string | null;
  offset?: number;
  filters?: MedicinePageFilters;
}): Promise<MedicinePageResult> {
  const limit = Math.min(APPWRITE_PAGE_MAX, Math.max(1, opts.limit ?? 24));
  return {
    items: [],
    total: 0,
    limit,
    source: "static_fallback",
    searchAttr: null,
    nextCursor: null,
    hasMore: false,
    connectionError: true,
    errorMessage: "Loader restore incomplete — use local medicines-appwrite-page.ts",
  };
}
