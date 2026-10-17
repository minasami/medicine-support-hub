/**
 * Feature flag for collaborative search aliases. DEFAULT OFF.
 * VITE_SEARCH_ALIASES_ENABLED=true  → approved aliases are used in ranking and the suggestion UI shows.
 * VITE_SEARCH_ALIAS_API_URL          → AWS endpoint (not deployed); without it nothing is sent anywhere.
 */
const env = () => ((import.meta as any).env ?? {}) as Record<string, string | boolean | undefined>;
export function searchAliasesEnabled(): boolean {
  return String(env().VITE_SEARCH_ALIASES_ENABLED ?? "") === "true";
}
export function searchAliasApiUrl(): string | null {
  const v = String(env().VITE_SEARCH_ALIAS_API_URL ?? "").trim();
  return v ? v.replace(/\/+$/, "") : null;
}
