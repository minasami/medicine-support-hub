/**
 * Loads the published, pharmacist-reviewed interactions dataset from the static
 * site (no Appwrite reads). Until a reviewed file is published the loader returns
 * `null` and the UI shows a "being reviewed" state — it never falls back to
 * unreviewed or example data.
 */
import { buildIndex, type InteractionIndex } from "./core.ts";
import { validatePublished } from "./publish.ts";
import type { InteractionDataset } from "./types.ts";

export const INTERACTIONS_DATASET_URL = "/data/interactions/interactions.v1.json";
/** The file is published in pieces: an index, one chunk of records per file, and the review queue. */
export const INTERACTIONS_INDEX_URL = "/data/interactions/index.v1.json";

export type LoadedInteractions = { dataset: InteractionDataset; index: InteractionIndex } | null;

let cached: Promise<LoadedInteractions> | null = null;

const getJson = async (fetchImpl: typeof fetch, url: string) => {
  const res = await fetchImpl(url, { cache: "no-cache" });
  if (!res.ok) return null;
  const type = res.headers.get("content-type") || "";
  if (!type.includes("json")) return null; // SPA fallback HTML
  return res.json();
};

/** Assemble the dataset from the index, its record chunks and the review queue; null if it is not published. */
async function loadPieces(fetchImpl: typeof fetch): Promise<InteractionDataset | null> {
  const index = await getJson(fetchImpl, INTERACTIONS_INDEX_URL);
  const chunks = index?.records_index?.chunks;
  if (!index || !Array.isArray(chunks) || chunks.length === 0) return null;
  const parts = await Promise.all(chunks.map((c: { file: string }) => getJson(fetchImpl, `/data/interactions/${c.file}`)));
  if (parts.some((p) => !p)) return null;
  const records = parts.flatMap((p) => (Array.isArray(p?.records) ? p.records : []));
  // A missing chunk must never look like fewer interactions.
  if (records.length !== index.records_index.total) return null;
  const queue = index.records_index.queue_file ? await getJson(fetchImpl, `/data/interactions/${index.records_index.queue_file}`) : null;
  const { records_index: _ignored, ...rest } = index;
  return { ...rest, records, candidates: queue?.candidates || [], rejected: queue?.rejected || [] } as InteractionDataset;
}

async function loadSingle(fetchImpl: typeof fetch): Promise<InteractionDataset | null> {
  return (await getJson(fetchImpl, INTERACTIONS_DATASET_URL)) as InteractionDataset | null;
}

export function loadInteractions(fetchImpl: typeof fetch = fetch): Promise<LoadedInteractions> {
  if (cached) return cached;
  cached = (async () => {
    try {
      const dataset = (await loadPieces(fetchImpl)) || (await loadSingle(fetchImpl));
      if (!dataset) return null;
      // Must be a complete published file: approved-only records, disclaimer, valid citations, no dose text.
      if (validatePublished(dataset).length) return null;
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
