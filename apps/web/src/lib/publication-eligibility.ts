/**
 * Public publication eligibility for a single catalog record on the detail page.
 *
 * Records served by the signed on-device catalog were already filtered by the catalog publisher and are trusted
 * (`visibility_source: "signed_catalog"`). Any other record (live Appwrite document, bundled static row, API row)
 * is checked here with the SAME policy module the publisher uses (catalog-visibility-policy.mjs), including the
 * legacy-null rule, which is a PROPOSED POLICY, PENDING APPROVAL. A record whose visibility fields are missing
 * cannot be verified and is never shown as public.
 *
 * IMPORTANT: this is presentation only. While the Appwrite `medicines` collection is readable by Role.any(),
 * anyone can still read hidden / merged / withdrawn / archived documents directly from the API. Filtering here
 * stops the app from presenting them as normal products; it does NOT make them private. See
 * docs/catalog/server-side-visibility-proposal.md.
 */
import { isMerged, liveExclusionReason, type LiveExclusionReason } from "./catalog-visibility-policy.mjs";

export type EligibilityRecord = {
  canonical_id?: number | null;
  name_en?: string | null;
  name_ar?: string | null;
  is_hidden?: boolean | null;
  merged_into_id?: string | null;
  merged_into_canonical_id?: number | null;
  lifecycle_status?: string | null;
  source_kind?: string | null;
  $createdAt?: string | null;
  /** Where the record came from. Only "signed_catalog" rows are trusted without a check. */
  visibility_source?: "signed_catalog" | "cloud" | "static_unverified" | null;
};

export type BlockReason = LiveExclusionReason;

export function publicationBlock(r: EligibilityRecord | null | undefined): BlockReason | null {
  if (!r) return null;
  if (r.visibility_source === "signed_catalog") return null;
  const raw = r as Record<string, unknown>;
  // Merged wins over the other flags: a merged record (even if also hidden/archived) sends visitors to its
  // canonical target when that target is publishable, and is unavailable otherwise.
  if (isMerged(raw)) return "merged";
  return liveExclusionReason(raw, { onMissingKeys: "reason" });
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
  | { kind: "error"; reason: "merge_target_unverified" }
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
 *   - publishable record -> product
 *   - any other exclusion (hidden / withdrawn / archived / invalid / unverifiable) -> unavailable
 *   - merged: follow merged_into_* up to maxDepth hops. The first publishable record is the redirect target.
 *     A missing target, a non-publishable target, a loop (A -> B -> A) or a chain longer than maxDepth ->
 *     unavailable. A target lookup that FAILS (network, quota, timeout) -> error (no redirect, retry offered).
 *     Never redirect to a record that is not itself verified publishable.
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
    let target: T | null;
    try {
      target = await fetchById(targetId);
    } catch {
      return { kind: "error", reason: "merge_target_unverified" };
    }
    if (!target) return { kind: "unavailable", reason: "merge_target_missing" };
    const block = publicationBlock(target);
    if (!block) return { kind: "redirect", item: target, canonicalId: targetId, hops: hop };
    if (block !== "merged") return { kind: "unavailable", reason: "merge_target_not_publishable" };
    current = target;
  }
  return { kind: "unavailable", reason: "merge_chain_too_long" };
}
