/**
 * Safe public links into the encyclopedia monograph.
 *
 * ID spaces:
 *   Static dataset canonical_id ≠ Appwrite live canonical_id.
 *   Synthetic static ranges (90000–99999, baby formulas, etc.) MUST never
 *   use bare /catalog/{id} — those numbers are occupied by unrelated live rows.
 *
 * Public product URLs require an explicit live namespace or reviewed static mapping evidence.
 * Unknown/unverified identities return null; callers render no product link.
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

/** Filterable manufacturer collection (sort / form / INN), not the SEO profile. */
export function companyProductsFilterUrl(name: string): string {
  const value = String(name || "").trim();
  if (!value) return "/companies";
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
}): string | null {
  const id = Number(options.canonicalId);
  // Numeric ranges do not define namespaces. An explicitly live ID is live even in the old static band.
  if (options.idSource === "live_db" && Number.isSafeInteger(id) && id > 0) return `/catalog/${id}`;
  if (options.idSource !== "static_dataset") return null;
  const mapped = resolveLiveCanonicalIdSync({ staticId: options.canonicalId,
    nameEn: options.nameEn, nameAr: options.nameAr });
  // No name-keyed fallback: a name can resolve to a different pack/product too.
  return mapped == null ? null : `/catalog/${mapped}`;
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

export {
  emptyEncyclopediaFilterParams,
  encyclopediaFilteredUrl,
  readEncyclopediaFiltersFromLocation,
  syncEncyclopediaFilterUrl,
  type EncyclopediaFilterParams,
} from "./encyclopedia-filters";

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
