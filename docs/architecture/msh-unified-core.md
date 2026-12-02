# MSH unified core (AWS) — contract v1

Status: **draft, not applied**. Nothing here deploys, migrates or changes Amplify app `d3lqo1ub8r4z29`,
API Gateway, Lambda or RDS. Region: AWS us-east-1. Patterns follow merged PR #287 (`infra/aws-search-aliases`):
separate API + authorizer Lambdas, IAM-authenticated RDS Postgres connection with a least-privilege role,
plain SQL migrations, esbuild zip packaging, embedded-Postgres (PGlite) tests.

Files:
- `infra/aws-core/migrations/000-core.sql` — schema `core` (the only identity/company/membership/role store).
- `infra/aws-core/lambda/auth.mjs` — shared authorizer + per-request helper (`withActor`, `requireModuleRole`).
- `infra/aws-core/tests/core.test.mjs` — RLS, role separation, revocation tests (`cd infra/aws-core && npm ci && npm test`).

## 1. Modules

| Module | Code | State | Owner of module data |
|---|---|---|---|
| Patients / pharmacies (catalog, search, Rx/quotes) | `patient` | **Live** (Appwrite + AWS search aliases) | existing app |
| Traklly — company sales CRM (accounts, products, visits, invoices, payments, stock movements, attendance, audit) | `crm` | PR #278 on Appwrite (staging only) → port to AWS schema `crm` | Traklly chat |
| MedS Hub Jobs — jobs (vacancies, applications, review); later trainers/courses | `pharmalink` | PR #298 (AWS, draft) | Pharmalink chat (ChatGPT conversation title; rename manually) |

Every module gets its own schema (`crm`, `pharmalink`, …), its own NOLOGIN owner role and its own
LOGIN runtime role (`<module>_api`, IAM auth only, NOSUPERUSER, **NOBYPASSRLS**, NOINHERIT). Modules never
create user/company/membership/role tables of their own.

## 2. Shared identity (`core`)

- `core.users` — one row per human. `(auth_provider, auth_subject)` unique; today `appwrite` + Appwrite `$id`.
  Deactivate (`is_active=false`), never delete.
- `core.companies` — pharmacies, distributors, manufacturers, employers, training providers.
  `status`: pending | verified | suspended | closed; `is_active` (generated) = verified.
- `core.memberships` — user ↔ company, `status` **confirmed | revoked** (`is_active` generated = confirmed).
  Revoke, never delete. Unique per (user, company).
