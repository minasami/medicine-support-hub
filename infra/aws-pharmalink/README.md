# Pharmalink (jobs) on AWS — first flow

**Status: code only. Nothing here is deployed or applied.** Flags default off (`PHARMALINK_ENABLED=false` server-side,
`VITE_PHARMALINK_AWS` unset in the web app → `/jobs` keeps using the existing Supabase path unchanged).

Flow: list jobs → publish vacancy → apply → recruiter reviews applications (+ audited decision).
Out of scope: recruiter $29 unlock (#129), trainer marketplace, courses/enrolments (later in schema `pharmalink`).

| Piece | File |
|---|---|
| Schema `core` (users/companies/memberships) + `pharmalink` (company_roles, jobs, applications, audit) with RLS | `migrations/001-pharmalink-jobs.sql` |
| Least-privilege role `pharmalink_api` (IAM auth, non-owner, NOBYPASSRLS, no CRM/catalog/search/rx grants) | `migrations/001b-pharmalink-api-role.sql` |
| API logic (routes, company scope checks, explicit errors, audit) | `handler.mjs` |
| Lambda entries: API (VPC, RDS IAM) and Appwrite-JWT authorizer (outside VPC) | `lambda/*.mjs` |
| CloudFormation stack `meds-hub-pharmalink` (not deployed) | `template.yaml` |
| Tests (real migrations in PGlite, run as `pharmalink_api`) | `scripts/tests/pharmalink-aws.test.mjs` |
| Web client behind `VITE_PHARMALINK_AWS` | `apps/web/src/lib/pharmalink/` |

Security model: identity = Appwrite user id verified by the authorizer (`GET /account` with the JWT); request bodies
never carry identity. Recruiting needs an **active** `core.memberships` row **and** a `pharmalink.company_roles`
role (`recruiter`/`company_admin`) for that company — checked in the Lambda (clear 403 codes:
`not_company_member`, `membership_revoked`, `missing_role`) and again by RLS via `app.user_id`.

## Enabling (each step needs explicit owner approval)
1. Apply `001` then `001b` on `meds-hub-catalog-pg` as master (loader Lambda `{"sql": ...}`, like 002/003).
2. Seed `core.companies`/`core.memberships`/`pharmalink.company_roles` for pilot companies (admin-only, master user).
3. `aws cloudformation deploy --stack-name meds-hub-pharmalink --template-file template.yaml --capabilities CAPABILITY_IAM --parameter-overrides VpcSubnetIds=... LambdaSecurityGroupId=... DbHost=... DbResourceId=...` (PharmalinkEnabled stays false).
4. `node build.mjs` → `aws lambda update-function-code` for `meds-hub-pharmalink` / `meds-hub-pharmalink-authorizer`.
5. Smoke test, then flip `PharmalinkEnabled=true`; set Amplify env `VITE_PHARMALINK_AWS=true` + `VITE_PHARMALINK_API_URL=<ApiUrl>` on a preview branch first.
