/**
 * Live Appwrite catalog links that must not be confused with the reserved
 * synthetic static ID band (90000–99999), where signed-catalog 90001 is
 * Hero Baby 1 and live medicines 90001–90018 are Maran Assa products.
 *
 * Bare /catalog/90001 and /drug/90001 stay on the signed/static path.
 * Live rows in that band use /catalog/l~{id} or /catalog/l~{id}~{name}.
 */

export const LIVE_CATALOG_PREFIX = "l~";
export const SYNTHETIC_STATIC_ID_MIN = 90000;
export const SYNTHETIC_STATIC_ID_MAX = 100000;

export function isSyntheticStaticCatalogId(
  id: number | string | null | undefined,
): boolean {
  const n = Number(id);
  return Number.isFinite(n) && n >= SYNTHETIC_STATIC_ID_MIN && n < SYNTHETIC_STATIC_ID_MAX;
}

export function isLiveKeyedCatalogId(id: string): boolean {
  return String(id || "").startsWith(LIVE_CATALOG_PREFIX);
}

export type LiveKeyedCatalogRef = {
  canonicalId: number;
  expectedName: string | null;
};

export function decodeCatalogRouteParam(value: string): string {
  let current = String(value || "").trim();
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

export function parseLiveKeyedCatalogId(id: string): LiveKeyedCatalogRef | null {
  const raw = decodeCatalogRouteParam(String(id || ""));
  if (!isLiveKeyedCatalogId(raw)) return null;
  const rest = raw.slice(LIVE_CATALOG_PREFIX.length);
  const sep = rest.indexOf("~");
  const idPart = sep >= 0 ? rest.slice(0, sep) : rest;
  const namePart = sep >= 0 ? rest.slice(sep + 1) : "";
  const canonicalId = Number(idPart);
  if (!Number.isSafeInteger(canonicalId) || canonicalId <= 0) return null;
  let expectedName: string | null = null;
  if (namePart) {
    try {
      expectedName = decodeURIComponent(namePart).trim() || null;
    } catch {
      expectedName = namePart.trim() || null;
    }
  }
  return { canonicalId, expectedName };
}

export function liveCatalogProductUrl(
  canonicalId: number | string,
  name?: string | null,
): string {
  const id = Number(canonicalId);
  if (!Number.isSafeInteger(id) || id <= 0) return "/medicines";
  const trimmed = String(name || "").trim();
  if (trimmed) return `/catalog/${LIVE_CATALOG_PREFIX}${id}~${encodeURIComponent(trimmed)}`;
  return `/catalog/${LIVE_CATALOG_PREFIX}${id}`;
}

export function normalizeCatalogTradeName(name: string): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function catalogNamesMatch(
  expected: string | null | undefined,
  nameEn?: string | null,
  nameAr?: string | null,
): boolean {
  const needle = normalizeCatalogTradeName(String(expected || ""));
  if (!needle) return false;
  return [nameEn, nameAr].some((value) => {
    const hay = normalizeCatalogTradeName(String(value || ""));
    return Boolean(hay) && hay === needle;
  });
}

export type CatalogRouteClass =
  | { kind: "live_id"; canonicalId: number; expectedName: string | null }
  | { kind: "legacy_med"; canonicalId: number }
  | { kind: "numeric_id"; canonicalId: number; preferLocalCatalog: boolean }
  | { kind: "name"; name: string }
  | { kind: "invalid" };

/**
 * Decide how a /catalog/:id, /drug/:id, or /medicines/:id param should be resolved.
 * Numeric IDs in the synthetic static band stay on the signed/static path so
 * /catalog/90001 and /drug/90001 cannot be rewritten to a live Maran row.
 */
export function publicCatalogRouteId(product: {
  canonical_id?: number | string | null;
  name_en?: string | null;
  name_ar?: string | null;
  id_source?: string | null;
}): string | null {
  const id = Number(product.canonical_id);
  if (product.id_source === "live_db" && isSyntheticStaticCatalogId(id)) {
    const name = String(product.name_en || product.name_ar || "").trim();
    return name ? `${LIVE_CATALOG_PREFIX}${id}~${name}` : `${LIVE_CATALOG_PREFIX}${id}`;
  }
  if (Number.isSafeInteger(id) && id > 0) return String(id);
  const fallback = String(product.canonical_id || "").trim();
  return fallback || null;
}

export function classifyCatalogRouteId(idOrName: string): CatalogRouteClass {
  const raw = decodeCatalogRouteParam(String(idOrName || "").trim());
  if (!raw) return { kind: "invalid" };

  const live = parseLiveKeyedCatalogId(raw);
  if (live) return { kind: "live_id", canonicalId: live.canonicalId, expectedName: live.expectedName };

  if (raw.startsWith("n~")) {
    let name = raw.slice(2);
    try {
      name = decodeURIComponent(name);
    } catch { /* keep raw slice */ }
    name = name.trim();
    return name ? { kind: "name", name } : { kind: "invalid" };
  }

  const legacy = /^med_(\d+)$/i.exec(raw);
  if (legacy) {
    const canonicalId = Number(legacy[1]);
    if (!Number.isSafeInteger(canonicalId) || canonicalId <= 0) return { kind: "invalid" };
    return { kind: "legacy_med", canonicalId };
  }

  if (/^\d+$/.test(raw)) {
    const canonicalId = Number(raw);
    if (!Number.isSafeInteger(canonicalId) || canonicalId <= 0) return { kind: "invalid" };
    return {
      kind: "numeric_id",
      canonicalId,
      preferLocalCatalog: isSyntheticStaticCatalogId(canonicalId),
    };
  }

  return { kind: "name", name: raw };
}

export function preferExactCatalogNameMatch<T extends {
  name_en?: string | null;
  name_ar?: string | null;
}>(searchKey: string, localItem: T | null, liveItem: T | null): T | null {
  const localExact = localItem && catalogNamesMatch(searchKey, localItem.name_en, localItem.name_ar);
  if (localExact) return localItem;
  const liveExact = liveItem && catalogNamesMatch(searchKey, liveItem.name_en, liveItem.name_ar);
  if (liveExact) return liveItem;
  return localItem;
}
