/**
 * Kill switch for the background live catalogue query.
 *
 * Off by default: the public catalogue pages are answered from the verified S3 snapshot and never call
 * the live AWS catalogue API, so a starved database is not asked for connections it cannot serve.
 * Set VITE_CATALOG_LIVE_QUERY_ENABLED=true at build time to restore live-first behaviour.
 */
export const isLiveCatalogQueryEnabled = (): boolean =>
  (import.meta as any).env?.VITE_CATALOG_LIVE_QUERY_ENABLED === "true";
