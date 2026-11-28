# Interactions — Appwrite proposal (NEEDS OWNER APPROVAL — nothing created)

## Recommended: no new Appwrite resources (cheapest)
Reviewed records are published as a static file (`apps/web/public/data/interactions/interactions.v1.json`)
and shipped with the normal site deploy. **0 Appwrite reads per check**, works offline in the Android app,
no new permissions surface. Review happens on the dry-run JSON + `review-decisions.json` in git.
**appwrite.json diff: none** (no new function).

## Optional: in-app review queue + audit log (only if you want a dashboard instead of the JSON file)
Schema as code (plan only, no apply mode): `scripts/provision-interactions-collections.mjs`.

### Table `interaction_records`
| attribute | type | notes |
|---|---|---|
| record_id | string(200) required, unique index | deterministic id from `recordId()` |
| kind | string(20) | drug_drug, drug_food, drug_alcohol, drug_supplement, drug_condition, drug_lab |
| a_type, a_key, b_type, b_key | string(24/64) | subject refs (indexes on a_key, b_key) |
| severity | string(20) | contraindicated / major / moderate / minor |
| severity_basis | string(200) | rule that set severity |
| mechanism, clinical_effect, management | string(1000) | source text |
| source_excerpt | string(2000) required | verbatim |
| citations_json | string(4000) required | citation list |
| match_type | string(10) | name / class |
| flags | string(64)[] | e.g. class:nsaids |
| review_status | string(20) | pending_review / approved / rejected (index with severity) |
| reviewed_by | string(64) | |
| last_reviewed | datetime | |
| dataset_version | string(64) | dry-run generated_at |

Permissions: table read for `label:reviewer` and `label:admin` only; **no client create/update/delete**;
rowSecurity off. Writes only via a local script with an API key the owner adds.

### Table `interaction_review_log`
`record_id`, `action` (approve/reject/edit), `actor_id`, `before_json`, `after_json`, `note`, `at` (datetime);
index (record_id, at). Read `label:admin` only; no client writes.

### Not proposed
- No new Appwrite function. Publishing stays a local script + normal deploy.
- No user-generated interaction reports (would need privacy review like the mood reports).
