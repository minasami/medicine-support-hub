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
7. Review before production activation. Production remains unchanged. Staging provisioning and service deployment are documented below.

Rollback: disable the frontend CRM flag and server `CRM_ENABLED`; retain the CRM ledger/audit data. Do not delete financial collections as a rollback. The existing partner routes remain independent.

## Validation for this change

- 113 automated tests passed: 48 CRM, 51 partner-service and 14 partner-submission tests.
- Frozen dependency installation, workspace TypeScript checks and production web builds passed, including a build with both partner/CRM flags enabled.
- A DOM smoke check exercised account creation, exact payment amounts, stable retry IDs and clearing company-specific data/notices.
- Cloud browser checks passed using the actual CRM component with synthetic responses: account creation, exact payment amounts, stable retry IDs, company-data/notices reset, representative resource filtering and desktop/mobile layout. These are component checks, not a signed-in end-to-end backend test.

## Read-only configuration check

Run `pnpm run crm:readiness` with explicit `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, optional `APPWRITE_DATABASE_ID` (default `medicine_support_hub`), and an API key restricted to collection/function metadata reads. It uses GET requests only, does not fetch business documents or secrets, and exits nonzero when a prerequisite is absent or incompatible. It checks all partner/CRM collection ACLs, enabled status, required attributes, integer bounds, index readiness and the partner function's active deployment and document/team scopes.

An offline metadata snapshot can be checked using `pnpm run crm:readiness --snapshot metadata.json`, where the file contains `{ "collections": [...], "functions": [...] }` with Appwrite collection/function metadata. A passing report certifies configuration only; it cannot certify which code is deployed, document ACLs, confirmed CRM roles, real concurrent transactions or browser layouts.

On 2026-10-10, the connected Appwrite account exposed one MSH project and no dedicated staging project. Read-only inspection found none of the five partner collections or eight CRM collections, and no `partner-service` function. Configuration is not ready for activation. No resources were created or modified. GitHub CI/Quality/package checks passed on the initial CRM commit; two Vercel deployment failures also occur on its parent branch. A separate Cloudflare build failure needs provider build logs to diagnose; it has no error details in the GitHub check.

## Isolated staging validation — 2026-10-11 (Africa/Cairo)

Created `medicine-support-hub-staging` (Frankfurt), project `6acaa7f2000198cca9e7`, in the existing education organization. The production MSH project and Hostinger were not modified. The staging database `medicine_support_hub` contains all five private partner and eight private CRM collections, with available attributes/indexes and empty collection ACLs. The `partner-service` function is deployed with `CRM_ENABLED=true`, required document/team scopes and **empty execution permissions**; it has no public browser execution access. Two synthetic verified companies and three synthetic users were used; no production records or credentials were copied.

Provisioning exposed the invoice schema's row-size budget: declaring `lines_json` as 16,000 characters exceeded Appwrite's 65,535-byte collection budget after other fields and metadata. It is now limited to 12,000 characters, with matching server validation. Staging also exposed generic conflict messages hiding business-rule errors; overpayment and insufficient-stock messages are now preserved. Both fixes have regression tests. An unused second test database was removed after diagnosing the misleading provisioning error; the final setup uses one database.

Verified against the deployed staging service:

- Accounts, products and invoices persist successfully; payment and stock changes return confirmed receipts.
- A duplicate payment request returns 409 without incrementing the balance again.
- Cross-company reads and a representative's payment attempt return 403. Removing confirmed membership immediately blocks CRM access; the synthetic representative role was restored afterward.
- Assigned visits can be completed, and self attendance supports check-in/out; duplicate daily check-in returns 409.
- Overpayment and excessive stock dispatch return explicit business conflict messages.

Deterministic competing transactions were staged through Appwrite's transaction API using the same parent-lock, ledger, balance and audit sequence as the service. One payment transaction committed and the other failed with `transaction_conflict` (409): the invoice was paid 9,000 of 10,000 minor units, with no losing payment or audit record. The matching stock test left two units, with no losing movement or audit record. Explicit rollback discarded a staged movement and balance update. These verify real storage behavior; they do not replace browser concurrency/uncertain-response checks.

The read-only configuration checker passed against the staging metadata. Full signed-in frontend/backend checks remain pending. Anonymous staging isolation checks passed as documented below. The full frontend has not been deployed for staging, and production activation still requires review of #275 → #276 → this PR. Staging function deployment: `6acaa986ca2ccf86f5e6`.

## Browser component checks — 2026-10-11 (Africa/Cairo)

`node scripts/e2e/build-company-crm-browser.mjs` builds the actual `CompanyCrm` component with synthetic request responses and the production stylesheet (run the web build first). The standalone fixture is not imported by the production app. Its form page blocks network connections with a Content Security Policy; it contains no backend credentials. It supports test company/role switching, a simulated uncertain save, and request history inspection.

The fixture was deployed as `crm-ui-checks` in the isolated staging project, without function scopes. Its Appwrite deployment preview requires organization access. In a real cloud browser, account creation displayed its receipt and new row; a payment retry reused the identical request ID and converted `10.25` to `1025` minor units. Switching companies removed the previous company's account and success notice. The representative view exposed accounts, products, visits and attendance only. All seven settled resource views had page scroll width equal to viewport width at a 375px iframe (360px content width when a vertical scrollbar appeared). A 1200px desktop viewport also had no page overflow. Tables retain their own horizontal scrolling. No app-origin console errors were observed; the browser extension emitted unrelated metadata errors.

This does not establish mobile-device behavior, all role combinations, real network concurrency, or authenticated browser access to the staging function. Those remain rollout checks before activation.

## Anonymous staging isolation — 2026-10-11 (Africa/Cairo)

`pnpm run crm:anonymous` makes GET requests with only an explicit project ID: no key, JWT, cookie or session. Configure `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, optional `APPWRITE_DATABASE_ID`, and optional `CRM_ANONYMOUS_SAMPLES` containing `[{"collection":"crm_accounts","document":"confirmed-existing-id"}]`. Confirm each sample exists separately with a privileged staging read first: a missing-document response alone cannot prove isolation. The checker logs status/pass results only, never returned business records. Empty lists or explicit authorization denial pass; missing collections, rate limits, service errors, unreadable responses and visible records fail.

