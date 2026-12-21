# MedS Hub interaction check — public read-only API

A free, public, machine-readable check for drug–drug interactions. No account, no API key, no writes,
CORS open to any origin.

**Current state (20 December 2026): nothing is published yet.** Every pair is either "under review" or
"not covered". A pair becomes publishable only after a pharmacist has reviewed it and the review is
recorded in the published file. A label sentence matching the source word for word is evidence that the
sentence exists; it is not a pharmacist's decision, so it is not published as an answer.

- **Base URL:** `https://mcp.medshub.tech` (same Lambda as the catalog MCP server)
- **Check:** `GET /interactions?medicines=warfarin,linezolid` · `POST /interactions`
- **Covered set:** `GET /interactions` (no parameters) lists the reviewed pairs with their labels, plus `under_review`: the pairs waiting for a pharmacist
- **Human page:** https://medshub.tech/interactions
- **MCP tool:** `check_interactions` on the same server

## What it will not do

It never says two medicines are safe together, and it never states a warning for a pair a pharmacist has
not reviewed. There are three states and no fourth:

| `status` | Meaning |
| --- | --- |
| `interaction_found` | A pharmacist-reviewed pair. Carries severity, the label's own warning, and the source label with its effective date. |
| `under_review` | The pair is in the review queue and no pharmacist has verified it yet. Nothing is asserted about it, and it is not an all-clear. |
| `not_covered` | The pair is not in the review set at all. Nothing is known about it, and that is not evidence of safety. |

If the published data cannot be loaded the endpoint answers `503` rather than guessing. There is no
"no interaction" answer anywhere in the contract.

## Request

`GET /interactions?medicines=<a>,<b>[&medicines=<c>][&language=en|ar]`

- `medicines` (or `medicine`, or `m`) may be repeated and may be comma-separated. Two to ten items.
- Each item may be a **brand name** (English or Arabic, e.g. `Concor`, `بنادول`), an **active
  ingredient** in INN form (e.g. `warfarin`, `frusemide`), or a **MedS Hub catalogue id** from
  `search_medicines`.
- `language` only changes the fixed wording around the answer; label text is English.

`POST /interactions` with `Content-Type: application/json`:

```json
{ "medicines": ["Concor 5 mg", "linezolid"], "language": "en" }
```

`GET /interactions` with no parameters returns what is covered (the reviewed pairs, with severity and
label) plus `under_review`: the pair keys waiting for a pharmacist. Useful for a client that wants to
cache coverage.

## Response

```json
{
  "api_version": "1.0",
  "checked_at": "2026-12-20T16:12:03.418Z",
  "request": { "medicines": ["warfarin", "linezolid"], "language": "en" },
  "resolved": [
    { "input": "warfarin", "status": "resolved", "ingredient": "warfarin", "name": "warfarin", "via": "ingredient_name" },
    { "input": "linezolid", "status": "resolved", "ingredient": "linezolid", "name": "linezolid", "via": "ingredient_name" }
  ],
  "pairs": [
    {
      "a": "linezolid",
      "b": "warfarin",
      "status": "not_covered",
      "note": "This pair is not in the reviewed set, so nothing is known here. That is not evidence that the combination is safe."
    }
  ],
  "summary": { "pairs_checked": 1, "interactions_found": 0, "not_covered": 1, "unresolved_inputs": 0 },
  "coverage": {
    "verified_pairs": 0,
    "review_queue": 149,
    "review_state": "awaiting_pharmacist_review",
    "fully_reviewed_ingredients": 0,
    "note": "Nothing is published until a pharmacist reviews it, so the site and the API never answer 'no known interaction'. A candidate pair is reported as under review; anything else as not covered.",
    "source_file": "https://medshub.tech/data/interactions/interactions.v1.json",
    "data_generated_at": "2026-12-20T00:00:00.000Z",
    "verified_on": "2026-12-20"
  },
  "disclaimer": { "en": "…", "ar": "…" }
}
```

A reviewed pair (this shape; no real pair is published yet, so today the endpoint answers `under_review`
for a candidate and `not_covered` for anything else):

