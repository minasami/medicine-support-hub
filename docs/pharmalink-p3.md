# MedS Hub Jobs P3 — fit signals, suggestions, checks, points, flags

Everything here is **off by default**: `PHARMALINK_P3_ENABLED=true` turns it on (P3 actions return 404 otherwise).
Messages additionally need the P2 notify flag; the cron is dry-run by default. Nothing was provisioned or deployed.

## Fit signals (factual only)
Computed in `pharmalink-service` on apply and on profile change: "meets X/Y listed skills", city match (or remote),
licence on file / confirmed by admin, years of experience vs the job's optional `min_years_experience`.
The candidate (`my_applications`) and the recruiter (`list_applications`) get the same object.
Lists are ordered by application time only — never sorted or filtered by fit or points. Nothing is auto-rejected and
no status changes automatically.

## Job suggestions
On publish, open-to-work candidates who fit (and did not turn off `job_suggestions`) get one suggestion per day at
most, via the P2 notify path. The candidate decides whether to apply.

## Licence and profile checks
`submit_licence` checks the number against a placeholder pattern (`PHARMALINK_LICENCE_PATTERN`, TODO owner) and the
file type (PDF/JPEG/PNG) and size (5 MB). The result is `format_ok` or `needs_review` — never "verified". An admin
confirms through `review_queue_item`, which sets `licence_status=confirmed_by_admin` (accept) or `rejected` (reject; the candidate can submit again).
Incomplete-profile reminders: weekly, at most 3 per person (cron, P3 option).

## Points
Earning actions from the plan; entries are pending until hire confirmation or admin acceptance. 50/day cap,
30-day mutual rule, no points for ratings, never negative, no payment path. Every entry is reversible with an audit
entry; owners can `dispute_points_entry`. `public_badges` shows level + badges only — no totals, no ranking.
Levels and the 7-day SLA are placeholders (TODO owner).

## Spam/duplicate flags
Jobs, applications and onboarding requests that trip simple checks (links, phone numbers, duplicates, volume) are
held for an admin (hidden, status unchanged). Held onboarding requests appear in `list_onboarding_queue` (with
`held` and `flag_reasons`); held jobs and applications appear in `list_review_queue` (kind `flag`). Nothing is ever deleted.
