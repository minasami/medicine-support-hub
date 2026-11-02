/**
 * Feature flag for the MedS Hub services marketplace (Phase 1). DEFAULT OFF.
 * VITE_MARKETPLACE_ENABLED=true → /services routes are registered and reachable.
 * Without it, no route, no network call and no collection is touched.
 */
const env = () => ((import.meta as any).env ?? {}) as Record<string, string | boolean | undefined>;
export function marketplaceEnabled(): boolean {
  return String(env().VITE_MARKETPLACE_ENABLED ?? "") === "true";
}
