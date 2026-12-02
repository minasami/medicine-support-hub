# P3: administrator-only employer onboarding

This is a trusted operator command, not a public API route or a self-service form.
It uses the real shared core tables and shared token/transaction helpers. No new
user directory, company directory or application-role table is introduced.
Payments, sign-up, company membership alone, and existing recruiter rights cannot
invoke this command's privileged database operation.

## Authorization boundary

There are two requirements:

1. A valid shared sign-in JWT resolving to an active core user, for the audit actor.
2. Separately issued administrator IAM database credentials for the dedicated
   `core_employer_admin` PostgreSQL LOGIN role.

The second requirement is the administrative authority. An ordinary user's JWT is
not an admin credential. The operator role is non-owner, NOINHERIT, NOBYPASSRLS and
cannot directly read/write shared tables. It may execute only identity lookup,
actor lookup and the fixed onboarding function. The function runs as NOLOGIN
`core_owner`, with `pg_catalog,pg_temp` search path and narrow INSERT RLS policies;
all existing core tables remain under ENABLE/FORCE RLS. No UPDATE/DELETE policy is
added. The function cannot grant CRM, trainer or patient roles.

Migration: `infra/aws-core/migrations/001-employer-onboarding.sql` (owned by the shared core, PR #299; this branch carries a byte-identical copy), after
`000-core.sql`. It is a run-once migration and refuses to reuse an existing
`core_employer_admin` role. It has not been applied outside disposable tests.
The module Lambda/template receives no admin permissions. A separately approved
operator IAM principal would need `rds-db:connect` to the exact RDS resource's
`dbuser:<resource-id>/core_employer_admin`; never attach this permission to the
MedS Hub Jobs API, browser, payment worker or general application role. Do not grant
other database roles membership in `core_employer_admin`.

## Operator workflow (for a separately authorized future environment)

- Verify the employer and the user's authority to recruit through the admin review
  process. Record a non-PII approval/ticket reference. A payment receipt is not an
  authorization decision and must not trigger this workflow.
- Use an existing active shared user ID. This command does not create users.
- Reuse the existing company ID whenever one exists. Existing companies must be
  verified already; pending, suspended or closed companies cannot be promoted here.
- For a genuinely new, manually verified employer, assign a stable company UUID and
  provide its name. Retain that UUID for retries. The command creates an employer
  with verified status only through this privileged approval path.
- The actor cannot enrol themselves. Existing revoked memberships/roles require a
  separate explicit reauthorization process; this command will not reactivate them.

Example protected request file (identifiers below are placeholders):

```json
{
  "company_id": "10000000-0000-0000-0000-000000000010",
  "recruiter_user_id": "00000000-0000-0000-0000-000000000003",
  "company_name": "Approved employer name",
  "approval_reference": "MSH-APPROVAL-123"
}
```

Omit `company_name` when reusing a verified company; if supplied it must match.
Unknown fields, including role, module, actor, payment status and company status,
are rejected. The only grant is `core.module_roles(pharmalink,recruiter)`.

From `infra/aws-pharmalink`, with dependencies installed, configure:
`ADMIN_DB_HOST`, `ADMIN_DB_NAME`, `RDS_CA_FILE` (official RDS CA bundle),
`APPWRITE_ENDPOINT`, `APPWRITE_PROJECT`, `ADMIN_JWT`, and operator AWS credentials.
The command fixes the database role to `core_employer_admin` and region to us-east-1.
JWTs must not appear in command-line arguments, request files or logs. Then run:

```sh
node admin/onboard-employer.mjs /secure/path/employer-approval.json
```

The command validates the JWT using shared `makeAppwriteAuthorizer`, invokes
`withActor`, and calls the parameterized core operation in one transaction. TLS
verification stays enabled. Successful retries reuse company/membership/grant
records; each approval attempt that succeeds appends `employer.onboard` to
`core.audit`. Existing core triggers audit new company/membership/grant records,
with the validated actor in the same transaction. Approval audit records include
the database principal and reference, but no names, tokens or application text.
Errors roll back all writes, including audit. Output contains IDs and the fixed
grant only. Administrators with database credentials remain a trusted boundary.

## Tests and scope

`npm test` in `infra/aws-pharmalink` includes P3 tests against the actual core
migrations in PGlite: public/runtime denial, payment/role/identity-field rejection,
self-enrolment denial, identity checks, approved onboarding, no CRM/trainer access,
idempotent records, company state checks, revoked-access denial, rollback after a
late audit failure, restricted admin privileges and pinned definer search path.
The existing P1/P2 tests remain intact. Run `npm test` in `infra/aws-core` for the
shared-core regression suite.

No public onboarding route, frontend wiring, payment integration, deployment,
merge, or production data change is part of P3. The administrator identity/IAM
provisioning and live RDS connection are not exercised by these local tests.
