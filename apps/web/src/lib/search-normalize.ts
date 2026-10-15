/**
 * Unified EN + AR search-key normalization for catalog ranking.
 * Implementation lives in ./arabic-normalize (single shared normaliser).
 */
import { normalizeSearchKey } from "./arabic-normalize";

export { normalizeSearchKey, hasArabicScript, arabicSoundKey, arabicSkeletonKey } from "./arabic-normalize";

/** Compact key (no spaces) for pharma edit-distance compares. */
export function compactSearchKey(input: string): string {
  return normalizeSearchKey(input).replace(/\s+/g, "");
}