Against the Frankfurt staging project, all eight anonymous CRM list requests returned HTTP 200 with zero total records and an empty documents array. Known account, product and invoice samples separately confirmed to exist with empty document ACLs each returned HTTP 404 `document_not_found` anonymously. All 11 probes passed. Six checker regression tests cover hidden records, leaked records/counts, service errors and credential-free requests. This verifies anonymous raw-document access only; it does not establish signed-in raw access isolation or end-to-end browser execution.

## Signed-in raw database isolation — 2026-10-11 (Africa/Cairo)

`pnpm run crm:signed-in` accepts a single JSON configuration line through stdin containing `endpoint`, `projectId`, optional `databaseId`, `samples`, a short-lived synthetic `jwt` and `expectedUserId`. Keep tokens out of command arguments, shell history and checked-in files. The checker verifies `/account` before and after its GET-only database probes; wrong, expired or changed identities cannot certify isolation. It reports statuses only, without tokens or business records.

Tested the synthetic manager, representative and other-company user in staging. Each identity was verified before and after all eight collection lists and three known-record probes. Every list returned zero records, and the separately confirmed account, product and invoice records each returned 404. All 33 business probes passed. Temporary test sessions were deleted afterward. Four regression tests cover valid identity, invalid/wrong identity, readable private records and identity expiration during the probes.

These checks establish direct database isolation for the three tested identities. They do not replace a complete signed-in frontend/backend workflow or browser network-concurrency test. The staging function still has empty execution permissions; no access permissions were broadened for these checks.

## Live frontend request checks — 2026-10-11 (Africa/Cairo)

`pnpm run crm:live-client` loads the actual frontend `crmRequest` and `partnerRequest` functions and the installed Appwrite Web SDK. It substitutes an explicit synthetic staging SDK configuration, not server responses. The check is restricted to project `6acaa7f2000198cca9e7` at the Frankfurt endpoint. Provide one JSON configuration line on stdin with `endpoint`, `projectId`, a temporary `session`, `expectedUserId`, `companyId`, and `mode` (`execution-denied`, `manager-write`, or `representative`). Manager-write creates a synthetic account. Feature flags are enabled in the isolated loaded modules; the production bundle is unchanged. No credentials are stored in the script or reported in results.

