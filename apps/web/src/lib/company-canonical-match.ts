/**
 * Point a company page's product links at the signed catalog record.
 *
 * Live company-portfolio rows can carry a self-assigned id in the reserved synthetic band
 * (90000-99999) or no canonical id at all. Those ids open nothing: the product page resolves
 * signed-catalog ids only, so the link lands on "This product is not available in the public
 * catalog." The signed catalog already holds the same products under their real canonical ids,
 * so each row is matched to its catalog record by name: the link then opens the product page,
 * and the price shown is the catalog's, not the seeded row's.
 *
 * Pure matching here (no worker import), so it is unit tested; the catalog read is injected.
 */

export type CatalogNameRow = {
  canonical_id: number;
  name_en?: string | null;
  name_ar?: string | null;
  current_price_egp?: number | null;
};

export type ResolvableProductRow = {
  id: string;
  product_name?: string | null;
  name_en?: string | null;
  name_ar?: string | null;
  product_url: string | null;
  final_price: number | null;
};

/** Lowercase, drop parenthetical qualifiers ("Ivymegano (Dry Cough)"), collapse punctuation. */
export function normalizeProductName(value: string): string {
  return String(value || "")
    .replace(/\([^)]*\)/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .trim();
}

/**
 * Exact normalized match first. Otherwise the catalog name may carry a pack size the row does not
 * ("Charcomeg" vs "CHARCOMEG 30 CAPSULES"), so a catalog name that starts with the row name counts.
 * The reverse is deliberately not allowed: "Ivymegano-N" must not land on "Ivymegano 120 ML Syrup".
 */
export function matchCatalogRowByName(rows: CatalogNameRow[], name: string): CatalogNameRow | null {
  const target = normalizeProductName(name);
  if (!target) return null;
  let prefix: CatalogNameRow | null = null;
  for (const row of rows) {
    for (const candidate of [row.name_en, row.name_ar]) {
      const key = normalizeProductName(String(candidate || ""));
      if (!key) continue;
      if (key === target) return row;
      if (!prefix && key.startsWith(`${target} `)) prefix = row;
    }
  }
  return prefix;
}

/** Rows whose id cannot resolve to a signed-catalog product page. */
export function needsCanonicalResolution(id: string, productUrl: string | null | undefined): boolean {
  if (String(productUrl || "").includes("l~")) return true;
  const numeric = Number(id);
  if (!Number.isFinite(numeric)) return true;
  return numeric >= 90000 && numeric < 100000;
}

/**
 * Resolve rows against the catalog's own company page. Rows that already have a real canonical id
 * are returned untouched, and any failure returns the input unchanged, so the page can never get
 * worse than it is today.
 */
export async function resolveCompanyPortfolioLinks<T extends ResolvableProductRow>(
  companySlug: string,
  rows: T[],
  lookup?: (slug: string) => Promise<CatalogNameRow[] | null>,
): Promise<T[]> {
  if (!rows.length) return rows;
  const pending = rows.some((row) => needsCanonicalResolution(row.id, row.product_url));
  if (!pending) return rows;
  let catalogRows: CatalogNameRow[] | null = null;
  try {
    if (lookup) catalogRows = await lookup(companySlug);
    else {
      const { localCatalogCompany } = await import("./catalog-client");
      const page = await localCatalogCompany(companySlug, "", 100, 0);
      catalogRows = page ? page.items.map((row) => ({
        canonical_id: Number(row.canonical_id),
        name_en: row.name_en ?? null,
        name_ar: row.name_ar ?? null,
        current_price_egp: row.current_price_egp ?? null,
      })) : null;
    }
  } catch {
    return rows;
  }
  if (!catalogRows || !catalogRows.length) return rows;
  const usable = catalogRows.filter((row) => Number.isSafeInteger(row.canonical_id) && row.canonical_id > 0);
  if (!usable.length) return rows;
  return rows.map((row) => {
    if (!needsCanonicalResolution(row.id, row.product_url)) return row;
    const match = matchCatalogRowByName(usable, row.name_en || row.product_name || row.name_ar || "");
    if (!match) return row;
    const price = match.current_price_egp == null ? null : Number(match.current_price_egp);
    return {
      ...row,
      id: String(match.canonical_id),
      product_url: `/catalog/${match.canonical_id}`,
      final_price: Number.isFinite(price as number) ? (price as number) : row.final_price,
    };
  });
}
