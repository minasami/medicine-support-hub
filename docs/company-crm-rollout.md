# Company CRM in Medicine Support Hub

This extends the verified partner workspace from PR #276. It does not read, import, modify or depend on the Soul Pharma CRM hosted at Hostinger. Hostinger credentials and customer records are not copied.

## Included workflows

- Company-owned business accounts with contact details and geographic area.
- Products with disease area, a two-decimal currency, price and stock balance.
- Assigned visit planning and completion, with notes and completion timestamp.
- Invoices calculated from saved company product prices, explicit tax amount, due date, payment balance and immutable invoice lines. The initial form creates one line; the API supports up to 20.
- Payments with a reference, matching invoice currency, overpayment protection and an atomic updated balance.
- Stock receipts/dispatches with a reason, immutable movement record and atomic updated balance.
- Daily self check-in/check-out, and company attendance views for HR.
- Private, transactional audit events for successful changes.

This is an operational CRM module. It does not implement payroll, incentive calculations, tax reporting, legal invoice certification, returns/refunds, automatic stock dispatch on invoice creation, warehouse transfers, offline financial edits or pharmacy-user access to company finance. Those need separate workflows and acceptance tests. Existing partner enquiries and reviewed distribution availability remain available through their existing service.

## Access policy

The function verifies a session JWT using Appwrite Account, then loads the verified `partner_companies` entry and confirmed membership of its stored team. Client role, owner and company claims cannot replace this check.

| Confirmed team role | CRM access |
| --- | --- |
| `crm_manager` | All company CRM views and workflows; may complete assigned team visits |
| `crm_sales` | Accounts, products, visits and invoice views; create accounts and assign visits |
| `crm_finance` | Accounts/products/invoice/payment views; create invoices and record payments |
| `crm_inventory` | Products and stock; create products and record movements |
| `crm_hr` | Company attendance; check in/out only for oneself |
| `crm_rep` | Accounts/products, own assigned visits and own attendance; plan/complete own visits and check in/out |

Generic team membership/owner roles do not grant CRM access. Assign these roles only after verifying responsibilities; assigning `crm_manager` grants access to financial records. The UI can hide views but the server enforces the policy. Collections have no collection ACLs and records have empty document ACLs, so browser SDK calls cannot bypass the service. Removed/unconfirmed members lose API access; no copied company ACLs remain on CRM documents.

Every related account, product, invoice and pagination cursor is checked against the selected verified company. There is no generic table/SQL interface, no anonymous business-data route and no record deletion endpoint.

## Data and integrity

Supported currencies: EGP, USD, EUR, SAR and AED (two decimal places). Amounts are integer minor units, capped at 1,000,000,000; product quantities are whole units. An invoice uses the product's saved price and currency, not a supplied total. Tax is an explicit amount supplied by an authorized finance user. Confirm tax treatment externally for each company.

Payments and stock changes stage a mutation on the parent invoice/product before reading it inside a transaction. A competing change causes a conflict instead of a partial ledger write. The movement/payment, parent balance and audit commit together. Request IDs are stable across an unchanged UI retry; duplicate creates return a conflict without applying the balance twice. After an uncertain network response, refresh before changing or retrying the request. Check-in IDs are deterministic by company, user and local calendar date, allowing one attendance record per day. `CRM_TIMEZONE` defaults to `Africa/Cairo`; set it explicitly if deploying for a different operating timezone.

Lists return 25 records plus a cursor; they are page views, not company-wide totals. Reference pickers can load more pages. Company/account changes unmount the workspace and discard its old read results.

## Staging rollout

1. Deploy the existing verified partner service and provision its company/team registry first. This PR is stacked on `feat/verified-partner-service` (#276), which depends on #275. Review and merge that chain before this PR.
2. Run `node scripts/provision-crm.mjs` to inspect the dry-run schema. For staging only, set explicit `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, and `APPWRITE_API_KEY`, then run the same command with `--apply`. It creates missing attributes/indexes, checks readiness, and refuses broad existing collection permissions. It does not change existing unsafe permissions silently.
3. Deploy `functions/partner-service` with its existing database transaction/document/team read scopes. Use Appwrite's protected key/dynamic key, never frontend secrets. Keep `CRM_ENABLED` unset/false until schema readiness is confirmed.
4. Create two synthetic verified companies with different teams, assign explicit CRM roles and synthetic users. Do not copy Soul Pharma production data into the test.
5. Run `pnpm run test:company-crm`, `pnpm run test:partner-service`, `pnpm run test:partner-submission`, `pnpm run typecheck`, and `pnpm --filter @workspace/web build`. Test real transaction support on the staging Appwrite version, including simultaneous payments and stock dispatches. Unit tests model conflicts but are not a substitute for that service check.
6. Set staging `CRM_ENABLED=true`, `VITE_PARTNER_SERVICE_ENABLED=true` and `VITE_COMPANY_CRM_ENABLED=true`, then rebuild the frontend. Verify desktop/mobile forms, company switching, revoked membership and all enabled roles using synthetic records.
7. Review before production activation. No schema has been provisioned and no application/function has been deployed by this change.

Rollback: disable the frontend CRM flag and server `CRM_ENABLED`; retain the CRM ledger/audit data. Do not delete financial collections as a rollback. The existing partner routes remain independent.

## Validation for this change

- 101 automated tests passed: 36 CRM, 51 partner-service and 14 partner-submission tests.
- Frozen dependency installation, workspace TypeScript checks and production web builds passed, including a build with both partner/CRM flags enabled.
- A DOM smoke check exercised account creation, exact payment amounts, stable retry IDs and clearing company-specific data/notices.
- Desktop/mobile visual verification remains pending: Chromium could not launch in this environment. No staging Appwrite transaction, schema or role configuration was changed or verified remotely.

## Read-only configuration check

Run `pnpm run crm:readiness` with explicit `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, optional `APPWRITE_DATABASE_ID` (default `medicine_support_hub`), and an API key restricted to collection/function metadata reads. It uses GET requests only, does not fetch business documents or secrets, and exits nonzero when a prerequisite is absent or incompatible. It checks all partner/CRM collection ACLs, enabled status, required attributes, integer bounds, index readiness and the partner function's active deployment and document/team scopes.

An offline metadata snapshot can be checked using `pnpm run crm:readiness --snapshot metadata.json`, where the file contains `{ "collections": [...], "functions": [...] }` with Appwrite collection/function metadata. A passing report certifies configuration only; it cannot certify which code is deployed, document ACLs, confirmed CRM roles, real concurrent transactions or browser layouts.

On 2026-10-10, the connected Appwrite account exposed one MSH project and no dedicated staging project. Read-only inspection found none of the five partner collections or eight CRM collections, and no `partner-service` function. Configuration is not ready for activation. No resources were created or modified. GitHub CI/Quality/package checks passed on the initial CRM commit; two Vercel deployment failures also occur on its parent branch. A separate Cloudflare build failure needs provider build logs to diagnose; it has no error details in the GitHub check.
