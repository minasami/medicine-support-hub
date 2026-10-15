import { normalizeSearchKey } from "../arabic-normalize";
import type { SearchAlias } from "./types";

/** Only pharmacist-approved or safety-gated auto-approved entries are ever used for ranking. */
export function approvedOnly(entries: SearchAlias[]): SearchAlias[] {
  return (entries || []).filter(e => e && (e.status === "approved" || e.status === "auto_approved") && e.aliases?.length && e.targets?.length);
}

/** Test/eval only: pretend every entry is approved. Never used by the app. */
export function asApprovedForEval(entries: SearchAlias[]): SearchAlias[] {
  return entries.map(e => ({ ...e, status: "approved" as const }));
}

export type AliasLookup = (normalizedQuery: string) => string[];

/** Build a lookup from a normalised whole query to normalised target prefixes (approved entries only). */
export function buildAliasLookup(entries: SearchAlias[]): AliasLookup {
  const map = new Map<string, Set<string>>();
  for (const e of approvedOnly(entries)) {
    const targets = e.targets.map(t => normalizeSearchKey(t)).filter(Boolean);
    for (const a of e.aliases) {
      const k = normalizeSearchKey(a);
      if (!k) continue;
      const set = map.get(k) || new Set<string>();
      targets.forEach(t => set.add(t));
      map.set(k, set);
    }
  }
  return (q: string) => [...(map.get(q) || [])];
}