The manager passed six live checks: identity/capabilities, own-company account list, foreign-company rejection, a confirmed synthetic account receipt, reloading that saved record, and unchanged retry rejection. The representative passed four: identity/capabilities, own-company accounts, foreign-company rejection and payment-view rejection. Real `Account.get`, `Account.createJWT` and `Functions.createExecution` calls backed these checks. This establishes client-wrapper/SDK/service integration, not browser-cookie sign-in or a complete rendered browser workflow.

For this test, execution permissions were temporarily restricted to the two synthetic users. Appwrite's function-update API resets omitted fields: an execute-only update cleared scopes, and a scopes-only update cleared execute access. Preserving the complete original configuration resolved that test setup error without application code changes. The same source was redeployed in staging as `6acb6a6be75804241b77`. After testing, the complete original configuration was restored, including empty execution permissions, and temporary sessions were removed. The restored empty execution ACL was also checked using a still-valid synthetic session. A metadata readiness pass cannot replace these live dynamic-key checks.

## Rendered live staging checks — 2026-10-11 (Africa/Cairo)

`node scripts/e2e/build-company-crm-live-browser.mjs` builds a separate harness with the actual `CompanyCrm`, frontend request wrappers and Appwrite SDK. Its build configuration targets only the Frankfurt staging project and enables the two feature flags. It embeds no credentials, intercepts no service responses, and is not imported by the production application. Run the web build first for its production stylesheet. Connect a disposable anonymous Appwrite test session, grant the displayed user confirmed membership in a synthetic company and user-specific function execution through the staging operator, then reload CRM access. No invitation email or SMS is sent.

The organization-protected `crm-live-checks` preview was tested in a cloud browser against the live staging service:

- Before granting execution access, CRM access was denied.
- As a confirmed manager, the account form saved a synthetic account, displayed a success receipt, and loaded the saved row after a refresh.
- The payment form rejected `11.00` against a synthetic `10.00` remaining balance, preserved the inputs and displayed `Payment exceeds the outstanding balance.` No payment was added to the displayed ledger.
- Switching to a company without membership cleared the previous company's records and displayed `Confirmed company membership is required.`
- Changing the same test user's confirmed role to `crm_rep` and remounting CRM exposed only accounts, products, visits and attendance; account creation and financial views were absent.
- Removing membership while the CRM remained open caused the next ordinary record refresh to be denied and removed the previously displayed account rows.
- Signing out unmounted CRM and removed its records from the page.

Cleanup restored every original function setting, including empty execution permissions, removed the synthetic membership, verified zero remaining test sessions, blocked the disposable user while reserving its audit identity, disabled the live preview and removed its temporary web-platform registration. The synthetic account and audit history remain in staging. Deployment `6acb904be4201a55a59e` contains the harness only; the full MSH frontend was not deployed. The staging-only screenshot records the overpayment error and preserved form values.

These checks establish rendered component/SDK/service integration with a real browser session. They do not certify the full application's email/password login flow, every role/resource workflow, simultaneous browser submissions or uncertain network responses. Those remain separate rollout checks, along with review of the stacked PRs. Production and Hostinger remain unchanged.

## Live role workflows and competing browser submissions — 2026-10-11 (Africa/Cairo)

Reused the same live harness with a fresh disposable synthetic session, confirmed membership and execution access limited to that user. Changed the user's role through the staging operator and remounted CRM between role checks. No application or function code changed for these tests.

| Role | Rendered live result |
| --- | --- |
| `crm_inventory` | Only products and stock views. Created a product at EGP 10.25, recorded five units, rejected a six-unit dispatch with `Insufficient stock.`, and reloaded an unchanged five-unit balance with no failed movement row. |
| `crm_finance` | Only accounts, products, invoices and payments. Created an invoice for two units plus EGP 0.50 tax: EGP 21.00 total. Recorded EGP 10.25, then reloaded EGP 10.25 paid and EGP 10.75 due. |
| `crm_sales` | Only accounts, products, visits and invoice views. Planned a synthetic visit assigned to the test user. An already-open finance form submitted after the role change was rejected by the server, without a payment row. |
| `crm_rep` | Only accounts, products, visits and attendance. Saw its assigned visit without the other representative's visit, completed it, saw only its own attendance, and checked out successfully. |
| `crm_hr` | Only attendance. Saw existing company attendance and recorded the test user's own check-in. |

