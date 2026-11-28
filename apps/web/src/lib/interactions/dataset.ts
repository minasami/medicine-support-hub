/**
 * Loads the published, pharmacist-reviewed interactions dataset from the static
 * site (no Appwrite reads). Until a reviewed file is published the loader returns
 * `null` and the UI shows a "being reviewed" state — it never falls back to
 * unreviewed or example data.
 */
import { buildIndex, validateDataset, type InteractionIndex } from "./core.ts";
import type { InteractionDataset } from "./types.ts";

export const INTERACTIONS_DATASET_URL = "/data/interactions/interactions.v1.json";

export type LoadedInteractions = { dataset: InteractionDataset; index: InteractionIndex } | null;

let cached: Promise<LoadedInteractions> | null = null;

export function loadInteractions(fetchImpl: typeof fetch = fetch): Promise<LoadedInteractions> {
  if (cached) return cached;
  cached = (async () => {
    try {
      const res = await fetchImpl(INTERACTIONS_DATASET_URL, { cache: "no-cache" });
      if (!res.ok) return null;
      const type = res.headers.get("content-type") || "";
      if (!type.includes("json")) return null; // SPA fallback HTML
      const dataset = (await res.json()) as InteractionDataset;
      if (validateDataset(dataset).length) return null;
      // The published file must contain approved records only; anything else is refused outright.
      if (!dataset.records?.length || dataset.records.some((r) => r.review_status !== "approved")) return null;
      const index = buildIndex(dataset); // approved records only
      return { dataset, index };
    } catch {
      return null;
    }
  })();
  cached.then((v) => { if (!v) cached = null; });
  return cached;
}

export function resetInteractionsCacheForTesting(): void {
  cached = null;
}
