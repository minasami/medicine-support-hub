# AWS CRM — T1 on shared MSH core

Draft steps 1–3, stacked on #299 (`core/unified-contract`). Reuses the real core migration and shared auth unchanged. No parallel users, companies, memberships or roles. Access follows #278; PGlite testing follows #298.

| Core CRM role | Read accounts | Create accounts | Read products | Create products |
| --- | --- | --- | --- | --- |
| crm_manager | Yes | Yes | Yes | Yes |
| crm_sales | Yes | Yes | Yes | No |
| crm_rep | Yes | No | Yes | No |
| crm_finance | Yes | No | Yes | No |
| crm_inventory | No | No | Yes | Yes |
| crm_hr | No | No | No | No |

MedS Hub Jobs recruiter, membership alone, anonymous users, revoked grants, inactive users and unverified companies get no CRM access. Company-scoped module permissions are checked in both the handler and forced RLS.

## Routes

- GET `/crm/accounts?company_id=<uuid>` and `/crm/products?company_id=<uuid>` return the first 100 records ordered by creation time and ID. Pagination is deferred.
- POST `/crm/accounts`: company_id, name, account_type (doctor/pharmacy/hospital/distributor), optional area/email/phone.
- POST `/crm/products`: company_id, name, currency (EGP/USD/EUR/SAR/AED), integer price_minor (0–1,000,000,000), optional disease_area. Initial stock is always zero.
- No update/delete endpoints. Clients cannot supply actor IDs, legacy IDs, stock or roles.
- Atomic append-only audit contains actor/company/entity IDs and action. Details contain only price_minor/currency for products and an empty object for accounts, with no contact data.

`crm_owner` is NOLOGIN; `crm_api` is LOGIN, NOINHERIT and NOBYPASSRLS. The runtime's only core privileges are schema USAGE and the four approved helper functions. Only the owner receives column REFERENCES privileges for foreign keys. Neither receives core table SELECT or write grants. Apply once as a migration administrator after core. On RDS, the migration grants built-in rds_iam; local PostgreSQL may omit this role. Tests provide an inert role stub, not IAM authentication.

## Verification

```sh
cd infra/aws-crm
npm ci --ignore-scripts
npm test
```

Tests execute the actual core and CRM SQL in PGlite, using the real handler/shared auth as crm_api. Coverage includes all six roles, cross-module/company denial, revocation, direct SQL privilege attacks, input validation, private atomic audit, database rollback, pooled actor cleanup and catalog RLS/role flags. No live services or credentials are required.

## Future deployment prerequisites (not applied)

The backend defaults off; CRM_AWS_ENABLED must explicitly be true. Package this directory together with infra/aws-core/lambda/auth.mjs, dependencies and the trusted RDS regional CA at lambda/rds-ca.pem. DB_HOST, DB_NAME, DB_USER=crm_api and AWS_REGION are required. The pool uses IAM tokens and verified TLS. Supply narrowly scoped rds-db:connect permission and database networking separately.

API Gateway must protect every route using lambda/authorizer.mjs, the shared core authorizer's environment settings, and cache TTL zero. Do not expose a function URL or allow untrusted direct Lambda invocation: the handler trusts gateway authorizer context, never bearer/body claims. The handler entrypoint is lambda/api.mjs. Live RDS/IAM, gateway authorization and deployment packaging are not verified by PGlite.

T2 visits/attendance, T3 invoices/payments/stock with request-id idempotency and row locks, competing-payment/stock tests, and the dry-run mapping script remain follow-ups. Identity mappings must use core.external_ids; module records can use company-scoped legacy_id. This PR performs no deploy, AWS/Appwrite write or merge.