- `core.module_roles` — `(membership_id, module, role)` with `granted_by`, `revoked_at`. Allowed pairs are a CHECK:
  - `crm`: crm_manager, crm_sales, crm_rep, crm_finance, crm_inventory, crm_hr (same names as PR #278)
  - `pharmalink`: recruiter, trainer
  - `patient`: pharmacist, pharmacy_admin
- `core.external_ids` — legacy ID map (see §5).
- `core.audit` — append-only lifecycle audit for the tables above (trigger-written, no PII).

Token validation: API Gateway HTTP API Lambda **REQUEST authorizer**, result TTL 0, validates the bearer
Appwrite JWT server-side against `<APPWRITE_ENDPOINT>/account` (https only, 5 s timeout, no redirects) and
passes only `{authProvider, authSubject}` to the API Lambda. IdP labels/prefs/teams are ignored. When sign-in
moves to Cognito, only the authorizer changes (`auth_provider='cognito'`).

Per request (`withActor`): one transaction → `core.resolve_user(provider, subject)` (SECURITY DEFINER; runtime
roles never need to read all users) → `set_config('msh.user_id', id, true)` (transaction-local) → module work →
COMMIT/ROLLBACK. Authorization: `core.has_module_role(company, module, roles[])` / `core.is_member(company)`.

## 3. Module permission separation (hard rules)

1. A role belongs to exactly one module. `has_module_role` checks the module explicitly; there is no
   cross-module or "super" role. **A MedS Hub Jobs recruiter gets no CRM access**, and a CRM manager gets no
   MedS Hub Jobs recruiter rights, even inside the same company.
2. Membership alone grants nothing in a module; it is a precondition.
3. **Payment never grants roles.** Subscriptions/checkouts (Whop, Stripe, CRM invoices/payments) may at most
   flip a module *feature flag/entitlement*; role rows are written only by the trusted admin path with a human
   `granted_by`. No endpoint creates roles from request fields; no self-enrolment as recruiter/manager.
4. Revocation (membership revoked, role `revoked_at`, user inactive, company not verified) takes effect on the
   next request (authorizer TTL 0, checks in-transaction).
5. Runtime roles never get INSERT/UPDATE/DELETE on `core.*`.

## 4. RLS approach

- `ENABLE` + `FORCE ROW LEVEL SECURITY` on every table in `core` and every module schema; tables owned by a
  NOLOGIN owner role; runtime role is not owner, has NOBYPASSRLS, column-level INSERT/UPDATE grants only.
- Policies key on `core.current_user_id()` (GUC `msh.user_id`) plus `core.has_module_role(...)` with the row's
  `company_id`. Every module row carries `company_id` (FK to `core.companies`); child rows carry it too and use
  composite FKs `(parent_id, company_id)` so a row cannot point into another company.
- Core policies: a runtime role sees only its own `users` row, its own memberships/roles, and verified companies.
  `external_ids` and `audit` have no runtime read policy.
- SECURITY DEFINER functions pin `search_path = pg_catalog, pg_temp` and use schema-qualified names.
- The GUC is trusted because only the Lambda sets it after validation and all SQL is parameterised. Defence in
  depth: handlers still call `requireModuleRole` before writes, and RLS repeats the check.
- **Audit conventions**: each module has `<module>.audit(id, company_id, actor_id, action, entity_id, details jsonb,
  at)`; `action = '<table>.<insert|update>'`; written by a SECURITY DEFINER trigger owned by the module owner;
  runtime has no direct INSERT/UPDATE/DELETE; `details` holds status/amount-style fields only — never free text,
  names, emails, phone numbers or tokens. Money audit (CRM) records minor units + request id.

## 5. ID mapping from Appwrite

| Appwrite | core | Mapping |
|---|---|---|
| User `$id` | `core.users` | `auth_provider='appwrite'`, `auth_subject=$id`; also `external_ids(kind='user')` |
| `partner_companies` doc `$id` (status verified) | `core.companies` (status verified) | `external_ids(kind='company')` |
| Company `team_id` (Appwrite Team) | same company | `external_ids(kind='team')` → company id |
| Team membership (confirmed) | `core.memberships` (confirmed) | `external_ids(kind='membership')`; unconfirmed/owner-only memberships are not imported |
| Team roles `crm_*` | `core.module_roles(module='crm')` | `granted_by` = migration actor; no other roles inferred |
| MedS Hub Jobs legacy recruiter flags | `core.module_roles(module='pharmalink', role='recruiter')` | explicit list reviewed by a human |
| CRM docs (`crm_accounts` … `crm_audit_events`, `company_profile_id`) | `crm.*` with `company_id` | new uuid per doc, old `$id` kept in a `legacy_id` column per module table |

Imports are idempotent (upsert on `external_ids`), dry-run first, and never copy secrets/sessions.

## 6. Milestone order

**Core**
- C0 (this PR) contract + helper + tests. C1 add `infra/aws-core` tests to CI. C2 admin Lambda for
  membership/role grant/revoke (audited, human `granted_by`). C3 Appwrite → core ID import (dry-run, then apply
  with approval). C4 Cognito authorizer option.

**MedS Hub Jobs (PR #298)** — P1 align to core (use `core.module_roles`, `msh.user_id`, `withActor`), CI tests;
P2 close/reopen vacancy + applicant withdraw; P3 employer company onboarding via admin path; P4 trainers/courses;
P5 frontend wiring behind `VITE_PHARMALINK_AWS`; payments (#129) last and entitlement-only.

**Traklly CRM (PR #278 → AWS)** — T1 `crm` schema: accounts, products (read-only roles first);
T2 visits + attendance; T3 invoices/payments/stock movements with idempotent request ids and row locks
(port the competing-payment/stock tests); T4 audit + reports; T5 Appwrite data import; T6 frontend switch.

**Patients/pharmacies** — stays live on Appwrite; moves to `patient` module after CRM T3, using the same core.

No step deploys or migrates production without explicit user approval.
