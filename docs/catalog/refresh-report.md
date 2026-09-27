# Catalog refresh report

Export: 2026-09-27T17:43:34.513Z (Appwrite `medicines`, anonymous public read). Previous snapshot: `5b5b5fe495c181dadc232a0e771cee12c018ad87ceeac98758ea727fd33e4378` (85896 rows).

## Records not visible to this export

**0, measured.** Source: authenticated, read-only document counts from Appwrite (console session through the Appwrite MCP, no key or permission changes), measured 2026-09-27 ~17:45 UTC over 18 contiguous `canonical_id` ranges, each under Appwrite's 5,000 count cap: 17 x 4,800 + 4,296 = **85,896**, plus 0 documents with a null `canonical_id`. That matches the 85,896 documents exported anonymously. Future scheduled runs do not repeat this measurement and report the figure as **UNKNOWN**.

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
| removed | 1 |
| changed | 23780 |

Changed fields: search_score 15866, search_count_30d 15866, completeness_score 15866, is_medcare_toll 8730, image_url 640, strength 182, scientific_name 20, manufacturer 20, drug_class 20, company_slug 10, toll_manufacturer 1

## Visibility policy

A record is published only if every visibility signal says public. Missing or ambiguous values are **excluded, never included by default**; a record without the visibility keys fails the export and the publish.
- `is_hidden`: `false` is public and `true` means hidden. `null` is public **only** for records created before the attribute was added (2026-09-15 07:47 UTC). Appwrite does not backfill defaults, so `null` there means the flag was never set, and hiding always writes `true`. `null` on any later record, or any other value, is excluded as `invalid_ambiguous_is_hidden`.
- A value in `merged_into_id` or `merged_into_canonical_id` means merged, so excluded.
- `lifecycle_status = published` is public. `withdrawn` and `archived` are excluded. `null` is public only for imported records (`source_kind` null) created before the attribute was added (2026-09-13 11:00 UTC). `null` on a contributed record, or any other value, is excluded as `invalid_lifecycle_status`.
- Records with an invalid `canonical_id` or no name are excluded.
- Legacy nulls relied on in this export: is_hidden null 70029, lifecycle_status null 85895 (all created before the attributes existed).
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

## Removed from the catalog (1)

| canonical_id | name | reason |
|---:|---|---|
| 10899 | AMIKACIN AMOUN 250MG/2ML VIAL | hidden + merged + archived |

## Added (0)

none

## All excluded records (1)

| document | canonical_id | name | reason |
|---|---:|---|---|
| med_10899 | 10899 | AMIKACIN AMOUN 250MG/2ML VIAL | hidden + merged + archived (lifecycle archived) (merged into 10905) |
