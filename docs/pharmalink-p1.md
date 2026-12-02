# MedS Hub Jobs P1 (Appwrite)

> **Naming:** the product name shown to users is **MedS Hub Jobs** (formerly "Pharmalink"). Internal identifiers keep the old name on purpose so nothing breaks: the `pharmalink/` source folders, the `pharmalink-service` / `pharmalink-cron` function ids, `pl_*` collections, `PHARMALINK_*` / `VITE_PHARMALINK_*` env vars, and the `/pharmalink/*` and `/admin/pharmalink/*` routes.

Backend decided by the owner on 3 Nov 2026: Appwrite (overrides the 16 Oct AWS direction in #298).
**Nothing in this PR is provisioned or deployed.** Collections, function and flag are inert until the owner approves.

## What is included
- `scripts/provision-pharmalink-collections.mjs` — schema as code, dry run by default (`--apply` needs `APPWRITE_API_KEY`).
  Collections: `pl_companies`, `pl_recruiters`, `pl_onboarding_requests`, `pl_jobs`, `pl_applications` (with placement fields
  `hired_at`, `hire_confirmed_by_candidate`, `hire_confirmed_at`, `commission_terms_ref`), `pl_profiles`, `pl_audit`,
  `pl_points_ledger`, `pl_experience_confirmations`. No client create/update/delete on any of them.
- `functions/pharmalink-service` — the only writer. Identity comes from the session JWT; body ids, roles, labels and payment fields are ignored. Every state change writes `pl_audit`.
- Automatic onboarding checks (email domain = company domain, not free-mail, MX resolves, document checklist, not duplicate). **Advisory only — never auto-approve.** The document list is a placeholder (TODO owner).
- Admin onboarding queue at `/admin/pharmalink/onboarding`, registered only when `VITE_PHARMALINK_ADMIN_QUEUE_ENABLED=true`.
- Adapter fix: the Appwrite adapter in `patient-auth.tsx` no longer returns `[]` (fake success) for unsupported requests. Unsupported writes, and unsupported reads on professional/learning/course/employment-verification paths, now throw `AppwriteUnsupportedError`; other unsupported reads keep `[]`.

## Application statuses
submitted → reviewing → shortlisted → interview → accepted → hired, with `declined` from any non-final step (recruiter) and `withdrawn` (applicant only). `hired`, `declined`, `withdrawn` are final.

## Commission (data only in P1)
Candidates are always free. Default `pl_companies.commission_terms` = `{type: "percent_first_month", rate: 15}` (15% of the first month's salary).
A negotiated `{type: "flat", amount, currency}` can be set only by an admin (at approval or via `set_commission_terms`).
`hired` sets `hired_at` only; the candidate's `confirm_hire` stores a snapshot in `commission_terms_ref`. No invoice, no charge, no role change. Invoicing and payment come last (P4).

## Contribution points (data model only in P1; P3 builds the rest)
Pending until an admin accepts; never negative; daily cap (placeholder 50, TODO owner); no self or mutual (30-day placeholder window) confirmations; reversible with audit; never used to sort lists or grant roles; ratings and payments never earn points.

## Tests
`pnpm run test:pharmalink` — ports the #298 authorization/onboarding cases: forged identity, cross-company access, revoked recruiter, inactive company, duplicate application, payment/role fields never grant recruiter rights, no CRM access, `hired` never changes a role, candidates never charged, 15% default, flat fee admin-only, checks never auto-approve, plus points rules.
