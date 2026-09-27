/**
 * Public publication eligibility for a single catalog record, used by the detail page when a record comes from
 * the cloud fallback (Appwrite) instead of the signed on-device catalog.
 *
 * IMPORTANT: this is presentation only. While the Appwrite `medicines` collection is readable by Role.any(),
 * anyone can still read hidden / merged / withdrawn / archived documents directly from the API. Filtering here
 * stops the app from presenting them as normal products; it does NOT make them private. See
 * docs/catalog/server-side-visibility-proposal.md.
 *
 * Rules (same visibility signals as the catalog publisher):
 *   - merged_into_canonical_id / merged_into_id set     -> "merged" (redirect only to a publishable target)
 *   - is_hidden === true                                -> "hidden"
 *   - lifecycle_status "withdrawn" / "archived"         -> that status
 *   - any other non-empty lifecycle_status but "published" -> "unpublished"
 *   - null / missing lifecycle_status and is_hidden are treated as legacy public here (the app has always done so;
 *     the stricter export policy for legacy nulls is a separate, pending decision).
 */

export type EligibilityRecord = {
  canonical_id?: number | null;
  is_hidden?: boolean | null;
  merged_into_id?: string | null;
  merged_into_canonical_id?: number | null;
  lifecycle_status?: string | null;
};

export type BlockReason = "hidden" | "merged" | "withdrawn" | "archived" | "unpublished";

export function publicationBlock(r: EligibilityRecord | null | undefined): BlockReason | null {
  if (!r) return null;
  // Merged wins over the other flags: a merged record (even if also hidden/archived) sends visitors to its
  // canonical target when that target is publishable, and is unavailable otherwise.
  if (mergeTargetId(r) !== null || (typeof r.merged_into_id === "string" && r.merged_into_id.trim() !== "")) return "merged";
  if (r.is_hidden === true) return "hidden";
  const status = typeof r.lifecycle_status === "string" ? r.lifecycle_status.trim() : "";
  if (status === "withdrawn") return "withdrawn";
  if (status === "archived") return "archived";
  if (status && status !== "published") return "unpublished";
  return null;
}

/** Canonical id of the merge target: merged_into_canonical_id, or a "med_<id>" merged_into_id. */
export function mergeTargetId(r: EligibilityRecord): number | null {
  const n = Number(r.merged_into_canonical_id);
  if (r.merged_into_canonical_id != null && Number.isSafeInteger(n) && n > 0) return n;
  const m = /^med_(\d+)$/i.exec(String(r.merged_into_id || "").trim());
  if (m) {
    const id = Number(m[1]);
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  return null;
}

export const MAX_MERGE_DEPTH = 3;

export type PublicResolution<T> =
  | { kind: "product"; item: T }
  | { kind: "redirect"; item: T; canonicalId: number; hops: number }
  | {
      kind: "unavailable";
      reason:
        | BlockReason
        | "merge_target_missing"
        | "merge_target_not_publishable"
        | "merge_loop"
        | "merge_chain_too_long"
        | "merge_target_unknown";
    };

/**
 * Decide what a public (non-admin) visitor sees for `start`.
 *   - publishable record                      -> product
 *   - hidden / withdrawn / archived / other   -> unavailable
 *   - merged: follow merged_into_* up to maxDepth hops. The first publishable record is the redirect target.
 *     A missing target, a hidden / withdrawn / archived / unpublished target, a loop (A -> B -> A) or a chain
 *     longer than maxDepth -> unavailable. Never redirect to a record that is not itself publishable.
 */
export async function resolvePublicRecord<T extends EligibilityRecord>(
  start: T,
  fetchById: (canonicalId: number) => Promise<T | null>,
  maxDepth = MAX_MERGE_DEPTH,
): Promise<PublicResolution<T>> {
  const first = publicationBlock(start);
  if (!first) return { kind: "product", item: start };
  if (first !== "merged") return { kind: "unavailable", reason: first };
  const seen = new Set<number>();
  if (start.canonical_id != null) seen.add(Number(start.canonical_id));
  let current: T = start;
  for (let hop = 1; hop <= maxDepth; hop += 1) {
    const targetId = mergeTargetId(current);
    if (targetId === null) return { kind: "unavailable", reason: "merge_target_unknown" };
    if (seen.has(targetId)) return { kind: "unavailable", reason: "merge_loop" };
    seen.add(targetId);
    let target: T | null = null;
    try {
      target = await fetchById(targetId);
    } catch {
      target = null;
    }
    if (!target) return { kind: "unavailable", reason: "merge_target_missing" };
    const block = publicationBlock(target);
    if (!block) return { kind: "redirect", item: target, canonicalId: targetId, hops: hop };
    if (block !== "merged") return { kind: "unavailable", reason: "merge_target_not_publishable" };
    current = target;
  }
  return { kind: "unavailable", reason: "merge_chain_too_long" };
}
