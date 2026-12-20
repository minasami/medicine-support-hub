/**
 * Loads the canonical ID map only from components that can render a live
 * product link, instead of from the global layout on every route.
 *
 * The map is 5.2 MB decoded (1.48 MB brotli) and the layout wraps every page,
 * so prefetching there made the home page, the emergency page and every other
 * route download it for nothing. See canonical-id-map.ts for the loader.
 */
import { useEffect } from "react";

import { prefetchCanonicalIdMap } from "./canonical-id-map";

export function useCanonicalIdMapPrefetch(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    prefetchCanonicalIdMap();
  }, [enabled]);
}
