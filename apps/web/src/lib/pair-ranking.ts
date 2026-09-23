/**
 * Rank observed co-prescription pairs.
 * Score = frequency (primary) with overlay flags as separate columns — never as the rank key.
 */

import {
  rankCombinationPairs,
  type CombinationPair,
  type CombinationReport,
  type CombinationSourceItem,
} from "./medicine-combinations";
import { overlayForPairKey, type PairOverlay } from "./pair-overlay";

export type RankedPair = CombinationPair & {
  overlay: PairOverlay;
  rank: number;
};

export type RankedCombinationReport = CombinationReport & {
  ranked: RankedPair[];
};

export function rankObservedPairs(
  items: CombinationSourceItem[],
  limit = 40,
): RankedCombinationReport {
  const base = rankCombinationPairs(items, limit);
  const ranked: RankedPair[] = base.pairs.map((p, i) => ({
    ...p,
    rank: i + 1,
    overlay: overlayForPairKey(p.key),
  }));
  return { ...base, ranked };
}

export function sortRanked(
  pairs: RankedPair[],
  mode: "frequency" | "alerts-first" = "frequency",
): RankedPair[] {
  if (mode === "frequency") return [...pairs].sort((a, b) => a.rank - b.rank);
  return [...pairs].sort((a, b) => {
    const ah = Number(a.overlay.oncHigh || a.overlay.ddinterLevel === "major");
    const bh = Number(b.overlay.oncHigh || b.overlay.ddinterLevel === "major");
    if (bh !== ah) return bh - ah;
    return b.count - a.count;
  });
}
