# Platform-wide Appwrite database-read metering

## Purpose

Appwrite remains the billing source of truth. This instrumentation explains **which Medicine Support Hub surface and feature caused the reads** so the Appwrite total can be reconciled instead of treating MCP, web, mobile, jobs and admin traffic as one number.

Telemetry is stored in Supabase, not Appwrite. Measuring Appwrite reads therefore does not consume more Appwrite database reads.

## What is recorded

Only low-cardinality operational metadata is recorded:

- hour
- surface: `web`, `mobile`, `mcp`, later `function`, `job`, `admin`
- feature
- Appwrite database and collection
- operation (`listDocuments` / `getDocument`)
- trust level: `server` for MCP/admin observations, `client` for browser/Capacitor telemetry
- request count
- estimated read units (rows returned; an empty list is conservatively counted as one)
- error count
- optional one-way hashed actor key on server-side MCP traffic

Search text, medicine queries, email addresses, patient information, prescription contents and raw IP addresses are not stored.

Browser/mobile telemetry is explicitly untrusted: the ingest endpoint replaces the client timestamp with server receipt time, accepts only `web`/`mobile` surfaces, clears actor identifiers, and caps per-batch counters. The admin report separates `server_observed_reads` from `client_reported_reads` and reports over-attribution as well as an unattributed gap.

## Current interception points

### Web and Capacitor

`apps/web/src/lib/appwrite-db-guard.ts` already installs before Appwrite database clients in `main.tsx`. The guard now records successful and failed `listDocuments` / `getDocument` calls and batches them through `apps/web/src/lib/db-read-usage.ts` to `/api/db-usage`.

The existing local-catalog guard continues to block ordinary `medicines` and `facets` cloud reads when the signed local catalog is enabled. Blocked local-only calls are not reported as Appwrite reads because no Appwrite request was made.

### MCP

`apps/mcp-server/src/catalog.mjs` attributes medicine reads to catalog search/detail features. `appwrite-user.mjs` attributes account-tool and price-alert reads. MCP database usage is posted directly to the same Supabase aggregation RPC.

MCP request quota is checked before `tools/call`. Short-term IP rate limiting remains separate.

## MCP monthly quota

Defaults (environment-overridable):

Quota metering starts in **shadow mode**. `MCP_QUOTA_ENFORCEMENT_ENABLED=false` counts monthly usage, durable burst/global counters, and conservative reserved Appwrite read units without denying normal calls for quota exhaustion. Set it to `true` only after the Supabase ledger, observed usage distribution, Geidea sandbox checkout, callback/order verification, and pack economics have been validated.

Provisional request limits:
- free: 250 tool calls/month
- pro: 5,000 tool calls/month
- internal: 1,000,000 tool calls/month

The request allowance is intentionally separate from database read units: a tool call can perform zero, one or many Appwrite reads.

The quota store uses SHA-256 subject keys. For signed-in MCP users the subject is based on Appwrite user ID; anonymous remote callers fall back to a hash of their IP. Raw identifiers are not persisted in the quota tables.

`get_mcp_usage` is OAuth-protected and quota-exempt so a signed-in user can always inspect plan, usage, remaining allowance, reset date, and whether enforcement is active.

When enforcement is enabled and the monthly allowance is exhausted, an unused prepaid request credit is consumed if one exists. Otherwise the tool call is rejected before tool execution with JSON-RPC error code `-32029`, structured `usage_limit_reached` data, reset time, `MCP_UPGRADE_URL`, and the `buy_mcp_requests` tool hint.

Shadow mode never consumes paid credits. When enforcement is enabled, loss of the durable Supabase quota ledger fails **closed** before further Appwrite access.

## Storage

Migration:

`supabase/migrations/20260928120000_database_read_usage_metering.sql`

Tables:

- `database_read_usage_hourly`
- `mcp_request_usage_monthly`
- `mcp_entitlements`
- `mcp_paid_credit_packs`
- `mcp_revoked_payment_orders`
- `mcp_billing_purchases`
- `mcp_request_guard`
- `mcp_rate_usage_minute`
- `mcp_platform_usage_daily`
- `mcp_platform_read_cycles`

RPCs:

- `ingest_database_read_usage(jsonb)`
- `consume_mcp_request_quota(...)`
- `admit_mcp_request_guard(...)`
- `reserve_mcp_appwrite_read(...)`
- `grant_mcp_paid_credit_pack(...)`
- `revoke_mcp_paid_credit_pack(...)`
- `register_mcp_billing_purchase(...)`
- `get_mcp_billing_purchase(...)`
- `update_mcp_billing_purchase(...)`
- `database_read_usage_summary(timestamptz)`

