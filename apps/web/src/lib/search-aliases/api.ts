/**
 * Client for the (not yet deployed) AWS search-alias API. Every call is a no-op unless the feature
 * flag is on AND an API URL is configured. Payloads carry no account id, email, name or Rx data.
 */
import { searchAliasApiUrl, searchAliasesEnabled } from "./flags";
import { sanitizeAliasQuery } from "./privacy";
import { allowClientAction, dailyAnonId, isPoorResult } from "./signals";
import type { SearchAlias, AliasStatus } from "./types";

export const SUGGESTIONS_PER_DAY = 5;
export const SIGNALS_PER_DAY = 20;

function base(): string | null {
  return searchAliasesEnabled() ? searchAliasApiUrl() : null;
}

async function post(path: string, body: unknown, jwt?: string): Promise<Response | null> {
  const url = base();
  if (!url) return null;
  return fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
    body: JSON.stringify(body),
  });
}

export type SuggestResult = "sent" | "disabled" | "rate_limited" | "invalid";

/** "Suggest a name": the user says query `q` should find product `canonicalId`. Lands as pending_review. */
export async function suggestAlias(q: string, canonicalId: number): Promise<SuggestResult> {
  if (!base()) return "disabled";
  const clean = sanitizeAliasQuery(q);
  if (!clean || !Number.isSafeInteger(canonicalId) || canonicalId <= 0) return "invalid";
  if (!allowClientAction("suggest", SUGGESTIONS_PER_DAY)) return "rate_limited";
  const res = await post("/search-aliases/suggestions", { q: clean, canonicalId, anon: dailyAnonId() });
  return res && res.ok ? "sent" : res && res.status === 429 ? "rate_limited" : "invalid";
}

/** Implicit signal: sent only after a poor search (no hit / clicked result below #3). Fire-and-forget. */
export function recordSearchClick(q: string, canonicalId: number, resultsTotal: number, clickRank: number | null): void {
  if (!base() || !isPoorResult(resultsTotal, clickRank)) return;
  const clean = sanitizeAliasQuery(q);
  if (!clean || !allowClientAction("signal", SIGNALS_PER_DAY)) return;
  void post("/search-aliases/signals", { q: clean, canonicalId, resultsTotal, clickRank, anon: dailyAnonId() }).catch(() => {});
}

/** Audit log for one alias (auto decisions included). */
export async function aliasHistory(jwt: string, id: string): Promise<import("./types").AliasAuditEvent[]> {
  const url = base();
  if (!url) return [];
  const res = await fetch(`${url}/search-aliases/${encodeURIComponent(id)}/history`, { headers: { authorization: `Bearer ${jwt}` } });
  if (!res.ok) throw new Error(`History request failed (${res.status})`);
  return (await res.json()).events;
}

/** Moderation queue (pharmacist/admin JWT required server-side). */
export async function listQueue(jwt: string, status: AliasStatus = "pending_review"): Promise<SearchAlias[] | null> {
  const url = base();
  if (!url) return null;
  const res = await fetch(`${url}/search-aliases/queue?status=${encodeURIComponent(status)}`, { headers: { authorization: `Bearer ${jwt}` } });
  if (!res.ok) throw new Error(`Queue request failed (${res.status})`);
  return (await res.json()).entries as SearchAlias[];
}

export async function reviewAlias(jwt: string, id: string, decision: "approved" | "rejected" | "revert", edits?: { aliases?: string[]; targets?: string[]; note?: string }): Promise<boolean> {
  const res = await post(`/search-aliases/${encodeURIComponent(id)}/review`, { decision, ...edits }, jwt);
  if (!res) return false;
  if (!res.ok) throw new Error(`Review failed (${res.status})`);
  return true;
}
