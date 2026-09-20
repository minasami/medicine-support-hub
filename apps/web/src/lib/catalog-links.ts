/**
 * Safe public links into the encyclopedia monograph.
 *
 * ID spaces:
 *   Static dataset canonical_id ≠ Appwrite live canonical_id.
 *   Synthetic static ranges (90000–99999, baby formulas, etc.) MUST never
 *   use bare /catalog/{id} — those numbers are occupied by unrelated live rows.
 *
 * Resolution order for product URLs:
 * 1. Synthetic static id + name → /catalog/n~{name}
 * 2. forceCatalogId + live_db (non-synthetic) → /catalog/{id}
 * 3. Mapped static → *different* live id → /catalog/{live}
 * 4. Trade name → /catalog/n~{name}
 * 5. Fallback search → /medicines#q=
 *
 * Generate the map:
 *   node scripts.export-appwrite-medicines.mjs
 *   node scripts/map-static-to-live-ids.mjs --write
 */

import { resolveLiveCanonicalIdSync } from "./canonical-id-map";
import { normalizeArabicDrugName } from "./arabic-fuzzy-match";

export type CatalogLinkSource = "live_db" | "static_dataset" | "unknown";

const NAME_PREFIX = "n~";

/** Static-only ID band used for formulas / seeded packs (collides with live). */
export function isSyntheticStaticCatalogId(
  id: number | string | null | undefined,
): boolean {
  const n = Number(id);
  return Number.isFinite(n) && n >= 90000 && n < 100000;
}

export function isNameKeyedCatalogId(id: string): boolean {
  return String(id || "").startsWith(NAME_PREFIX);
}

export function parseNameKeyedCatalogId(id: string): string | null {
  if (!isNameKeyedCatalogId(id)) return null;
  try {
    return decodeURIComponent(String(id).slice(NAME_PREFIX.length)).trim();
  } catch {
    return String(id).slice(NAME_PREFIX.length).trim();
  }
}

/** Normalize trade names (English + Arabic alef/taa/diacritics). */
export function normalizeTradeName(name: string): string {
  return normalizeArabicDrugName(name);
}

function isIdentityMap(
  staticId: number | string | null | undefined,
  liveId: number | string | null | undefined,
): boolean {
  if (staticId == null || liveId == null) return false;
  return String(staticId).trim() === String(liveId).trim();
}

function encodeCollectionValue(value: string): string {
  return encodeURIComponent(String(value || "").trim());
}

function companyRouteSlug(name: string): string {
  return String(name || "")
    .toLowerCase()
    .replace(/-[a-z0-9]{7,8}$/i, "")
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 80);
}

/** Same active ingredient (INN / scientific name). */
export function similarsCollectionUrl(inn: string): string {
  const value = String(inn || "").trim();
  if (!value) return "/medicines";
  return `/similars/${encodeCollectionValue(value)}`;
}

export function genericCollectionUrl(inn: string): string {
  return similarsCollectionUrl(inn);
}

/** Same medication class. */
export function alternativesCollectionUrl(drugClass: string): string {
  const value = String(drugClass || "").trim();
  if (!value) return "/medicines";
  return `/alternatives/${encodeCollectionValue(value)}`;
}

/** Company profile when a slug can be derived; else manufacturer collection. */
export function companyCollectionUrl(name: string): string {
  const value = String(name || "").trim();
  if (!value) return "/companies";
  const slug = companyRouteSlug(value);
  if (slug) return `/companies/${encodeURIComponent(slug)}`;
  return `/company-products/${encodeCollectionValue(value)}`;
}

/**
 * Build monograph URL.
 */
export function encyclopediaProductUrl(options: {
  nameEn?: string | null;
  nameAr?: string | null;
  canonicalId?: number | string | null;
  idSource?: CatalogLinkSource;
  forceCatalogId?: boolean;
}): string {
  const name = String(options.nameEn || options.nameAr || "").trim();
  const id = options.canonicalId;
  const source = options.idSource || "unknown";

  if (isSyntheticStaticCatalogId(id)) {
    if (name) {
      return `/catalog/${NAME_PREFIX}${encodeURIComponent(name)}`;
    }
    return `/medicines#q=${encodeURIComponent(String(id))}`;
  }

  if (
    options.forceCatalogId &&
    source === "live_db" &&
    id != null &&
    String(id).trim() !== "" &&
    !isSyntheticStaticCatalogId(id)
  ) {
    return `/catalog/${encodeURIComponent(String(id))}`;
  }

  if (
    source === "live_db" &&
    id != null &&
    String(id).trim() !== "" &&
    !isSyntheticStaticCatalogId(id)
  ) {
    return `/catalog/${encodeURIComponent(String(id))}`;
  }

  const mapped = resolveLiveCanonicalIdSync({
    staticId: id,
    nameEn: options.nameEn,
    nameAr: options.nameAr,
  });
  if (
    mapped != null &&
    !isIdentityMap(id, mapped) &&
    !isSyntheticStaticCatalogId(mapped)
  ) {
    return `/catalog/${encodeURIComponent(String(mapped))}`;
  }

  if (name) {
    return `/catalog/${NAME_PREFIX}${encodeURIComponent(name)}`;
  }

  if (id != null && String(id).trim() !== "") {
    return `/medicines#q=${encodeURIComponent(String(id))}`;
  }

  return "/medicines";
}

