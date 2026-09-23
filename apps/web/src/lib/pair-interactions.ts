/**
 * Aggregate pair interest — no user id, no prescription id.
 * Local until a dedicated Appwrite counter collection exists.
 */

const KEY = "msh:pair-interest:v1";

export type PairInterest = {
  impressions: number;
  clicks: number;
  openBoth: number;
};

export type InterestStore = Record<string, PairInterest>;

function empty(): PairInterest {
  return { impressions: 0, clicks: 0, openBoth: 0 };
}

export function loadInterest(): InterestStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as InterestStore) : {};
  } catch {
    return {};
  }
}

function save(store: InterestStore): void {
  if (typeof window === "undefined") return;
  try {
    const keys = Object.keys(store);
    const trimmed =
      keys.length > 400
        ? Object.fromEntries(
            keys
              .map((k) => [k, store[k]] as const)
              .sort((a, b) => interestScore(b[1]) - interestScore(a[1]))
              .slice(0, 400),
          )
        : store;
    localStorage.setItem(KEY, JSON.stringify(trimmed));
  } catch {
    /* quota */
  }
}

export function interestScore(row: PairInterest): number {
  return row.clicks + 1.5 * row.openBoth;
}

export function blendScore(rxCount: number, interest: number): number {
  return 0.7 * Math.log(1 + Math.max(0, rxCount)) + 0.3 * Math.log(1 + Math.max(0, interest));
}

export function recordPairEvent(
  pairKey: string,
  kind: "impression" | "click" | "openBoth",
): void {
  if (!pairKey) return;
  const store = loadInterest();
  const row = store[pairKey] || empty();
  if (kind === "impression") row.impressions += 1;
  if (kind === "click") row.clicks += 1;
  if (kind === "openBoth") row.openBoth += 1;
  store[pairKey] = row;
  save(store);
}

export function interestFor(pairKey: string): PairInterest {
  return loadInterest()[pairKey] || empty();
}
