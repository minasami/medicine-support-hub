/**
 * Public company-page portfolio helpers.
 *
 * The company page used to prefer medicine_company_relationships and, when
 * that collection was empty, fall back to the bundled 2000-row static
 * dataset. Live catalog medicines keyed by company_slug were never queried,
 * so a company like Maran Assa (18 active medicines in Appwrite) could show
 * only a few stale typo rows from the static file.
 */

export const COMPANY_PORTFOLIO_PAGE_MAX = 100;
export const LISTED_LIFECYCLES = new Set(["", "active", "published"]);

export type CompanyPortfolioRow = {
  canonical_id: number | null;
  product_name: string;
  name_en: string;
  name_ar: string;
  manufacturer: string;
  current_price_egp: number | null;
};

export type CompanyMedicinesQuerySpec = {
  slug: string;
  limit: number;
  offset: number;
};

export type CompanyMedicinesPageTotals = {
  products: CompanyPortfolioRow[];
  rawFetched: number;
  fetched: number;
  total: number;
  hasMore: boolean;
};

function text(value: unknown): string {
  return String(value || "").trim();
}

export function isMergedCompanyMedicine(doc: Record<string, unknown>): boolean {
  if (text(doc.merged_into_id)) return true;
  return doc.merged_into_canonical_id !== null && doc.merged_into_canonical_id !== undefined;
}

export function isListedCompanyMedicine(doc: Record<string, unknown>, expectedSlug: string): boolean {
  const expected = text(expectedSlug).toLowerCase();
  if (!expected) return false;
  if (text(doc.company_slug).toLowerCase() !== expected) return false;
  if (doc.is_hidden === true) return false;
  if (isMergedCompanyMedicine(doc)) return false;
  const status = text(doc.lifecycle_status).toLowerCase();
  if (!LISTED_LIFECYCLES.has(status)) return false;
  const name = text(doc.name_en) || text(doc.name_ar) || text(doc.product_name);
  return Boolean(name);
}

export function mapCompanyMedicineToRow(doc: Record<string, unknown>): CompanyPortfolioRow {
  const canonicalId = Number(doc.canonical_id);
  const name = text(doc.name_en) || text(doc.product_name) || text(doc.name_ar);
  const price = doc.current_price_egp == null || doc.current_price_egp === ""
    ? null
    : Number(doc.current_price_egp);
  return {
    canonical_id: Number.isSafeInteger(canonicalId) && canonicalId > 0 ? canonicalId : null,
    product_name: name,
    name_en: text(doc.name_en) || name,
    name_ar: text(doc.name_ar),
    manufacturer: text(doc.manufacturer) || text(doc.company_name),
    current_price_egp: Number.isFinite(price as number) ? (price as number) : null,
  };
}

export function listCompanyMedicinesFromDocuments(
  documents: Array<Record<string, unknown>>,
  expectedSlug: string,
): CompanyPortfolioRow[] {
  return documents
    .filter((doc) => isListedCompanyMedicine(doc, expectedSlug))
    .map(mapCompanyMedicineToRow)
    .sort((a, b) => {
      const byName = a.name_en.localeCompare(b.name_en, "en", { sensitivity: "base" });
      if (byName !== 0) return byName;
      return (a.canonical_id || 0) - (b.canonical_id || 0);
    });
}

/**
 * Use the live medicines-by-slug page when the relationship table is empty
 * and the catalog query either listed products or confirmed that the company
 * has catalog rows (including all-hidden sets, which must not fall back to
 * stale static typo rows).
 */
export function shouldUseCatalogMedicines(
  relationshipCount: number,
  listedCount: number,
  rawFetched = 0,
): boolean {
  return relationshipCount === 0 && (listedCount > 0 || rawFetched > 0);
}

export function capCompanyPortfolioPageSize(limit: number, fallback = 60): number {
  const n = Number(limit);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(COMPANY_PORTFOLIO_PAGE_MAX, Math.max(1, Math.floor(n)));
}

export function companyMedicinesQuerySpec(
  slug: string,
  offset = 0,
  limit = 60,
): CompanyMedicinesQuerySpec | null {
  const normalized = text(slug).toLowerCase();
  if (!normalized) return null;
  const rawOffset = Number(offset);
  return {
    slug: normalized,
    limit: capCompanyPortfolioPageSize(limit),
    offset: Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0,
  };
}

export function visibleCompanyMedicinesTotal(args: {
  offset: number;
  pageSize: number;
  rawFetched: number;
  listedCount: number;
  resultTotal: number;
}): number {
  const listed = Math.max(0, args.listedCount);
  if (args.offset === 0 && args.rawFetched < args.pageSize) return listed;
  const filteredOut = Math.max(0, args.rawFetched - listed);
  const resultTotal = Number.isFinite(args.resultTotal) ? Math.max(0, args.resultTotal) : listed;
  return Math.max(listed, resultTotal - filteredOut);
}

export function hasMoreCompanyMedicines(rawFetched: number, pageSize: number): boolean {
  return rawFetched >= pageSize;
}

export function summarizeCompanyMedicinesPage(
  documents: Array<Record<string, unknown>>,
  expectedSlug: string,
  offset: number,
  limit: number,
  resultTotal: number,
): CompanyMedicinesPageTotals {
  const spec = companyMedicinesQuerySpec(expectedSlug, offset, limit);
  const pageSize = spec?.limit ?? capCompanyPortfolioPageSize(limit);
  const products = listCompanyMedicinesFromDocuments(documents, expectedSlug);
  const rawFetched = documents.length;
  return {
    products,
    rawFetched,
    fetched: products.length,
    total: visibleCompanyMedicinesTotal({
      offset: spec?.offset ?? 0,
      pageSize,
      rawFetched,
      listedCount: products.length,
      resultTotal,
    }),
    hasMore: hasMoreCompanyMedicines(rawFetched, pageSize),
  };
}

export function filterCompanyPortfolioRows<T extends {
  name_en?: string | null;
  name_ar?: string | null;
  product_name?: string | null;
  manufacturer?: string | null;
  company_name?: string | null;
  generic_name?: string | null;
}>(rows: T[], search: string): T[] {
  const needle = String(search || "").trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((row) => {
    const haystack = [
      row.name_en,
      row.name_ar,
      row.product_name,
      row.manufacturer,
      row.company_name,
      row.generic_name,
    ].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
}
