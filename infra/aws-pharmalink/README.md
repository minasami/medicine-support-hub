# MedS Hub Jobs AWS milestone 1

Review-only foundation for MedS Hub's jobs module in AWS us-east-1,
following PR #287's separate API/authorizer Lambdas, IAM RDS connection, SQL migration,
HTTP API and esbuild zip packaging. Nothing here deploys infrastructure, runs a
production migration, changes Amplify app `d3lqo1ub8r4z29`, or enables the frontend.
Payments (#129), trainer marketplace, courses/enrolments/progress and legacy-data
migration are deliberately deferred.

## Shared core dependency

This module consumes the shared core contract v1 from PR #299
(`infra/aws-core/migrations/000-core.sql`, `docs/architecture/msh-unified-core.md`). A byte-identical copy of
`infra/aws-core/` is included so tests run against the real core migration (no hand-made fixture schema);
it merges cleanly with #299. Apply 000-core.sql first; 001-pharmalink.sql fails transactionally otherwise.

- Identity: `core.resolve_user(provider, subject)` then transaction-local `msh.user_id`.
- Recruiter rights: `core.module_roles(module='pharmalink', role='recruiter')` via `core.has_module_role`.
  There is no module-local role table, no CRM grant, no self-enrolment, and payment never grants the role.
- Memberships use `status` confirmed/revoked; companies must be `verified`. Runtime never writes to `core`.

## Authorization and persistence

The authorizer validates the bearer JWT against the configured shared Appwrite
`/account`, matching the PR #287 boundary while shared sign-in is migrated. It
passes only provider + subject to the Lambda. This is an explicit compatibility
adapter, not a second authentication system; replace it with the shared sign-in
validator when that contract is finalized. Tokens from other issuers fail closed.
Roles, company IDs and user IDs in client claims/headers do not grant access.
Authorizer caching is disabled; DB membership and module role checks run every request.

The API maps the validated subject to the active core user, and sets the actor
with transaction-local `set_config`. Commit/rollback prevents identity leakage
through pooled connections. All SQL is parameterized. Each table enables and
forces RLS. Runtime `pharmalink_api` is a non-owner, non-superuser, NOBYPASSRLS role;
`pharmalink_owner` is NOLOGIN. The migration refuses unsafe pre-existing roles.
Do not grant the runtime additional role memberships or ownership later.

## The fee, and where it is accepted

The employer accepts the fee terms when they publish a posting, and the posting records the version and the
moment (`053-jobs-fee-terms.sql`). That acceptance is the evidence the fee rests on, so nothing else writes one:
administrator verification does not publish a draft that carries none, and `055` is what enforces that. The
decision, taken 26 Dec 2026: verification verifies, publishing happens when the employer accepts the terms from
the desk, and there is deliberately no second place to accept them. If verification should publish a draft in the
same step again, the acceptance has to be captured where the draft is written first.

Published jobs are discoverable to all active signed-in users across companies.
Company isolation applies to publishing and recruiter application access, not job
discovery. Applicants can see only their own applications; recruiters can access
applications only for companies with an active MedS Hub Jobs recruiter membership.
Composite foreign keys prevent applications being attached to another company's
job. Column privileges prevent rewriting applicant or company scope.

Insert/update triggers append audit records in the same transaction. Runtime
cannot directly create, update or delete audit records. The trigger's NOLOGIN
owner gets only the audit INSERT RLS policy, not a blanket RLS bypass. Audit details
contain status, not application text or tokens. Database administrators remain
trusted and can administer data; this is not tamper-proof storage against DB admins.

All routes require the custom authorizer:

| Route | Behavior |
| --- | --- |
| `GET /pharmalink/jobs?limit=50` | Published jobs, bounded 1–100 |
| `POST /pharmalink/jobs` | Publish `{company_id,title,description}` as an active recruiter |
| `PATCH /pharmalink/jobs/{jobId}` | Recruiter close/reopen vacancy `{status: published\|closed}` |
| `POST /pharmalink/jobs/{jobId}/applications` | Apply with `{cover_note}` as authenticated actor; company derived from job |
| `GET /pharmalink/jobs/{jobId}/applications` | Recruiter-only list, latest 100 |
| `PATCH /pharmalink/applications/{applicationId}` | Recruiter review `{status: reviewing\|shortlisted\|rejected}` or applicant withdraw `{status: withdrawn}` |
| `POST /pharmalink/applications/{applicationId}/withdraw` | Applicant withdraw own application |

List pagination beyond the bounded first page and audit access UI are follow-ups.
Missing/hidden applications return 404 to avoid disclosing cross-company existence.
Duplicate applications return 409. Unknown request fields (including identity
fields) are rejected. Failures roll back both business changes and audit entries.

## Frontend remains off

`apps/web/src/lib/pharmalink/api.ts` provides a typed, opt-in client:

```dotenv
VITE_PHARMALINK_AWS=false
VITE_PHARMALINK_API_URL=
```

An absent flag also means false. Disabled clients do not fetch a token or make a
network request. When later integrated, inject a fresh JWT supplier from shared
sign-in. There is no fallback to Supabase/Appwrite data writes on AWS API errors.
This milestone intentionally does not import the client into the jobs page or
change the current jobs flows; enabling the variable alone does not switch that
page. No Supabase changes are included.

## Local verification and packaging

```sh
cd infra/aws-pharmalink
npm ci
npm test
# Supply the official us-east-1 RDS CA PEM bundle, obtained from AWS's trust store:
# https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem
RDS_CA_FILE=/path/to/us-east-1-bundle.pem npm run build
cfn-lint template.yaml
```

Tests execute the actual migration and API queries in PGlite (embedded PostgreSQL),
switching session authorization to the non-owner runtime. They cover anonymous,
cross-company, recruiter without company, revoked membership/module role, inactive
identity/company, identity spoofing, duplicate rollback, audit immutability and the
publish/apply/review happy path. Separate tests cover remote token validation and
the frontend default-off gate. No external accounts or databases are used.

Packaging produces `dist/api.zip` and `dist/authorizer.zip`, with dependencies and
the RDS CA in the API zip. TLS certificate verification stays enabled. There is no
upload/deploy command or workflow change. Lockfile pins local build/test dependencies.

Before a separately authorized deployment: reconcile core identity contract; test
against the target RDS PostgreSQL version; apply the migration as an administrator;
provision shared memberships and module grants; enable RDS IAM auth; supply private
subnets and a security group allowed to reach RDS 5432; supply immutable artifact
keys and exact web origin to the template in us-east-1. API IAM can connect only as
`pharmalink_api`; the internet-facing authorizer has no DB permissions. API Lambda
runs in the VPC, while authorizer remains outside it as in PR #287.
`Enabled=false` is the template default. Live RDS IAM/TLS, API Gateway token flow
and shared sign-in integration are not exercised by local tests. Production and
Amplify are unchanged by this PR.

## P3 employer onboarding

The [administrator command](admin/README.md) onboards employers through shared
core only. It requires a validated shared identity and separate administrator IAM
DB credentials, grants only MedS Hub Jobs recruiter, and records approval audit data
atomically. No public self-enrolment or payment-triggered role grant is exposed.
Apply the additional core migration only during a separately authorized rollout.
