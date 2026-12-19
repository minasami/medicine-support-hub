import { isLiveCatalogQueryEnabled } from "./catalog-live-query-flag.ts";
/** One bounded, anonymous GET for cold public catalog visits. No SDK retries or account data. */
export const CATALOG_BRIDGE_DEADLINE_MS = 1_250;
/**
 * The first search of a cold visit is the slowest request a visitor ever makes: a cold TLS
 * connection, no warm Lambda, a page still loading its own chunks. It gets room to answer, so a
 * slow-but-working live catalog is not thrown away in favour of the snapshot. Later pages keep
 * the tight budget: the point is to lose the endless spinner, not to lose a working search.
 */
export const CATALOG_BRIDGE_FIRST_PAGE_DEADLINE_MS = 4_000;
/**
 * Once the snapshot is already on screen there is nothing left to wait for, so the live answer behind it
 * is allowed to run well past the first-page budget: it is an upgrade, not a blocker.
 */
export const CATALOG_BRIDGE_UPGRADE_DEADLINE_MS = 20_000;
const BACKOFF_MS = 30_000;
let retryAfter = 0;
type CatalogAnswer = { documents: unknown[]; total: number } | null;
const inFlight = new Map<string, Promise<CatalogAnswer>>();

export type CatalogLiveAbandon = {
  /** timeout: no answer inside the budget; http: non-2xx; shape: not a catalog page; network: fetch threw. */
  reason: "timeout" | "http" | "shape" | "network";
  status?: number;
  elapsedMs: number;
  timeoutMs: number;
  at: string;
  url: string;
};

let lastAbandon: CatalogLiveAbandon | null = null;

/** The most recent live answer this tab gave up on, for diagnostics. */
export function lastLiveAbandon(): CatalogLiveAbandon | null {
  return lastAbandon;
}

function recordAbandon(
  reason: CatalogLiveAbandon["reason"],
  startedAt: number,
  timeoutMs: number,
  href: string,
  status?: number,
): void {
  const record: CatalogLiveAbandon = {
    reason,
    elapsedMs: Date.now() - startedAt,
    timeoutMs,
    at: new Date().toISOString(),
    url: href,
  };
  if (status !== undefined) record.status = status;
  lastAbandon = record;
  // Giving up on a live answer means a visitor may see snapshot prices: never silent.
  console.warn(`[MSH][catalog-live] live catalog answer abandoned ${JSON.stringify(record)}`);
}

export function readPublicMedicines(
  endpoint: string,
  queries: string[],
  { fresh = false, timeoutMs = CATALOG_BRIDGE_DEADLINE_MS } = {},
): Promise<CatalogAnswer> {
  // One switch for every live catalogue read: search, browse, documents and product lookups all come
  // through here. Off by default, so browsing never asks the database for a connection.
  if (!isLiveCatalogQueryEnabled()) return Promise.resolve(null);
  if (!fresh && Date.now() < retryAfter) return Promise.resolve(null);
  const url = new URL(`${endpoint.replace(/\/$/, "")}/databases/medicine_support_hub/collections/medicines/documents`);
  for (const q of queries) url.searchParams.append("queries[]", q);
  const key = url.href;
  const current = inFlight.get(key);
  if (current) return current;
  const request = (async (): Promise<CatalogAnswer> => {
    const startedAt = Date.now();
    let abandoned = false;
    try {
      const res = await fetch(url, {
        credentials: "omit", signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        abandoned = true;
        recordAbandon("http", startedAt, timeoutMs, key, res.status);
        throw new Error(`Catalog HTTP ${res.status}`);
      }
      const body = await res.json();
      if (!Array.isArray(body?.documents) || !Number.isFinite(body.total) || body.total < 0) {
        abandoned = true;
        recordAbandon("shape", startedAt, timeoutMs, key, res.status);
        throw new Error("Unexpected catalog response");
      }
      retryAfter = 0;
      return { documents: body.documents, total: body.total };
    } catch (err) {
      if (!abandoned) {
        const name = err instanceof Error ? err.name : "";
        recordAbandon(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", startedAt, timeoutMs, key);
      }
      retryAfter = Date.now() + BACKOFF_MS;
      return null;
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}
