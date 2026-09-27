# Catalog refresh report

Export: 2026-09-27T17:43:34.513Z (Appwrite `medicines`, anonymous public read). Previous snapshot: `5b5b5fe495c181dadc232a0e771cee12c018ad87ceeac98758ea727fd33e4378` (85896 rows).

## Records not visible to this export

**Matching totals; difference 0 at measurement time** (authenticated total 85896 vs 85896 exported anonymously; sum of the 18 authenticated range counts below). Equal counts do **not** prove the two sets contain the same records (a record missing from one side and a different extra record on the other would still give equal totals); only an ID-by-ID comparison would show that.

Point-in-time comparison, measured 2026-09-27 18:14:31 UTC to 2026-09-27 18:15:18 UTC (authenticated read-only Appwrite console session via the Appwrite MCP; one listDocuments per range with between(canonical_id, from, to), limit 1, reading `total`; each range is below Appwrite's 5,000 count cap; no key or permission created or changed). The 18 range counts were read one after another, not in one transaction, and some time after the anonymous export. They show matching totals (difference 0 when the totals match) at the time of measurement; they are **not** a transactional completeness guarantee (a document created, deleted or re-numbered between reads could be missed or double-counted), and equal per-range counts do not prove identical record sets.

| # | canonical_id from | canonical_id to | documents |
|---:|---:|---:|---:|
| 1 | 1 | 6295 | 4800 |
| 2 | 6296 | 11192 | 4800 |
| 3 | 11193 | 15995 | 4800 |
| 4 | 15996 | 20800 | 4800 |
| 5 | 20801 | 25602 | 4800 |
| 6 | 25603 | 30405 | 4800 |
| 7 | 30406 | 35208 | 4800 |
| 8 | 35209 | 40008 | 4800 |
| 9 | 40009 | 44808 | 4800 |
| 10 | 44809 | 49608 | 4800 |
| 11 | 49609 | 54408 | 4800 |
| 12 | 54409 | 59208 | 4800 |
| 13 | 59209 | 64010 | 4800 |
| 14 | 64011 | 68810 | 4800 |
| 15 | 68811 | 73610 | 4800 |
| 16 | 73611 | 78410 | 4800 |
| 17 | 78411 | 83210 | 4800 |
| 18 | 83211 | 4125048216007969 | 4296 |
| | | **total** | **85896** |

Documents with a null `canonical_id`: 0; with `canonical_id` < 1: 0.

The first measurement (about 17:45 UTC) gave the same totals (17 x 4,800 + 4,296 = 85,896, 0 null) but did not record its range boundaries, so the table above is a re-measurement with the boundaries, per-range counts and timestamps recorded (raw data: docs/catalog/authenticated-count-2026-09-27.json). Scheduled runs do not repeat this measurement and report the figure as **UNKNOWN**.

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
- `is_hidden = true` means hidden (excluded); `false` is public.
- A value in `merged_into_id` or `merged_into_canonical_id` means merged, so excluded.
- `lifecycle_status = published` is public; `withdrawn` and `archived` are excluded; any other non-null value is excluded as `invalid_lifecycle_status`.

**Legacy-null rule: PROPOSED policy, PENDING APPROVAL** (not an established status; see docs/catalog/legacy-null-policy.md):
- `is_hidden = null` is treated as public **only** for records created before the attribute was added (2026-09-15 07:47 UTC); `null` on a later record is excluded as `invalid_ambiguous_is_hidden`.
- `lifecycle_status = null` is treated as public **only** for imported records (`source_kind` null) created before the attribute was added (2026-09-13 11:00 UTC); otherwise excluded as `invalid_lifecycle_status`.
- No backfill is performed; the stored values stay null until the policy is approved or changed.
- Legacy nulls relied on in this export: is_hidden null 70029, lifecycle_status null 85895 (all created before the attributes existed; treated as public only under the PENDING APPROVAL rule above).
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
