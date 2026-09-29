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

Quota metering starts in **shadow mode**. `MCP_QUOTA_ENFORCEMENT_ENABLED=false` counts usage and records when a caller would have been blocked, but does not deny tool calls. Set it to `true` only after the Stripe price, webhook fulfillment, and real usage distribution have been verified.

Provisional request limits:
- free: 250 tool calls/month
- pro: 5,000 tool calls/month
- internal: 1,000,000 tool calls/month

The request allowance is intentionally separate from database read units: a tool call can perform zero, one or many Appwrite reads.

The quota store uses SHA-256 subject keys. For signed-in MCP users the subject is based on Appwrite user ID; anonymous remote callers fall back to a hash of their IP. Raw identifiers are not persisted in the quota tables.

`get_mcp_usage` is OAuth-protected and quota-exempt so a signed-in user can always inspect plan, usage, remaining allowance, reset date, and whether enforcement is active.

When enforcement is enabled and the monthly allowance is exhausted, the tool call is rejected before tool execution with JSON-RPC error code `-32029`, structured `usage_limit_reached` data, reset time and `MCP_UPGRADE_URL`.

If the external metering store is unavailable, quota checks fail open so telemetry cannot become a platform outage.

## Storage

Migration:

`supabase/migrations/20260928120000_database_read_usage_metering.sql`

Tables:

- `database_read_usage_hourly`
- `mcp_request_usage_monthly`
- `mcp_entitlements`

RPCs:

- `ingest_database_read_usage(jsonb)`
- `consume_mcp_request_quota(...)`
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


## MCP Pro Stripe paywall

Quota enforcement is connected to Stripe without linking Appwrite and Supabase users by email.

- `upgrade_mcp_plan` is OAuth-protected and quota-exempt. It creates a Stripe subscription Checkout session.
- Checkout/subscription metadata contains only the SHA-256 MCP subject key plus `subscription_code=mcp_pro`.
- The signed Stripe webhook in `api/billing.js` projects subscription lifecycle events into `mcp_entitlements`.
- Active/trialing subscriptions on the configured `MCP_PRO_STRIPE_PRICE_ID` activate the Pro MCP limit.
- Canceled/inactive subscriptions remove active Pro entitlement. A wrong Stripe price cannot retain Pro.
- `manage_mcp_subscription` is also quota-exempt and creates a Stripe Billing Portal session for an existing MCP customer.
- Already-active Pro users are not offered a duplicate Checkout session.

Required server configuration:
- MCP host: `STRIPE_SECRET_KEY`, `MCP_PRO_STRIPE_PRICE_ID`, and optional success/cancel/portal URLs.
- Billing webhook host: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MCP_PRO_STRIPE_PRICE_ID`, Supabase service-role configuration.
- The Supabase migration must be applied before webhook fulfillment.

No raw Appwrite user ID or email is written to the MCP entitlement or Stripe metadata by this flow.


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