```json
{
  "a": "linezolid",
  "b": "sertraline",
  "status": "interaction_found",
  "severity": "contraindicated",
  "warning": "Sertraline hydrochloride is contraindicated in patients taking MAOIs, including MAOIs such as linezolid or intravenous methylene blue.",
  "source_text": "Sertraline hydrochloride is contraindicated in patients taking MAOIs, including MAOIs such as linezolid or intravenous methylene blue.",
  "source": {
    "label": "SERTRALINE HYDROCHLORIDE — FDA label",
    "set_id": "205ecf52-8138-44a7-ad9a-b3aa7f4fa11a",
    "section": "drug_interactions",
    "label_effective": "2026-12-07",
    "url": "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=205ecf52-8138-44a7-ad9a-b3aa7f4fa11a",
    "checked_on": "2026-12-20",
    "checked_by": "MedS Hub label verification (agent check against the FDA label text)"
  }
}
```

### Fields

| Field | Meaning |
| --- | --- |
| `pairs[].status` | `interaction_found`, `under_review`, `not_covered`, or `same_ingredient` (two inputs resolving to one ingredient) |
| `pairs[].severity` | `contraindicated`, `major`, `moderate`, `minor`, or `not_stated` — taken from the label's wording and stated in the record's `severity_basis`. `not_stated` means the record is a summary of a label table row and the row itself assigns no severity; it is never a guess at one. |
| `pairs[].warning` | The label's own statement, as published in the verified set |
| `pairs[].source_text` | The verbatim label text the record was built from |
| `pairs[].source` | Which label, which section, its effective date, its DailyMed URL, and when the sentence was checked against it |
| `resolved[].via` | `ingredient_name` (typed an ingredient) or `catalog_product` (resolved a brand or id through the catalogue) |
| `summary.under_review` | How many pairs are waiting for a pharmacist |
| `summary.not_covered` | How many pairs this answer says nothing about |

### Errors

| Status | Body | When |
| --- | --- | --- |
| 400 | `{"error":"need_at_least_two_medicines"}` | fewer than two items |
| 400 | `{"error":"too_many_medicines"}` | more than ten |
| 400 | `{"error":"invalid_json"}` | POST body is not JSON |
| 429 | `{"error":"rate_limited","retry_after_seconds":N}` | per-client limit |
| 503 | `{"error":"interaction_data_unavailable"}` | the published data could not be loaded — no answer is given, and this is not a statement of safety |
| 503 | `{"error":"at_capacity"}` | the endpoint's own daily or monthly ceiling |

## Limits

- Per client: 20 requests a minute, 300 a day (shared with the MCP surface on the same host).
- The interaction route keeps its own durable daily and monthly counters
  (`MSH_IX_DAY_CAP`, default 20,000 a day; `MSH_IX_MONTH_CAP`, default 600,000 a month) in the same
  DynamoDB table, so a busy public page cannot spend the assistants' budget.
- Identical calls are cached for five minutes.
- The check reads no database: the verified set is one static file, and the catalogue is only queried
  to turn a brand name or id into an active ingredient.

## CORS

`Access-Control-Allow-Origin: *`, methods `GET, POST, DELETE, OPTIONS`, headers
`Content-Type, Accept, Authorization, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID`.

```bash
curl -s 'https://mcp.medshub.tech/interactions?medicines=linezolid,sertraline' | jq '.pairs[0].severity'
```

## Where the data comes from

`apps/web/public/data/interactions/interactions.v1.json`, built by
`scripts/interactions/build-verified-seed.mjs`. Today it carries `records: []` and the 149-pair review
queue from `artifacts/interactions/candidates-149.json`.

The build still proves each candidate's label sentence character for character against the FDA label it
cites (`scripts/interactions/verified-seed.mjs`, audit in `docs/interactions/verified-seed.md`). That
check is a preparation step, not a gate: a record moves into `records` only when a pharmacist's decision
is recorded. The ten pairs already with Mena are the first review batch; when he answers, his corrections
are applied and those pairs become the first published records.

## Changes

- **2026-12-20** — first version: read-only, no auth, CORS open, 149-pair review queue, no clinical pair
  published until a pharmacist reviews it.
