# Legacy-null visibility rule: PROPOSED policy, PENDING APPROVAL

**Status: PENDING APPROVAL. This is a merge gate for #253 (and #254, which applies the same rule): merging requires explicit owner approval of this policy.** This is a proposed policy, not an established or approved status. The catalog
publisher applies it today so that the refresh can run, but it needs an explicit decision. **No backfill has
been done or is proposed in this PR**: stored values stay `null`. The reviewer asked us not to backfill flags.

## What the rule does (`apps/web/src/lib/catalog-visibility-policy.mjs`, `liveExclusionReason`: one module shared by the catalog publisher and, in #254, the detail page)

| field | value | treated as |
|---|---|---|
| `is_hidden` | `true` | hidden (excluded) |
| `is_hidden` | `false` | public |
| `is_hidden` | `null`, record created **before** 2026-09-15 07:47:02 UTC (when the attribute was created) | public (**proposed**) |
| `is_hidden` | `null` on a later record, or any other value | excluded, `invalid_ambiguous_is_hidden` |
| `lifecycle_status` | `published` | public |
| `lifecycle_status` | `withdrawn` / `archived` | excluded |
| `lifecycle_status` | `null`, `source_kind` null, created **before** 2026-09-13 11:00:44 UTC (when the attribute was created) | public (**proposed**) |
| `lifecycle_status` | `null` otherwise, or any other value | excluded, `invalid_lifecycle_status` |

## Scope (anonymous export for this PR, CI run 2026-09-27 17:43:34 UTC; a local anonymous export at 17:33:54 UTC gives identical counts; 85,896 documents)

| | documents |
|---|---:|
| `is_hidden = null` | **70,029** |
| `is_hidden = false` | 15,866 |
| `is_hidden = true` | 1 (10899) |
| `lifecycle_status = null` | **85,895** (every published row) |
| `lifecycle_status = archived` | 1 (10899) |
| `source_kind` not null | 0 |

Every document was created on or before 2026-09-10 (created dates: 2026-07-22: 4, 2026-07-23: 80,277,
2026-08-06: 264, 2026-08-08: 5,350, 2026-09-10: 1), so every document predates both attributes. Without the
rule, 70,029 (`is_hidden`) and 85,895 (`lifecycle_status`) valid medicines would be dropped from the catalog.

## Evidence: how the records were imported

None of the importers wrote any visibility field, so `null` on these records means "never set". It does not
mean "unknown decision".

- `scripts/import-all-86k-medicines-to-appwrite.py`, lines 191-208: `upload_single_medicine` POSTs `{"documentId": "med_<canonical_id>", "data": med}` and PATCHes the same `med` on conflict. `med` is built from the dataset (name, scientific name, manufacturer, price...). It has no `is_hidden`, `lifecycle_status`, `merged_into_*` or `source_kind`. Line 222 uploads `all_medicines[30000:]` (the July 23 bulk load: 80,277 documents are dated 2026-07-23).
- `scripts/import-unified-to-appwrite.mjs`, lines 81-119: `toPayload` has no visibility fields and deletes null/empty keys (lines 116-118). Lines 147-175: `upsertOne` creates `med_<id>` or PATCHes it. This is the 2026-08-08 unified import (5,350 documents dated 2026-08-08; script added in a1dbeda on 2026-08-08).
- `scripts/sync-pharco-to-appwrite.mjs`, lines 49-63: `docData` has no visibility fields.
- `scripts/import-egyptian-medicines.mjs`, line 21: the legacy importer is disabled by default. It deletes and rebuilds the table.

## Evidence: when the attributes appeared, and their defaults

- `scripts/provision-upgrade-collections.mjs`, lines 231-248: `lifecycle_status` and `source_kind` are created as optional strings **with no default**. Appwrite `$createdAt` of the attribute: 2026-09-13 11:00:44 UTC. Documents written without the field keep `null`, including documents created in the future.
- `scripts/provision-upgrade-collections.mjs`, lines 302-318: `is_hidden` is created as an optional boolean with default `false`. Appwrite `$createdAt` of the attribute: 2026-09-15 07:47:02 UTC. Appwrite does not backfill a new attribute's default into existing documents, so the 70,029 documents never written since then read `null`.
- The 15,866 `is_hidden = false` documents are **exactly** the 15,866 documents with a non-null `search_score`, and no `is_hidden = null` document has a `search_score`. `functions/rankDrugs/src/main.js`, lines 329-349, writes only `search_score`, `search_count_30d` and `completeness_score` through `updateDocument`. The most likely explanation is that Appwrite fills the attribute default into a document when it is updated. This is **inferred** from the exact overlap, not documented behaviour, and no code writes `is_hidden: false` explicitly.

## Evidence: code paths that hide, merge or withdraw (do they write explicit values?)

- **Hide/unhide:** `apps/web/src/lib/catalog-admin-actions.ts`, lines 85-98. `setMedicineHidden` writes `is_hidden: opts.hidden` (an explicit boolean) and writes an audit row. It is called from `apps/web/src/components/platform-admin-product-menu.tsx`, lines 152-165.
- **Merge:** `apps/web/src/lib/catalog-admin-actions.ts`, lines 175-231. `mergeMedicineIntoTarget` writes `is_hidden: true`, `merged_into_id`, `merged_into_canonical_id` and `lifecycle_status: "archived"` together, plus an audit row. It is called from `platform-admin-product-menu.tsx`, lines 190-211. 10899 matches this pattern exactly (hidden + merged into 10905 + archived).
- **Withdraw:** no code path in this repo sets `lifecycle_status = "withdrawn"` on a medicine. A search for `"withdrawn"` finds it only in unrelated domains (donations, jobs, consent).
- **Community contributions:** `functions/processContribution/src/main.js`, lines 280-289. New medicines are created with explicit `lifecycle_status: "pending_review"` and `source_kind: "community_contribution"`. **Gap:** lines 294-305 retry with a `slim` document that has **no** `lifecycle_status` or `source_kind` if Appwrite rejects those attributes. The attributes exist now, so this path should not run, but if it did the record would get `lifecycle_status = null`. It would then be excluded, because it is created after 2026-09-13 11:00.
- **Company workflow:** `apps/web/src/lib/company-contribution-workflow.ts`, lines 181-189, writes `lifecycle_status: to` and `source_kind: "company_verified"` explicitly. `apps/web/src/lib/data-governance.ts`, lines 109-113, defaults the provenance to `lifecycle_status: "draft"` when none is given.
- **App display rule:** `apps/web/src/lib/data-governance.ts`, lines 66-69, `isPubliclyVisible` already treats a null status as "legacy rows" = public. The proposed export rule matches the app's existing behaviour.

## Conclusion

Every code path that hides or merges a record writes an explicit value (`true` / `"archived"`). A record that
was hidden or merged through the app therefore cannot have `null` in the flag the action sets. This supports
treating pre-attribute nulls as "never set, therefore public". What the evidence does **not** cover:
changes made directly in the Appwrite console, or by scripts that are not in this repo.

## Decision needed

1. **Approve** the rule as proposed (pre-attribute nulls are public; later nulls are excluded), **or**
2. **Backfill** explicit values (`is_hidden=false`, `lifecycle_status="published"`) with an approved, audited migration. That is a production write and is out of scope for this PR, **or**
3. **Exclude all nulls.** That would publish only 15,866 rows (`is_hidden`) and 0 rows (`lifecycle_status`), so it is not viable without a backfill.
