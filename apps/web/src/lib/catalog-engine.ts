/**
 * Catalog operations executed off the main thread (catalog-worker.ts), or inline as a fallback
 * when Web Workers are unavailable. Loads + verifies the signed catalog once per version
 * (local-catalog.ts), then answers queries from an in-memory CatalogSearchIndex.
 */
import { getLocalCatalog, peekLocalCatalog, readCatalogDerived, writeCatalogDerived, type CatalogSnapshot } from "./local-catalog";
import { CatalogSearchIndex, catalogRowToListItem, computeSearchKeys, isUsableSearchKeys, type CatalogSearchKeys, type SearchRequest } from "./catalog-search-core";
import approvedAliases from "../data/search-aliases.approved.json";
import seededMisspellings from "../data/search-misspellings.json";
import { buildAliasLookup } from "./search-aliases/aliases";
import { searchAliasesEnabled } from "./search-aliases/flags";
import type { SearchAlias } from "./search-aliases/types";

export type CatalogOp =
  | { op: "warm" }
  | { op: "status" }
  | { op: "search"; req: SearchRequest }
  | { op: "byId"; id: number }
  | { op: "byBarcode"; barcode: string; limit?: number }
  | { op: "company"; slug: string; query: string; limit: number; offset: number };

let index: CatalogSearchIndex | null = null;
let building: Promise<CatalogSearchIndex> | null = null;
let lastRefresh = 0;
const REFRESH_EVERY = 60_000;

async function buildIndex(snapshot: CatalogSnapshot): Promise<CatalogSearchIndex> {
  const cached = await readCatalogDerived<CatalogSearchKeys>("search-keys");
  let keys: CatalogSearchKeys;
  if (isUsableSearchKeys(cached, snapshot.version, snapshot.medicines.length)) {
    keys = cached;
  } else {
    keys = computeSearchKeys(snapshot.medicines, snapshot.version);
    void writeCatalogDerived("search-keys", keys);
  }
  const next = new CatalogSearchIndex(snapshot, keys);
  // Collaborative aliases: OFF by default; only pharmacist-approved entries are ever loaded.
  // The seeded typo list (data/search-misspellings.json) rides the same flag and the same lookup, so
  // one switch turns both off and every correction stays reversible by deleting its entry.
  if (searchAliasesEnabled()) {
    next.setAliases(buildAliasLookup([
      ...(approvedAliases.entries as SearchAlias[]),
      ...(seededMisspellings.entries as SearchAlias[]),
    ]));
  }
  return next;
}

async function ensureIndex(): Promise<CatalogSearchIndex> {
  if (index) {
    // Serve the current version immediately; pick up a newer signed version in the background.
    if (Date.now() - lastRefresh > REFRESH_EVERY && !building) {
      lastRefresh = Date.now();
      void getLocalCatalog().then(async snapshot => {
        if (index && snapshot.version !== index.version) index = await buildIndex(snapshot);
      }).catch(() => {});
    }
    return index;
  }
  if (!building) {
    building = (async () => {
      const snapshot = await getLocalCatalog();
      lastRefresh = Date.now();
      index = await buildIndex(snapshot);
      return index;
    })().finally(() => { building = null; });
  }
  return building;
}

export async function runCatalogOp(message: CatalogOp): Promise<unknown> {
  if (message.op === "status") {
    // Non-blocking: report what is loaded now and start loading in the background if needed.
    const snapshot = peekLocalCatalog();
    if (!snapshot) void getLocalCatalog().catch(() => {});
    return { version: snapshot?.version ?? null, rows: snapshot?.medicines.length ?? 0 };
  }
  if (message.op === "byId") {
    // A direct lookup need not wait for search keys or a full-text index of the entire snapshot.
    const snapshot = await getLocalCatalog();
    const row = snapshot.medicines.find(item => item.canonical_id === message.id);
    return row ? { ...catalogRowToListItem(row), catalog_data_as_of: snapshot.dataAsOf } : null;
  }
  const idx = await ensureIndex();
  switch (message.op) {
    case "warm":
      return { version: idx.version, rows: idx.size };
    case "search":
      return idx.search(message.req);
    case "byBarcode":
      return idx.byBarcode(message.barcode, message.limit);
    case "company": {
      const { items, total } = idx.company(message.slug, message.query);
      return { items: items.slice(message.offset, message.offset + message.limit), total };
    }
    default:
      throw new Error("Unknown catalog operation");
  }
}
