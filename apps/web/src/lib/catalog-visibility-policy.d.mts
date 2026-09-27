export declare const LIVE_VISIBILITY_KEYS: readonly string[];
export declare const IS_HIDDEN_ADDED_AT: number;
export declare const LIFECYCLE_ADDED_AT: number;
export declare const EXCLUSION_REASONS: readonly string[];
export type LiveExclusionReason =
  | "hidden" | "merged" | "withdrawn" | "archived" | "invalid_ambiguous_is_hidden"
  | "invalid_lifecycle_status" | "invalid_canonical_id" | "invalid_missing_name" | "invalid_missing_visibility";
export declare function missingVisibilityKeys(raw: Record<string, unknown> | null | undefined): string[];
export declare function isMerged(raw: Record<string, unknown> | null | undefined): boolean;
export declare function liveExclusionReason(
  raw: Record<string, unknown>,
  options?: { onMissingKeys?: "throw" | "reason" },
): LiveExclusionReason | null;
