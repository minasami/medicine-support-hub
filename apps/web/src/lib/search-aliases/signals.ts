/**
 * Implicit "query → click" signals. A signal is only emitted when a search had no or poor results
 * (the clicked product was not in the top 3) and the user then opened a product. Aggregation into
 * alias CANDIDATES happens server-side with the same thresholds (aggregateSignals is shared).
 * Nothing identifies a person: the client sends a rotating daily random id, never the account id.
 */
import { sanitizeAliasQuery } from "./privacy";

export type ClickSignal = { q: string; canonicalId: number; resultsTotal: number; clickRank: number | null; anon: string; day: string };
export type Thresholds = { minDistinctUsers: number; minShare: number; maxPerAnonPerDay: number; maxQueriesPerAnonPerDay: number };
export const DEFAULT_THRESHOLDS: Thresholds = { minDistinctUsers: 5, minShare: 0.6, maxPerAnonPerDay: 1, maxQueriesPerAnonPerDay: 20 };

/** Was this search "poor" enough that the click teaches us something? */
export function isPoorResult(resultsTotal: number, clickRank: number | null): boolean {
  return resultsTotal === 0 || clickRank == null || clickRank > 3;
}

export type Candidate = { q: string; canonicalId: number; distinctUsers: number; events: number; share: number };

/**
 * Turn raw signals into candidates: per anon id at most `maxPerAnonPerDay` vote per (query, product) per day,
 * anon ids sending more than `maxQueriesPerAnonPerDay` signals in a day are dropped entirely (abuse),
 * a candidate needs >= minDistinctUsers distinct anon ids and >= minShare of that query's clicks.
 */
export function aggregateSignals(signals: ClickSignal[], t: Thresholds = DEFAULT_THRESHOLDS): Candidate[] {
  const perAnonDay = new Map<string, number>();
  for (const s of signals) perAnonDay.set(`${s.anon}|${s.day}`, (perAnonDay.get(`${s.anon}|${s.day}`) || 0) + 1);
  const seen = new Set<string>();
  const byQ = new Map<string, Map<number, Set<string>>>();
  for (const s of signals) {
    if ((perAnonDay.get(`${s.anon}|${s.day}`) || 0) > t.maxQueriesPerAnonPerDay) continue;
    if (!isPoorResult(s.resultsTotal, s.clickRank)) continue;
    const q = sanitizeAliasQuery(s.q);
    if (!q || !Number.isSafeInteger(s.canonicalId) || s.canonicalId <= 0) continue;
    const vote = `${s.anon}|${s.day}|${q}|${s.canonicalId}`;
    if (seen.has(vote)) continue;
    seen.add(vote);
    const m = byQ.get(q) || new Map<number, Set<string>>();
    const users = m.get(s.canonicalId) || new Set<string>();
    users.add(s.anon);
    m.set(s.canonicalId, users);
    byQ.set(q, m);
  }
  const out: Candidate[] = [];
  for (const [q, m] of byQ) {
    let total = 0;
    for (const u of m.values()) total += u.size;
    for (const [canonicalId, users] of m) {
      const share = users.size / total;
      if (users.size >= t.minDistinctUsers && share >= t.minShare) {
        out.push({ q, canonicalId, distinctUsers: users.size, events: users.size, share: Math.round(share * 100) / 100 });
      }
    }
  }
  return out.sort((a, b) => b.distinctUsers - a.distinctUsers || a.q.localeCompare(b.q));
}

/** Client-side limiter (localStorage token bucket): at most `max` actions per kind per day. */
export function allowClientAction(kind: "suggest" | "signal", max: number, store: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage !== "undefined" ? localStorage : null, now = new Date()): boolean {
  if (!store) return false;
  const day = now.toISOString().slice(0, 10);
  const key = `msh_alias_${kind}_${day}`;
  const n = Number(store.getItem(key) || 0);
  if (n >= max) return false;
  store.setItem(key, String(n + 1));
  return true;
}

/** Random per-day id (not derived from the account), so signals cannot be joined across days or to a user. */
export function dailyAnonId(store: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage !== "undefined" ? localStorage : null, now = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  const key = `msh_alias_anon_${day}`;
  let id = store?.getItem(key) || "";
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");
    store?.setItem(key, id);
  }
  return id;
}