The hourly table is aggregated rather than one row per Appwrite request.

## Reporting

Platform admins can call:

`GET /api/admin-db-usage?days=30`

With `APPWRITE_USAGE_API_KEY` configured using only the `usage.read` scope, the response contains both:
- `appwrite`: the authoritative `databases.operations.reads` total plus top path/SDK/client-type sources directly from Appwrite.
- `attribution`: Medicine Support Hub's Supabase-backed feature/surface/hashed-subject ledger.
- `reconciliation`: authoritative reads, attributed reads, the remaining unattributed gap, and attribution ratio.

Without that usage key, the endpoint still returns custom attribution and explicitly marks authoritative reconciliation as unconfigured.

Treat `server` custom telemetry as stronger evidence; browser/Capacitor `client` telemetry is useful for attribution but is not trusted for billing decisions. Compare its estimated read-unit total to the Appwrite Console for the same interval.

A non-trivial gap should be classified as **unmetered/unknown**, not assigned to a known surface. The main remaining sources to instrument are standalone Appwrite Functions, maintenance/import scripts and any server module that creates its own `Databases` client rather than using a shared interception point.

## Deployment configuration

Web/API host:

- `APPWRITE_USAGE_API_KEY` — server-only Appwrite key with only `usage.read`, for authoritative reconciliation.
- `VITE_DB_USAGE_INGEST_URL` (optional; defaults to `/api/db-usage`)
- `VITE_DB_USAGE_SURFACE` (optional override)
- `VITE_SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `DB_USAGE_ALLOWED_ORIGINS` (optional comma-separated additional origins)

MCP host:

- `VITE_SUPABASE_URL` or `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `MCP_FREE_MONTHLY_REQUEST_LIMIT`
- `MCP_PRO_MONTHLY_REQUEST_LIMIT`
- `MCP_INTERNAL_MONTHLY_REQUEST_LIMIT`
- `MCP_UPGRADE_URL`

## Verification

Run:

`pnpm test:db-usage`

Then, after deploying the migration and services:

1. perform one known web/Appwrite non-catalog read;
2. call one MCP catalog tool;
3. query `/api/admin-db-usage?days=1`;
4. verify both surfaces are present;
5. compare the daily telemetry total with the Appwrite Console;
6. investigate any unexplained difference before using the data for billing or quota tuning.


## Appwrite-native reconciliation

Appwrite's own project usage stream is the authoritative cross-platform counter. The billing metric used for legacy/compatible Databases and TablesDB reads is:

`databases.operations.reads`

Useful dimensions include `path`, `service`, `resourceId`, `sdk`, and `clientType`.

Raw REST callers in this repository now identify themselves with `x-sdk-name`:
- `msh-mcp` — Medicine Support Hub MCP Appwrite reads
- `msh-catalog-export` — full public catalog export

This lets the Appwrite usage stream distinguish those sources without relying on browser telemetry.

### Read-budget findings that motivated the first optimization

The production usage stream showed that the formerly dominant web-SDK medicine reads dropped from hundreds of thousands per day to double digits after the signed local-first catalog rollout. The remaining recurring Node medicine scan was explained by two scheduled jobs:

- `rankDrugs`: up to 5,000 medicine rows per run
- `detectCatalogQuality`: up to 2,000 medicine rows per run

Those schedules are now weekly (Sunday 02:00 and 03:30 UTC) rather than daily, before the Monday signed-catalog refresh. This lowers the predictable medicine scan budget from roughly 49,000 rows/week to roughly 7,000 rows/week, before their smaller supporting reads.

Full catalog export is still expensive by design: one complete ~86k-row export costs roughly one catalog-sized block of database reads. It is therefore tagged separately and should be run only for deliberate catalog publication/audit work.


## MCP paid overage: Geidea + Google Pay

Google Pay is a **wallet/payment method**, not the quota or billing ledger. The first MSH billing adapter uses Geidea Checkout in Egypt while the entitlement/credit ledger remains provider-neutral.

The first rollout uses prepaid MCP request packs rather than recurring subscriptions:

