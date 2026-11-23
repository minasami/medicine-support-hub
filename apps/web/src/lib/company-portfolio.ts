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

const HIDDEN_LIFECYCLES = new Set([
  "archived",
  "withdrawn",
  "rejected",
  "draft",
  "pending_review",
]);

export type CompanyPortfolioRow = {
  canonical_id: number | null;
  product_name: string;
  name_en: string;
  name_ar: string;
  manufacturer: string;
  current_price_egp: number | null;
};

function text(value: unknown): string {
  return String(value || "").trim();
}

export function isListedCompanyMedicine(doc: Record<string, unknown>, expectedSlug: string): boolean {
  const slug = text(doc.company_slug).toLowerCase();
  if (slug !== String(expectedSlug || "").trim().toLowerCase()) return false;
  if (doc.is_hidden === true) return false;
  const status = text(doc.lifecycle_status).toLowerCase();
  if (status && HIDDEN_LIFECYCLES.has(status)) return false;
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
    .sort((a, b) => (a.canonical_id || 0) - (b.canonical_id || 0));
}

/**
 * Prefer a live company_slug catalog page over the static dataset typo
 * fallback when the relationship table is empty.
 */
export function shouldUseCatalogMedicines(relationshipCount: number, catalogCount: number): boolean {
  return relationshipCount === 0 && catalogCount > 0;
}

export function capCompanyPortfolioPageSize(limit: number, fallback = 60): number {
  const n = Number(limit);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(COMPANY_PORTFOLIO_PAGE_MAX, Math.max(1, Math.floor(n)));
}
