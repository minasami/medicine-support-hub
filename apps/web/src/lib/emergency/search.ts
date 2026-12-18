/**
 * Catalog search for the emergency screen, built to fail visibly instead of quietly.
 *
 * The catalog API has been returning 503 intermittently since 17 December 2026. A failed
 * lookup must never look like "this medicine does not exist": when the search cannot reach the
 * catalog it says so, and the emergency numbers stay on screen and stay tappable. The offline
 * signed catalog is tried first (it needs no network), then the live API through the same
 * bounded query the encyclopedia uses.
 *
 * No personal data goes in or comes out: the search takes a medicine name, returns catalog
 * rows, and stores nothing.
 */
import type { EmergencyProduct } from "./types.ts";

export const SEARCH_LIMIT = 8;
/**
 * Nobody should stand in front of a screen waiting for a spinner in an emergency: after this
 * long the search reports that the catalog cannot be reached, and the numbers stay on screen.
 */
export const SEARCH_DEADLINE_MS = 6_000;
/** Two characters minimum: one letter matches most of the 85.9k catalog. */
export const MIN_TERM_LENGTH = 2;

export type CatalogItemLike = {
  canonical_id?: number | null;
  $id?: string | null;
  name_ar?: string | null;
  name_en?: string | null;
  scientific_name?: string | null;
  ingredients?: string | null;
};

export type EmergencyCatalogPage = {
  items: CatalogItemLike[];
  /** The page could not be read from either source (API 5xx, offline, timeout). */
  connectionError?: boolean;
};

/** Injected in the page (real catalog) and in tests (fakes). */
export type EmergencyCatalogSearch = (term: string, limit: number) => Promise<EmergencyCatalogPage | null>;

export type EmergencySearchOutcome =
  | { kind: "idle" }
  | { kind: "results"; term: string; products: EmergencyProduct[] }
  | { kind: "no_results"; term: string }
  | { kind: "catalog_unavailable"; term: string };

/** Copy shown when the catalog cannot be reached. Says what still works, and what to do now. */
export const CATALOG_UNAVAILABLE_COPY = {
  ar: "تعذر الوصول إلى قائمة الأدوية الآن. هذا خلل في خدمة الكتالوج وليس معناه أن الدواء غير موجود. أرقام الطوارئ أعلى الصفحة تعمل دائمًا: إذا كان هناك تسمم، اتصل بـ123 الآن.",
  en: "The medicine list cannot be reached right now. This is a catalog service failure, not proof that the medicine does not exist. The emergency numbers at the top of the page always work: if this is a poisoning, call 123 now.",
} as const;

function toProduct(item: CatalogItemLike): EmergencyProduct | null {
  const nameAr = (item.name_ar || "").trim();
  const nameEn = (item.name_en || "").trim();
  if (!nameAr && !nameEn) return null;
  const id = String(item.canonical_id ?? item.$id ?? nameEn ?? nameAr);
  const ingredients = (item.scientific_name || item.ingredients || "").trim();
  return { id, nameAr, nameEn, ingredients };
}

/**
 * Search the catalog for a medicine name.
 * @param term what the person typed
 * @param search catalog lookup (local signed catalog first, then the live API)
 */
export async function searchEmergencyCatalog(
  term: string,
  search: EmergencyCatalogSearch,
  timeoutMs: number = SEARCH_DEADLINE_MS,
): Promise<EmergencySearchOutcome> {
  const query = term.trim();
  if (query.length < MIN_TERM_LENGTH) return { kind: "idle" };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let page: EmergencyCatalogPage | null;
  try {
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    page = await Promise.race([search(query, SEARCH_LIMIT).catch(() => null), deadline]);
  } catch {
    page = null;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!page) return { kind: "catalog_unavailable", term: query };

  const products: EmergencyProduct[] = [];
  const seen = new Set<string>();
  for (const item of page.items) {
    const product = toProduct(item);
    if (!product || seen.has(product.id)) continue;
    seen.add(product.id);
    products.push(product);
    if (products.length >= SEARCH_LIMIT) break;
  }

  // An empty page that came back with a connection error is a failed query, not an empty catalog.
  if (products.length === 0) {
    return page.connectionError ? { kind: "catalog_unavailable", term: query } : { kind: "no_results", term: query };
  }
  return { kind: "results", term: query, products };
}
