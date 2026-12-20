# MedS Hub interaction check — public read-only API

A free, public, machine-readable check for drug–drug interactions, built from FDA label text that has
been verified word for word. No account, no API key, no writes, CORS open to any origin.

- **Base URL:** `https://mcp.medshub.tech` (same Lambda as the catalog MCP server)
- **Check:** `GET /interactions?medicines=warfarin,linezolid` · `POST /interactions`
- **Covered set:** `GET /interactions` (no parameters) lists every verified pair with its label
- **Human page:** https://medshub.tech/interactions
- **MCP tool:** `check_interactions` on the same server

## What it will not do

It never says two medicines are safe together. A pair that is not in the verified set comes back as
`not_covered`, which means nothing is known about that pair. If the published data cannot be loaded
the endpoint answers `503` rather than guessing. There is no "no interaction" answer anywhere in the
contract.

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

`GET /interactions` with no parameters returns the verified set itself: every pair, its severity, the
label it comes from and the label's effective date. Useful for a client that wants to cache coverage.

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
    "verified_pairs": 18,
    "fully_reviewed_ingredients": 0,
    "note": "No ingredient is marked fully reviewed, so the site and the API never answer 'no known interaction'. A pair that is not listed is reported as not covered.",
    "source_file": "https://medshub.tech/data/interactions/interactions.v1.json",
    "data_generated_at": "2026-12-20T00:00:00.000Z",
    "verified_on": "2026-12-20"
  },
  "disclaimer": { "en": "…", "ar": "…" }
}
```

A covered pair, same endpoint:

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
| `pairs[].status` | `interaction_found`, `not_covered`, or `same_ingredient` (two inputs resolving to one ingredient) |
| `pairs[].severity` | `contraindicated`, `major`, `moderate`, `minor` — taken from the label's wording, and stated in the record's `severity_basis` |
| `pairs[].warning` | The label's own statement, as published in the verified set |
| `pairs[].source_text` | The verbatim label text the record was built from |
| `pairs[].source` | Which label, which section, its effective date, its DailyMed URL, and when the sentence was checked against it |
| `resolved[].via` | `ingredient_name` (typed an ingredient) or `catalog_product` (resolved a brand or id through the catalogue) |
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
`scripts/interactions/build-verified-seed.mjs` from `scripts/interactions/verified-seed.mjs`. Each
record's claim is extracted from the FDA label it cites and compared character for character at build
time; a pair whose sentence does not match is refused. The audit table is
`docs/interactions/verified-seed.md`.

The set is label-verified, not pharmacist-reviewed, and the site says so on every record. The
pharmacist review sheet remains the gate: pairs it rejects disappear the next time the file is built,
and no ingredient is marked fully reviewed until every candidate pair involving it is decided.

## Changes

- **2026-12-20** — first version: 18 verified pairs, read-only, no auth, CORS open.