A second daily check-in after checkout was rejected with the conflict/retry message; the representative's attendance table still contained exactly one completed record. The manager view and company/membership isolation were checked in the earlier browser session above. This is evidence for the tested paths, not every possible role combination or assignment.

Two browser tabs then shared the same real session and independently loaded the same invoice at EGP 10.75 due. Both payment forms submitted EGP 7.00 concurrently using distinct references. Tab A displayed a successful save; tab B displayed the conflict/retry error and retained its values. Retrying tab B returned the overpayment explanation. A fresh ledger read contained exactly one competing payment and no losing payment; the invoice reloaded as EGP 21.00 total, EGP 17.25 paid and EGP 3.75 due.

Both tabs independently loaded the five-unit product and submitted three-unit dispatches concurrently. One saved; the other returned `Insufficient stock.` A fresh movement list contained one competing dispatch and no losing dispatch. Reloading the product confirmed two units remained. The payment test observed a conflict; the stock test observed the business balance guard. These browser checks complement the deterministic transaction collision tests above and do not prove that every simultaneous submission overlaps inside the transaction.

Cleanup again restored the complete original function configuration and empty execution ACL, removed membership, verified zero sessions, blocked the disposable user while retaining its audit identity, disabled the live preview and removed its platform registration. Synthetic products, invoices, ledger, visit and attendance records remain in staging. No merge, production deployment or Hostinger change occurred.

GitHub checks on `b630e426` passed validation, TypeScript/build, function packaging, Arabic paths, offline smoke and security. The Android startup result and Cloudflare provider status are recorded in the PR. Remaining release checks include the full application's login flow and recovery from genuinely uncertain network responses; the synthetic harness does not exercise those.

## Committed-save confirmation-loss harness — 2026-10-12 (Africa/Cairo)

The live browser harness now includes `Lose next save confirmation` and a bounded staging save trace. Its test-only adapter sends requests through the actual frontend wrapper and SDK, waits for the service's successful response, then throws an explicitly injected confirmation-loss error once. Reads are forwarded without consuming the armed fault; service failures retain their original error. The trace records only action, request ID, outcome and receipt ID, without form data or credentials. The adapter refuses every project/endpoint pair except the isolated Frankfurt staging project. It is not imported into the production app.

Five regression checks cover the staging guard, waiting for backend confirmation before throwing, reads and unchanged retry IDs, preserving real service failures, and injecting exactly one loss during overlapping saves without exposing submitted details. The harness builds and TypeScript passes. These local tests use a stubbed request dependency and do not establish live backend recovery.

Deployment `6accf8c0b044442522d2` contains the response-loss harness. On October 12 the cloud browser reached Appwrite Preview's identity authorization page, but automatic approval review rejected the `Authorize` click because identity/basic-profile access requires action-time confirmation. No credentials were entered, no disposable test session or membership was created, and function execution access remained empty. The temporary preview was disabled and its platform registration removed and verified. The live check was not run that day; it was completed after the user's authorization on October 13 as documented below.

Once authorized, use synthetic payment data with a unique reference: arm the fault, submit, verify the UI retains values and shows uncertainty without a success notice, retry unchanged and compare both request IDs in the trace, then refresh ledger and invoice to confirm exactly one payment and one balance change. This is controlled fault injection after a real commit, not proof of every browser network-disconnection behavior. Full-app login testing and genuine transport interruption remain separate release checks. Hostinger, production and merges remain untouched.

## Live committed-save confirmation-loss result — 2026-10-13 (Africa/Cairo)

After the user approved Appwrite Preview's identity authorization, the same deployed harness ran against the actual staging SDK/service in a cloud browser. A fresh disposable session received confirmed `crm_finance` membership and user-specific function execution access. No sign-in credentials were entered or exposed.

