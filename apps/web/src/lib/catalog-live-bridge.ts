/** One bounded, anonymous GET for cold public catalog visits. No SDK retries or account data. */
export const CATALOG_BRIDGE_DEADLINE_MS = 1_250;
const BACKOFF_MS = 30_000;
let retryAfter = 0;
type CatalogAnswer = { documents: unknown[]; total: number } | null;
const inFlight = new Map<string, Promise<CatalogAnswer>>();

export function readPublicMedicines(
  endpoint: string,
  queries: string[],
  { fresh = false, timeoutMs = CATALOG_BRIDGE_DEADLINE_MS } = {},
): Promise<CatalogAnswer> {
  if (!fresh && Date.now() < retryAfter) return Promise.resolve(null);
  const url = new URL(`${endpoint.replace(/\/$/, "")}/databases/medicine_support_hub/collections/medicines/documents`);
  for (const q of queries) url.searchParams.append("queries[]", q);
  const key = url.href;
  const current = inFlight.get(key);
  if (current) return current;
  const request = (async (): Promise<CatalogAnswer> => {
    try {
      const res = await fetch(url, {
        credentials: "omit", signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`Catalog HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body?.documents) || !Number.isFinite(body.total) || body.total < 0) {
        throw new Error("Unexpected catalog response");
      }
      retryAfter = 0;
      return { documents: body.documents, total: body.total };
    } catch {
      retryAfter = Date.now() + BACKOFF_MS;
      return null;
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}
