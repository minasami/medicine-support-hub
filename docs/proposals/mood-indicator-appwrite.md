# Proposal: Appwrite resources for the mood indicator (NEEDS OWNER APPROVAL)

Nothing below exists yet. Nothing was created, deployed or written. After approval:
`APPWRITE_API_KEY=… node scripts/provision-mood-indicator-tables.mjs --apply --owner-approved`, then add the
`function` block below to `appwrite.json` and deploy code only with
`node scripts/deploy-appwrite-functions.mjs --only mood-indicator-service`, then set
`VITE_MOOD_INDICATOR_ENABLED=true` for the site build.

Database `medicine_support_hub` (project `6a54ac3a00272c02d6e0`). No table allows client create, update or
delete. Reviewers = confirmed members of the Management team `6a69695400002dade84d` (the same team
processContribution uses) or accounts with the `admin` label. A generic `reviewer` label is not enough.

## Tables (5)

| Table | Table permissions | Row security | Row permissions | Who writes |
| --- | --- | --- | --- | --- |
| `mood_research_claims` | none | on | `read("any")` only on rows a reviewer has checked; staged rows get none | reviewers (console / reviewed import) |
| `mood_reports` | none | on | `read("team:6a69695400002dade84d")`, `read("label:admin")` (the reporter sees their own reports through the function's `my_reports` action, safe fields only) | function only |
| `mood_reporter_credibility` | none | on | `read("user:<owner>")`, `read("team:6a69695400002dade84d")`, `read("label:admin")` | function only |
| `mood_scores` | none | on | `read("any")` (aggregates only) | function only |
| `mood_score_audit` | none | on | `read("team:6a69695400002dade84d")`, `read("label:admin")` | function only |

Food subjects use the same tables (`subject_type` = `food` or `food_ingredient`); no extra food table.

### Attributes and indexes

- **mood_research_claims**: subject_type s20*, subject_key s64*, mood s24*, source_type s24*, citation_url s500*,
  title s300*, pmid s12, quote s1000, frequency_band s16, study_design s24, sample_size int≥0, year int 1900–2100,
  effect_score double, reviewed_by s36, reviewed_at datetime, interaction_with s64, notes s500.
  Indexes: `subject` (subject_type, subject_key), `interaction_with`, `subject_reviewed` (subject_type, subject_key, reviewed_by).
- **mood_reports**: reporter_id s36*, subject_type s20*, subject_key s64*, product_ref s64, dose s80*,
  duration_days int 1–3650*, age_band s12*, sex s20*, score_anxiety / score_low_mood / score_irritability /
  score_sleep_disruption / score_euphoria int 0–5*, onset_days int 0–3650, stopped_early bool, free_text s1000,
  attested bool*, status s12*, flags s24[], priority_rank int 1–3*, reporter_credibility int 0–100,
  reviewer_id s36, reviewed_at datetime, review_note s500.
  Indexes: `reporter_subject_created` (reporter_id, subject_type, subject_key, $createdAt), `reporter_created` (reporter_id, $createdAt), `status_priority` (status, priority_rank),
  `subject_status` (subject_type, subject_key, status), `reporter` (reporter_id).
- **mood_reporter_credibility** (row id = user id): user_id s36*, credibility int 0–100*, banned bool,
  approved_count / rejected_count / spam_count int≥0. Index: `banned`.
- **mood_scores** (row id = hash of type|key|mood): subject_type s20*, subject_key s64*, mood s24*, research_score double,
  research_confidence s12*, studies_count int, labels_count int, community_score double, community_reports int,
  hidden_outliers int, confidence int 0–100*, final_score double, badge s10*, divergence_alert bool.
  Indexes: `subject` (subject_type, subject_key), `divergence` (divergence_alert).
- **mood_score_audit**: subject_type s20*, subject_key s64*, mood s24*, reason s24*, prev_final double, next_final double,
  prev_confidence int, next_confidence int, prev_badge s10, next_badge s10, actor_id s36, detail s500.
  Index: `subject` (subject_type, subject_key).

(* = required)

## Function (1)

```json
{
  "$id": "mood-indicator-service",
  "name": "Mood indicator service",
  "runtime": "node-18.0",
  "execute": ["users"],
  "scopes": ["documents.read", "documents.write", "teams.read"],
  "timeout": 15,
  "enabled": true,
  "logging": true,
  "entrypoint": "src/main.js",
  "commands": "npm install",
  "path": "functions/mood-indicator-service"
}
```

The code has no runtime dependencies and targets node 18 (the live runtime of the other functions); it also
runs on node-22. It calls the legacy documents REST API, which TablesDB still serves, so the scopes are
`documents.*` like `record-pair-interest`. **To verify at creation:** if the console only offers
`rows.read` / `rows.write` for this project, use those instead.

Caller identity: the function reads only the `x-appwrite-user-jwt` header that Appwrite injects for a
signed-in caller's execution. The web client never puts a JWT in the body. Anonymous sessions (no e-mail or
phone) are refused, and each account can send at most 10 reports per 24 hours.

`mood_scores` is public and holds aggregates only. `community_score` stays null, and community reports carry
no weight in `final_score`, until there are 10 reviewed reports. `divergence_alert` and `hidden_outliers`
are aggregate counts and flags with no per-person data. They are readable publicly but not shown in the
public UI. Moving them to a reviewer-only table would mean a sixth table, which you can choose instead.
Optional env: `MOOD_REVIEWER_TEAM_ID` (default the Management team). It uses the per-execution dynamic key
from `scopes`, or `APPWRITE_API_KEY` if you prefer to add one in the console.

## Read cost

Public page: 2–3 capped list reads per medicine/food page view while the flag is on (scores ≤ 15 rows,
claims ≤ 100 + 50). Submitting a report: ≤ 3 reads. Moderating: one subject's reports, ≤ 20 pages of 100.
No catalog-wide scans.