The synthetic invoice began at EGP 21.00 total, EGP 17.25 paid and EGP 3.75 due. With the fault armed, a payment of EGP 1.25 committed successfully; the adapter withheld its receipt from `CompanyCrm` and threw the injected error. The UI retained the invoice, amount and reference and showed uncertainty, with no success notice. Retrying the unchanged form forwarded exactly the same request ID (`9e5fe93f-1ad1-48d4-a746-884d0d05ce44`); the service rejected the retry. The bounded trace contains one acknowledged-but-withheld receipt and one rejection with that identical ID.

A fresh payment-list read found exactly one row for the unique test reference `Synthetic confirmation-loss payment 20261013`. Reloading the invoice confirmed EGP 18.50 paid and EGP 2.50 due: one EGP 1.25 change, with no duplicate. This passes the controlled committed-save confirmation-loss/retry/reload workflow, not transport disconnection or full-app email/password login testing.

Cleanup verified zero remaining sessions or synthetic membership, blocked the disposable user while reserving its audit identity, restored every original function setting including empty execution permissions, disabled the live preview, and removed its temporary platform registration. The synthetic payment/audit history remains in staging. No application code changed for this run; the PR remains draft and unmerged, and production and Hostinger remain untouched.

The Android WebView startup job on `015f8613` failed before launching the application: its emulator logged `Not enough space to create userdata partition` (6,930.12 MB available versus 7,372.80 MB required), then timed out waiting for boot. Packaged assets had built successfully, and the app tests never ran. The PR emulator configuration now specifies the action's supported `disk-size: 4096M` input to bound its userdata partition. This change affects the CI emulator only. A new GitHub run must validate emulator boot and app startup; this diagnosis is not a passing Android test. Cloudflare's separate provider build failure remains unresolved.


### October 13: full-app authentication review

The Android WebView startup job on `0905d04c` passed after setting the emulator userdata disk to 4096M. The emulator booted and the connected test build succeeded; all active GitHub Actions checks passed on that head.

Reviewing the real patient/company sign-in path exposed an existing fail-open UI behavior: failed credentials could trigger registration and then fabricate a local session. Registration also swallowed backend failures. The provider now authenticates only after Appwrite confirms login, propagates failures, keeps registration explicit, and uses the server session expiry. On startup it verifies the Appwrite cookie instead of trusting cached or URL-hash display-session claims. The CRM backend already independently verifies session JWTs and company membership; these changes correct the surrounding application's authentication state.

Nine regression checks execute the provider's actual auth functions against a controlled SDK boundary: invalid credentials, transport failure, absent configuration, confirmed identity/expiry, registration errors, partial registration, successful registration, verified-cookie recovery, and rejection of stale local identity. These are automated boundary tests, not a completed end-to-end browser login. CI runs the new tests before typechecking.

Remaining gates: live full-app sign-in with a test account, genuine browser transport interruption, and provider-specific build failures. Vercel integration has been requested for deployment-log access; Cloudflare build output from GitHub still contains no failure reason. No merge, production activation or Hostinger change is included.


### October 13: Vercel diagnostics and runner disk follow-up

Authenticated Vercel logs confirmed the web project's wrong output/build settings and the duplicate MCP project's incorrect repository root. A deployment-specific MCP preview using `apps/mcp-server` reached READY (`dpl_vN6NKZXmF48359bbfXEDkpy5CWic`). No permanent project configuration or production alias was changed.

The web preview built with `pnpm run build` and `apps/web/dist/public`, then hit the Hobby plan's 12-function cap. Root `vercel.json` now records the correct web build/output settings. Eight existing handlers share an explicit URL dispatcher, reducing root API entrypoints from 18 to 11. Handler logic and authorization remain unchanged; only helper import paths moved. Four regression checks cover forwarding the same request/response objects, retaining authorization responses, rejecting unknown paths/query overrides, module loading and error propagation. An existing extra closing brace in entity metadata was also removed.

Android on `149b6056` failed before app launch: the emulator still demanded 7,372.80 MB despite the 4096M input, while only 6,886.08 MB remained. CI now removes unused preinstalled .NET/Haskell/Boost files on the disposable runner before boot. This follow-up needs CI verification.

Permanent MCP root correction affects future deployments and has not been applied. Cloudflare logs, live full-app login and actual transport-interruption testing remain outstanding. The Vercel protected-preview fetch also returned an internal error while obtaining deployment access; protection was not disabled.
