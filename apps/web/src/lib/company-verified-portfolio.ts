/**
 * Company-page portfolio rows from `company_verified_medicine_products` (the company's own, admin-approved
 * workspace products), plus the merge with the public-catalog rows (`medicines`) already shown on the page.
 *
 * Why this exists: the B2B order picker only offered public `medicines` rows, but b2b-service also accepts
 * a product that exists ONLY in the company's own portfolio (functions/b2b-service/src/portfolio.js). A
 * supplier whose price list lives in company_verified_medicine_products could not pick any product.
 *
 * Identity = `canonical_id`, the same key the server check uses (it looks a product up by canonical_id AND
 * company_slug in both collections). A row is listed here under the same rules as the server:
 *   company_slug matches, status === "active", and a commercial name (EN, else AR) exists.
 * Pure functions only (no Appwrite import) so they run under `node --test`.
 */
import {
  capCompanyPortfolioPageSize,
  type CompanyPortfolioRow,
} from "./company-portfolio.ts";

function text(value: unknown): string {
  return String(value ?? "").trim();
}

/** Same id rule as b2b-service parseCanonicalId: a positive integer of at most 12 digits. */
export function portfolioCanonicalId(value: unknown): number | null {
  const raw = text(value);
  if (!/^[1-9]\d{0,11}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/** Mirrors the server rule in portfolio.js (`status === "active"`, company_slug match, a name). */
export function isListedVerifiedProduct(doc: Record<string, unknown>, expectedSlug: string): boolean {
  const slug = text(expectedSlug).toLowerCase();
  if (!slug || text(doc.company_slug).toLowerCase() !== slug) return false;
  if (text(doc.status) !== "active") return false;
  return Boolean(text(doc.commercial_name_en) || text(doc.commercial_name_ar));
}

export function mapVerifiedProductToRow(doc: Record<string, unknown>): CompanyPortfolioRow {
  const name = text(doc.commercial_name_en) || text(doc.commercial_name_ar);
  return {
    canonical_id: portfolioCanonicalId(doc.canonical_id),
    product_name: name,
    name_en: text(doc.commercial_name_en) || name,
    name_ar: text(doc.commercial_name_ar),
    manufacturer: text(doc.manufacturer),
    // company_verified_medicine_products has no price attribute: never invent one.
    current_price_egp: null,
  };
}

/** Listed rows of one page of documents, sorted by name (the read is not ordered server-side). */
export function listVerifiedProductsFromDocuments(
  documents: Array<Record<string, unknown>>,
  expectedSlug: string,
): CompanyPortfolioRow[] {
  return documents
    .filter((doc) => isListedVerifiedProduct(doc, expectedSlug))
    .map(mapVerifiedProductToRow)
    .sort((a, b) => {
      const byName = a.name_en.localeCompare(b.name_en, "en", { sensitivity: "base" });
      return byName !== 0 ? byName : (a.canonical_id || 0) - (b.canonical_id || 0);
    });
}

export type VerifiedProductsPage = {
  products: CompanyPortfolioRow[];
  rawFetched: number;
  fetched: number;
  /** Listed rows seen so far (offset + this page), a lower bound until the last page. */
  total: number;
  hasMore: boolean;
};

export function summarizeVerifiedProductsPage(
  documents: Array<Record<string, unknown>>,
  expectedSlug: string,
  offset: number,
  limit: number,
  resultTotal: number,
): VerifiedProductsPage {
  const pageSize = capCompanyPortfolioPageSize(limit);
  const start = Number.isFinite(Number(offset)) ? Math.max(0, Math.floor(Number(offset))) : 0;
  const products = listVerifiedProductsFromDocuments(documents, expectedSlug);
  const rawFetched = documents.length;
  const filteredOut = Math.max(0, rawFetched - products.length);
  const total = Number.isFinite(resultTotal) ? Math.max(0, resultTotal) : start + rawFetched;
  return {
    products,
    rawFetched,
    fetched: products.length,
    total: Math.max(products.length, total - filteredOut),
    hasMore: rawFetched >= pageSize,
  };
}

export type VerifiedListFn = (queries: { slug: string; limit: number; offset: number }) => Promise<{
  documents: unknown[];
  total?: number;
}>;

/**
 * ONE capped read of one page, by the existing company_slug index (no scan, no full-collection read).
 * `status` has no index on this collection, so non-active rows are filtered here, like the server does.
 */
export async function loadVerifiedProductsPage(
  companySlug: string,
  offset: number,
  limit: number,
  listFn: VerifiedListFn,
): Promise<VerifiedProductsPage> {
  const slug = text(companySlug).toLowerCase();
  const empty: VerifiedProductsPage = { products: [], rawFetched: 0, fetched: 0, total: 0, hasMore: false };
  if (!slug) return empty;
  const pageSize = capCompanyPortfolioPageSize(limit);
  const start = Number.isFinite(Number(offset)) ? Math.max(0, Math.floor(Number(offset))) : 0;
  const result = await listFn({ slug, limit: pageSize, offset: start });
  const documents = (result?.documents || []) as Array<Record<string, unknown>>;
  const total = typeof result?.total === "number" ? result.total : start + documents.length;
  return summarizeVerifiedProductsPage(documents, slug, start, pageSize, total);
}

type KeyedRow = { canonical_id?: number | string | null; id?: string | null; product_name?: string | null; name_en?: string | null };

/**
 * Row identity on the company page: the canonical id when there is one. Page rows (Product) carry it as
 * `id` (= String(canonical_id || product_name)), so `id` is the second choice, then the name.
 */
export function portfolioRowKey(row: KeyedRow): string {
  return String(row.canonical_id || row.id || row.product_name || row.name_en || "");
}

/**
 * Own-portfolio rows first, then public-catalog rows; a product in both (same canonical id) appears once,
 * as the portfolio row. Order inside each group is kept. Returns the merged rows and how many public rows
 * were dropped as duplicates (used to keep the "showing X of Y" total honest).
 */
export function mergePortfolioRows<T extends KeyedRow>(
  portfolio: T[],
  catalog: T[],
  /** Optional: fill what the portfolio row lacks (e.g. the public catalog price) from the duplicate public row. */
  fillFromPublic?: (own: T, publicRow: T) => T,
): { rows: T[]; duplicates: number } {
  const seen = new Map<string, number>();
  const rows: T[] = [];
  let duplicates = 0;
  for (const row of portfolio) {
    const key = portfolioRowKey(row);
    if (!key || seen.has(key)) continue;
    seen.set(key, rows.length);
    rows.push(row);
  }
  const ownCount = rows.length;
  for (const row of catalog) {
    const key = portfolioRowKey(row);
    if (!key) continue;
    const at = seen.get(key);
    if (at !== undefined) {
      duplicates += 1;
      if (fillFromPublic && at < ownCount) rows[at] = fillFromPublic(rows[at], row);
      continue;
    }
    seen.set(key, rows.length);
    rows.push(row);
  }
  return { rows, duplicates };
}

/** "Showing X of Y": own portfolio + public catalog, minus products counted in both. */
export function combinedPortfolioTotal(verifiedTotal: number, catalogTotal: number, duplicates: number, loaded: number): number {
  const sum = Math.max(0, verifiedTotal) + Math.max(0, catalogTotal) - Math.max(0, duplicates);
  return Math.max(loaded, sum);
}