- `buy_mcp_requests` is OAuth-protected and quota-exempt.
- Pack credits, amount, and currency are server-controlled.
- The MCP creates a random purchase UUID and stores the hashed MCP subject + pack policy in Supabase before opening the provider session.
- The Geidea `merchantReferenceId` contains only that opaque purchase UUID; raw Appwrite user IDs are not placed in the provider reference.
- The checkout redirect never grants credits.
- The callback must carry the configured server callback secret, and MSH then re-fetches the order directly from Geidea using merchant credentials before fulfillment.
- The authoritative Geidea order must match the stored purchase amount/currency and have successful/paid status plus a successful Pay transaction.
- Paid packs are idempotent per provider order/transaction in the durable credit ledger.
- A refunded/voided order revokes the remaining request pack and creates a durable revocation tombstone so replay cannot restore it.
- The ledger never spends paid credits in shadow mode.
- Once the monthly allowance is exhausted under enforcement, one unused paid credit is consumed per admitted normal tool call. Durable request/read circuit breakers still apply to paid callers.

Google Pay is surfaced by Geidea Checkout when it is enabled on the Geidea merchant account. MSH does not hard-code a wallet-specific purchase path, so cards and other enabled Geidea methods can coexist with Google Pay.

Required MCP server configuration:

- `GEIDEA_API_BASE_URL=https://api.merchant.geidea.net`
- `GEIDEA_HPP_BASE_URL=https://www.merchant.geidea.net`
- `GEIDEA_MERCHANT_PUBLIC_KEY`
- `GEIDEA_API_PASSWORD`
- `GEIDEA_CALLBACK_SECRET`
- `MCP_REQUEST_PACK_CREDITS`
- `MCP_REQUEST_PACK_AMOUNT_MINOR`
- `MCP_REQUEST_PACK_CURRENCY=EGP`
- `MCP_GEIDEA_CALLBACK_URL`
- `MCP_GEIDEA_RETURN_URL`

The current callback implementation deliberately does not trust callback payment fields as the source of truth. It authenticates the callback using the configured callback header secret and then retrieves the order from Geidea server-to-server before granting credits. Once Geidea sandbox payloads are available, add Geidea's documented callback-signature validation as an additional control rather than weakening this order re-verification.

Geidea also supports subscription/recurring-payment flows, so a future recurring MCP Pro plan can use a second adapter path without changing the quota/read-budget ledger. The initial prepaid-pack rollout is intentionally simpler to reconcile and reverse.

The existing root Stripe platform billing remains separate for unrelated platform payment flows. Stripe subscription events do not activate MCP request credits.

## Durable MCP safety budgets

The MCP now has two layers of request protection plus a pre-read database guard:

1. The existing process-local/IP burst limiter remains as a cheap first line of defense.
2. `admit_mcp_request_guard` records per-subject minute usage and platform-wide daily request usage in Supabase so limits survive horizontal scaling/restarts.
3. Before every MCP Appwrite GET, `reserve_mcp_appwrite_read` conservatively reserves the query's maximum possible row count against a platform MCP read pool for the Appwrite billing cycle.

Default environment policy:
- `MCP_ACCOUNT_REQUESTS_PER_MINUTE=30`
- `MCP_GLOBAL_DAILY_REQUEST_LIMIT=5000`
- `MCP_GLOBAL_APPWRITE_READ_LIMIT=100000`
- `MCP_APPWRITE_CYCLE_DAY=28`
- `MCP_MAX_DB_READ_CALLS_PER_TOOL=64`
- `MCP_MAX_RESERVED_READ_UNITS_PER_TOOL=1000`

The last two are hard per-tool safety ceilings and apply even while quota enforcement is in shadow mode. They prevent a single admitted tool invocation from unexpectedly fanning out into an unbounded number of Appwrite reads.

The durable platform/request/read budgets follow `MCP_QUOTA_ENFORCEMENT_ENABLED`:
- `false`: record counters and `would_block` behavior while allowing normal calls.
- `true`: deny before tool execution/read when a durable limit is exceeded.
- when enforcement is `true`, loss of the Supabase quota ledger fails **closed** rather than silently allowing unmetered Appwrite access.

Read reservation is intentionally conservative: a list query reserves its requested `limit` (or Appwrite's default bound), while actual returned rows continue to be recorded in the attribution ledger. Reserved units are not released when fewer rows are returned; the global MCP read pool therefore acts as a safety budget, not an exact billing counter. Appwrite's `databases.operations.reads` remains the exact authoritative source.

Fallback safety:
- MCP usage-control errors are never swallowed by medicine-search/detail/watchlist fallback paths.
- Appwrite 401/403/429 and 5xx responses stop fallback chains instead of generating more database attempts.
- JSON-RPC tool notifications do not execute billable tools.
- batches are limited to 10 non-nested requests.
- HTTP request bodies are capped at 64 KiB.
- tool arguments are capped at 32 KiB and `estimate_cost` accepts at most 20 lines.
- `X-Forwarded-For` is trusted only when `MCP_TRUST_PROXY=true`; otherwise the server socket address is used.
