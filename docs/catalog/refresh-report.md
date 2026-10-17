# Catalog refresh report

Export: 2026-10-12T10:27:37.853Z (Appwrite `medicines`, anonymous public read). Previous snapshot: `37581d620aa96e60ce23ee03959f70516159658010bf2cd73f954822fc63797f` (85895 rows).

## Records not visible to this export

**UNKNOWN** (not measured by this job). The export reads anonymously, so it cannot see or count records whose permissions hide them from anonymous users. The collection is configured `read("any")` with document security off, so none are expected, but this job does not verify that.

## Counts (records exported, then excluded after inspecting visibility fields)

| | rows |
|---|---:|
| exported | 85896 |
| **published** | **85895** |
| excluded (total records) | 1 |
| _flags on excluded records (one record can carry several):_ | |
| hidden (is_hidden = true) | 1 |
| merged (merged_into_id / merged_into_canonical_id set) | 1 |
| withdrawn (lifecycle_status) | 0 |
| archived (lifecycle_status) | 1 |
| invalid (all invalid_* below) | 0 |
| &nbsp;&nbsp;invalid_ambiguous_is_hidden | 0 |
| &nbsp;&nbsp;invalid_lifecycle_status | 0 |
| &nbsp;&nbsp;invalid_canonical_id | 0 |
| &nbsp;&nbsp;invalid_missing_name | 0 |

## Change vs current snapshot

| | rows |
|---|---:|
| added | 0 |
| removed | 0 |
| changed | 5001 |

Changed fields: search_score 5000, search_count_30d 3, manufacturer 3, toll_manufacturer 3, completeness_score 1

## Visibility policy

A record is published only if every visibility signal says public. Missing or ambiguous values are **excluded, never included by default**; a record without the visibility keys fails the export and the publish.
- `is_hidden = true` means hidden (excluded); `false` is public.
- A value in `merged_into_id` or `merged_into_canonical_id` means merged, so excluded.
- `lifecycle_status = published` is public; `withdrawn` and `archived` are excluded; any other non-null value is excluded as `invalid_lifecycle_status`.

**Legacy-null rule: PROPOSED policy, PENDING APPROVAL** (not an established status; see docs/catalog/legacy-null-policy.md):
- `is_hidden = null` is treated as public **only** for records created before the attribute was added (2026-09-15 07:47 UTC); `null` on a later record is excluded as `invalid_ambiguous_is_hidden`.
- `lifecycle_status = null` is treated as public **only** for imported records (`source_kind` null) created before the attribute was added (2026-09-13 11:00 UTC); otherwise excluded as `invalid_lifecycle_status`.
- No backfill is performed; the stored values stay null until the policy is approved or changed.
- Legacy nulls relied on in this export: is_hidden null 70028, lifecycle_status null 85895 (all created before the attributes existed; treated as public only under the PENDING APPROVAL rule above).
- Same-name records are **not** merged or dropped (same name is not the same product): 8446 same-name pairs remain among published rows.

## Placeholder text in published rows (counted, not changed)

8480 published rows contain at least one generic placeholder value.

| field = value | rows |
|---|---:|
| scientific_name = "Active Ingredient" | 8469 |
| category = "General Medicine" | 8469 |
| drug_class = "Therapeutic Category" | 8468 |
| manufacturer = "Pharmaceutical Industry" | 169 |
| route = "Oral / Topical" | 169 |

## Removed from the catalog (0)

| canonical_id | name | reason |
|---:|---|---|

## Added (0)

none

## All excluded records (1)

| document | canonical_id | name | reason |
|---|---:|---|---|
| med_10899 | 10899 | AMIKACIN AMOUN 250MG/2ML VIAL | hidden + merged + archived (lifecycle archived) (merged into 10905) |
