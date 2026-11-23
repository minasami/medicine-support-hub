/**
 * Single source of truth for catalog visibility (plain ES module so both the Node catalog publisher,
 * scripts/publish-local-catalog.mjs, and the web app import the SAME code and cannot drift).
 *
 * A record is public only when every visibility signal says public; anything missing or ambiguous is excluded.
 *   - is_hidden: true -> hidden; false -> public.
 *   - merged_into_id / merged_into_canonical_id: any value -> merged.
 *   - lifecycle_status: "withdrawn" / "archived" -> excluded; "published" or "active" -> public; any other value -> invalid.
 *   - canonical_id must be a positive safe integer; a name (name_en or name_ar) is required.
 *
 * LEGACY-NULL RULE: PROPOSED POLICY, PENDING APPROVAL (docs/catalog/legacy-null-policy.md). No backfill.
 *   - is_hidden null -> public ONLY for records created before the is_hidden attribute existed;
 *     null on a later record -> invalid_ambiguous_is_hidden.
 *   - lifecycle_status null -> public ONLY for imported records (source_kind null/empty) created before the
 *     lifecycle_status attribute existed; otherwise invalid_lifecycle_status (e.g. a contribution created
 *     without lifecycle_status after the field existed).
 */

/** Fields the policy reads. A live record must carry all of them (null is a value; absent is not). */
export const LIVE_VISIBILITY_KEYS = ['is_hidden', 'merged_into_id', 'merged_into_canonical_id', 'lifecycle_status', 'source_kind', '$createdAt'];
/** $createdAt of the attributes in the Appwrite medicines collection. */
export const IS_HIDDEN_ADDED_AT = Date.parse('2026-09-15T07:47:02.448Z');
export const LIFECYCLE_ADDED_AT = Date.parse('2026-09-13T11:00:44.790Z');
export const EXCLUSION_REASONS = ['hidden', 'merged', 'withdrawn', 'archived', 'invalid_ambiguous_is_hidden',
  'invalid_lifecycle_status', 'invalid_canonical_id', 'invalid_missing_name'];

const isEmpty = value => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

export function missingVisibilityKeys(raw) {
  return LIVE_VISIBILITY_KEYS.filter(k => !raw || !Object.prototype.hasOwnProperty.call(raw, k));
}

export function isMerged(raw) {
  return !isEmpty(raw?.merged_into_id) || (raw?.merged_into_canonical_id !== null && raw?.merged_into_canonical_id !== undefined);
}

/**
 * Exclusion reason for a live record, or null when it is public.
 * Missing visibility keys: throws (publisher) unless `onMissingKeys: 'reason'`, which returns
 * 'invalid_missing_visibility' (app: an unverifiable record is never shown as public).
 */
export function liveExclusionReason(raw, { onMissingKeys = 'throw' } = {}) {
  const missing = missingVisibilityKeys(raw);
  if (missing.length) {
    if (onMissingKeys === 'reason') return 'invalid_missing_visibility';
    throw new Error(`Record ${raw?.$id ?? raw?.canonical_id} has no ${missing.join(', ')}; re-run the export (visibility must be explicit)`);
  }
  if (raw.is_hidden === true) return 'hidden';
  if (isMerged(raw)) return 'merged';
  const status = typeof raw.lifecycle_status === 'string'
    ? raw.lifecycle_status.trim().toLowerCase()
    : raw.lifecycle_status;
  if (status === 'withdrawn') return 'withdrawn';
  if (status === 'archived') return 'archived';
  const created = Date.parse(raw.$createdAt);
  const legacy = addedAt => Number.isFinite(created) && created < addedAt;
  if (!(raw.is_hidden === false || (raw.is_hidden === null && legacy(IS_HIDDEN_ADDED_AT)))) return 'invalid_ambiguous_is_hidden';
  const publicLifecycle = status === 'published' || status === 'active'
    || (status === null && isEmpty(raw.source_kind) && legacy(LIFECYCLE_ADDED_AT));
  if (!publicLifecycle) return 'invalid_lifecycle_status';
  const id = Number(raw.canonical_id);
  if (!Number.isSafeInteger(id) || id <= 0) return 'invalid_canonical_id';
  if (isEmpty(raw.name_en) && isEmpty(raw.name_ar)) return 'invalid_missing_name';
  return null;
}
