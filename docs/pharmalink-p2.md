# MedS Hub Jobs P2 — notifications, job expiry, recruiter reminders

Status: code only. Nothing is provisioned, no function is deployed and no message is sent by this PR.

## Switches (both default to the safe value)

| Env (function) | Default | Effect |
| --- | --- | --- |
| `PHARMALINK_NOTIFICATIONS_ENABLED` | off | Must be exactly `true` before any push or email is sent. |
| `PHARMALINK_CRON_DRY_RUN` | dry run | `pharmalink-cron` writes and sends nothing unless set to exactly `false`; it returns the plan. |

## What it does

- **Application status messages** (`set_application_status`): one fixed EN/AR push + email to the candidate per
  status change (`reviewing`, `shortlisted`, `interview`, `accepted`, `declined`, `hired`). Text comes only from
  `STATUS_TEMPLATES` in `notify.js`; any recruiter text in the request (`message`, `note`, …) is ignored. Dedupe key
  `stableId(application, status)` is claimed in `pl_notification_state` before sending, so retries never send twice.
  Candidates can opt out with `status_alerts: false` on their profile. A failed send never fails the status change.
- **Job expiry** (`pharmalink-cron`, daily 06:00 UTC = 08:00 Cairo): published jobs whose `closes_at` has passed become
  `expired` with a `job.expire` audit row (actor `system:pharmalink-cron`). Idempotent: a second run finds nothing.
  Recruiters can `reopen_job` an expired job by sending a new future `closes_at`.
- **Recruiter reminders**: `closing_soon` (closes within 3 days) and `open_30_days` (published more than 30 days ago),
  sent to the company's active recruiters. At most one of each kind per job (deterministic key in `pl_notification_state`).
- **New-job alerts**: jobs published in the last 24h are batched into one daily digest: a push to the
  `careers_updates` topic, and email (100 users per message) to `careers_alert_optins` that carry the optional
  `interests: ["jobs"]`. At most one per UTC calendar day (claimed key `stableId("pd", day)`); each digest covers every job published (`published_at`, else `$createdAt`) since the last successful digest, so a skipped day loses nothing. Links are allowlisted to
  `https://medicinesupport.app/careers*` and `/pharmalink*`. No affiliate links are used, so no affiliate disclosure is added.

## Not done (needs owner approval / later work)

- Provisioning: `node scripts/provision-pharmalink-collections.mjs --apply` would add `pl_notification_state`,
  `pl_profiles.status_alerts` and `careers_alert_optins.interests` (attribute only; its permissions are untouched).
- Deploying `pharmalink-cron` and setting its API key (needs messaging + documents scopes).
- UI: a "jobs" toggle on the careers opt-in, and the `/pharmalink/jobs`, `/pharmalink/applications` and
  `/pharmalink/recruiter` pages the links point to (TODO owner: placeholder paths).
- Placeholders kept from P1: 50-point daily cap, 30-day mutual-confirmation rule, EGP/USD flat fees, employer documents list and licence format.