export function encyclopediaSearchUrl(query: string): string {
  const q = String(query || "").trim();
  if (!q) return "/medicines";
  return `/medicines?q=${encodeURIComponent(q)}`;
}

export function readEncyclopediaQueryFromLocation(
  loc: { search?: string; hash?: string } = typeof window !== "undefined"
    ? window.location
    : {},
): string {
  const search = String(loc.search || "");
  const hash = String(loc.hash || "").replace(/^#/, "");

  const fromSearch = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  const qSearch = (fromSearch.get("q") || fromSearch.get("query") || "").trim();
  if (qSearch) return qSearch;

  if (!hash) return "";
  if (hash.includes("=")) {
    const fromHash = new URLSearchParams(hash);
    return (fromHash.get("q") || fromHash.get("query") || "").trim();
  }
  return decodeURIComponent(hash).trim();
}

export type EncyclopediaFilterParams = {
  manufacturer: string;
  scientificName: string;
  drugClass: string;
  route: string;
  category: string;
  verifiedOnly: boolean;
  medCareOnly: boolean;
};

export const emptyEncyclopediaFilterParams: EncyclopediaFilterParams = {
  manufacturer: "",
  scientificName: "",
  drugClass: "",
  route: "",
  category: "",
  verifiedOnly: false,
  medCareOnly: false,
};

function firstParam(params: URLSearchParams, keys: string[]): string {
  for (const key of keys) {
    const value = (params.get(key) || "").trim();
    if (value) return value;
  }
  return "";
}

export function readEncyclopediaFiltersFromLocation(
  loc: { search?: string; hash?: string } = typeof window !== "undefined"
    ? window.location
    : {},
): EncyclopediaFilterParams {
  const search = String(loc.search || "");
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return {
    manufacturer: firstParam(params, ["company", "manufacturer"]),
    scientificName: firstParam(params, ["inn", "scientificName", "scientific_name"]),
    drugClass: firstParam(params, ["class", "drugClass", "drug_class"]),
    route: firstParam(params, ["route"]),
    category: firstParam(params, ["category"]),
    verifiedOnly: params.get("verifiedOnly") === "true" || params.get("verified") === "1",
    medCareOnly:
      params.get("medCare") === "1" ||
      params.get("medCareOnly") === "true",
  };
}

export function encyclopediaFilteredUrl(
  filters: Partial<EncyclopediaFilterParams> = {},
  query = "",
): string {
  const params = new URLSearchParams();
  const q = String(query || "").trim();
  if (q) params.set("q", q);
  if (filters.manufacturer?.trim()) params.set("company", filters.manufacturer.trim());
  if (filters.scientificName?.trim()) params.set("inn", filters.scientificName.trim());
  if (filters.drugClass?.trim()) params.set("class", filters.drugClass.trim());
  if (filters.route?.trim()) params.set("route", filters.route.trim());
  if (filters.category?.trim()) params.set("category", filters.category.trim());
  if (filters.verifiedOnly) params.set("verifiedOnly", "true");
  if (filters.medCareOnly) params.set("medCare", "1");
  const qs = params.toString();
  return qs ? `/medicines?${qs}` : "/medicines";
}

export function syncEncyclopediaFilterUrl(
  query: string,
  filters: Partial<EncyclopediaFilterParams> = {},
) {
  if (typeof window === "undefined") return;
  try {
    const next = encyclopediaFilteredUrl(filters, query);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current === next || current === `${next}/`) return;
    window.history.replaceState(null, "", next);
  } catch {
    /* ignore */
  }
}

/** Live rows that are empty stubs colliding with static IDs. */
export function isPlaceholderCatalogProduct(product: {
  name_en?: string | null;
  name_ar?: string | null;
  scientific_name?: string | null;
  current_price_egp?: number | null;
}): boolean {
  const en = String(product.name_en || "");
  const ar = String(product.name_ar || "");
  if (/^Medicine Catalog Product\s*#/i.test(en)) return true;
  if (/مستحضر دوائي\s*#/.test(ar)) return true;
  if (/^Active Pharmaceutical Ingredients$/i.test(String(product.scientific_name || ""))) {
    if (
      (!product.current_price_egp || Number(product.current_price_egp) === 0) &&
      /^Medicine Catalog Product/i.test(en)
    ) {
      return true;
    }
  }
  return false;
}
