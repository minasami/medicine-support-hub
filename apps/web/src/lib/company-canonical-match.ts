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
 * Resolve rows by searching the signed catalog for the row's own name. Rows that already have a real
 * canonical id are untouched, and any failure returns the input unchanged, so the page can never get
 * worse than it is today.
 */
export async function resolveCompanyPortfolioLinks<T extends ResolvableProductRow>(
  rows: T[],
  search?: (name: string) => Promise<CatalogNameRow[] | null>,
): Promise<T[]> {
  if (!rows.length) return rows;
  if (!rows.some((row) => needsCanonicalResolution(row.id, row.product_url))) return rows;

  let lookup = search;
  if (!lookup) {
    lookup = async (name: string) => {
      const { searchLocalCatalog } = await import("./catalog-client");
      const res = await searchLocalCatalog({ term: name, limit: 8 });
      if (!res || !Array.isArray(res.items)) return null;
      return res.items.map((item) => ({
        canonical_id: Number((item as { canonical_id?: number; id?: number | string }).canonical_id ?? (item as { id?: number | string }).id),
        name_en: (item as { name_en?: string | null }).name_en ?? null,
        name_ar: (item as { name_ar?: string | null }).name_ar ?? null,
        current_price_egp: (item as { current_price_egp?: number | null }).current_price_egp ?? null,
      }));
    };
  }

  const cache = new Map<string, CatalogNameRow[]>();
  const out: T[] = [];
  for (const row of rows) {
    if (!needsCanonicalResolution(row.id, row.product_url)) { out.push(row); continue; }
    const name = row.name_en || row.product_name || row.name_ar || "";
    const key = normalizeProductName(name);
    let candidates = cache.get(key);
    if (candidates === undefined) {
      try {
        candidates = (await lookup(name)) ?? [];
      } catch {
        candidates = [];
      }
      cache.set(key, candidates);
    }
    const usable = candidates.filter((row2) => Number.isSafeInteger(row2.canonical_id) && row2.canonical_id > 0);
    const match = usable.length ? matchCatalogRowByName(usable, name) : null;
    if (!match) { out.push(row); continue; }
    const price = match.current_price_egp == null ? null : Number(match.current_price_egp);
    out.push({
      ...row,
      id: String(match.canonical_id),
      product_url: `/catalog/${match.canonical_id}`,
      final_price: Number.isFinite(price as number) ? (price as number) : row.final_price,
    });
  }
  return out;
}
