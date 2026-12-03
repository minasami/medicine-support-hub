# MedS Hub Jobs — employer job-posting pilot (DEFAULT OFF)

Employers can read how MedS Hub Jobs works, post a short job, and an admin approves or rejects each post one at a time.
Only approved posts appear on `/jobs`. **Nothing in this PR is deployed, provisioned or switched on.**

## The model (shown on `/jobs/employers`, EN + AR)
- Browsing and receiving candidates is free.
- 15% of the hired person's first month's salary, **only after a confirmed hire** (same default as `DEFAULT_COMMISSION_TERMS` in `pl-access.js`).
- No upfront payment, no subscription, no posting fee.

There is **no payment, invoice, checkout or charge code** in this pilot. The accepted terms are stored as data on the submission
(`terms: {type: "percent_first_month", rate: 15, upfront: 0, charged_only_after: "confirmed_hire"}` + `consent_version`).

## Flags
| Where | Variable | Default | Effect |
| --- | --- | --- | --- |
| Web build | `VITE_PHARMALINK_EMPLOYER_ENABLED=true` | off | Registers `/jobs/employers` and `/admin/pharmalink/jobs`; `/jobs` shows approved employer jobs instead of the "not available" page. |
| `pharmalink-service` env | `PHARMALINK_EMPLOYER_ENABLED=true` | off | Enables the four employer actions. Off: each answers 404 "Not enabled" before any read or write. |

With the web flag off, `/jobs` renders exactly the same `LegacyUnavailablePage` as before and the new routes do not exist.
Links from other pages to `/careers-ai` are unchanged; the flag-on `/jobs` page also links to `/careers-ai`.

## Flow
1. `/jobs/employers` (signed-in user) → `submit_employer_job` with company, contact name, contact email, job title, city,
   1–8 requirements, employment/workplace type, `consent: true`, `terms_version`. Validated on the client and again on the server.
   At most 3 pending posts per account.
2. Stored as **`pl_review_items`** (`kind: "employer_job"`, `status: "pending"`), document permissions = admins only
   (same `adminRead()` as `pl_audit`). Nothing is public yet; no `pl_jobs` document exists.
3. `/admin/pharmalink/jobs` → `list_employer_job_queue` (oldest 50, capped) and `review_employer_job` (one `item_id` per call,
   arrays refused). Same admin check as `/admin/pharmalink/onboarding`: `isAdmin()` in `pl-access.js` (labels
   `admin` / `platform_admin` / `super_admin` or team `PHARMALINK_ADMIN_TEAM_ID`). Admins cannot approve their own post.
   The generic P3 review queue does not list or decide these items.
4. Approve → a **`pl_jobs`** document with `read("any")` and public fields only (company name, title, city, requirements, types),
   `company_id = "employer_submission"`, `closes_at` = approval + 60 days (agreed default, decided by the owner on 2026-12-03; pharmalink-cron expires it). The `pl_jobs` document id is derived from the submission id (`j_<item id>`), so two concurrent approvals cannot create a second job; a 409 on create is treated as already approved. Reject → nothing is published.
   `close_employer_job` (admin) takes an approved job off `/jobs` (status `closed`); nothing is deleted.
5. `/jobs` reads `pl_jobs` as a guest: `company_id = "employer_submission"`, `status = "published"`, newest first, 20 per page,
   cursor pagination, `Query.select` of public fields. Held, closed and expired jobs are dropped client-side too.
   Recruiter-published jobs (`publish_job`, not admin-reviewed per post) are **not** shown by this pilot.

## Personal data, consent, retention
- Personal data stored: employer contact name + email, and the signed-in account email. Only in the admin-only `pl_review_items` payload.
  Never on `pl_jobs`, never on `/jobs`, never returned to non-admins (the submitter cannot read it back either).
- Consent: required checkbox (`consent_version` `pl-employer-2026-12-v1`, `consented_at` stored server-side).
- Retention (stated on the form): contact details of posts that are not approved are kept up to 12 months, then removed on request
  or in the next **manual** cleanup. There is no automatic deletion job; any purge needs owner approval.
- Candidate data: none. Applying to pilot jobs is refused server-side (`apply` → 409), the submitter has no recruiter grant
  (so `list_applications` / `close_job` → 403), and no employer action reads `pl_profiles` or `pl_applications`.

## Reused, not duplicated
- `pharmalink-service` (only writer of `pl_*`), its `isAdmin`, `audit`, `boundPayload`, `adminRead()` and `jobDocPermissions()`.
- Existing, already-provisioned collections `pl_review_items` and `pl_jobs` and their indexes. **No new collection, attribute or index.**
- `execRx` client and the `/admin/pharmalink/onboarding` page layout.
- Not touched: the AWS draft (#297, `apps/web/src/lib/pharmalink/api.ts`) and the legacy Supabase `/jobs` code.

## Manual steps (owner approval needed; none done in this PR)
1. Redeploy `pharmalink-service` from this branch once merged, and set `PHARMALINK_EMPLOYER_ENABLED=true` on it.
2. Set `VITE_PHARMALINK_EMPLOYER_ENABLED=true` in the web build and redeploy the site.
3. No provision script to run.

## Deliberately out of scope
Applications to pilot jobs, employer accounts/dashboards, hire confirmation for pilot jobs, invoicing and payment,
employer status page ("my posts"), email notifications, editing a post after submission, automatic retention purge.
