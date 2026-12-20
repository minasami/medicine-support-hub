# MedS Hub Catalog MCP

Read-only Model Context Protocol server over the public MedS Hub catalog of Egyptian medicines.
Built for personal assistants (ChatGPT, Claude, Gemini, Grok, Cursor, any MCP client).

- Transport: Streamable HTTP, served at the URL root (`POST` to the base URL)
- Data source: the same public AWS catalog API the MedS Hub website reads
  (`https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1`, collections `medicines` and `company_profiles`)
- No authentication, no accounts, no patient data, no writes.
- Rate limited: 20 requests/minute and 300/day per client IP, 5,000 tool calls/day for the whole endpoint,
  5-minute response cache. See `lib/limits.mjs` and its README in the hardening patch.

## Deployment (AWS Lambda, us-east-1)

The live function is `meds-hub-mcp-catalog` (nodejs22.x, arm64, 256 MB, 30 s timeout) behind a public
Function URL, in the same account and region as the catalog API. No API Gateway, no CloudFront, no
provisioned concurrency, no VPC: free tier only.

- Execution role `meds-hub-mcp-catalog-role` carries only `AWSLambdaBasicExecutionRole` (CloudWatch Logs).
- `index.mjs` is the Lambda entry point; it adapts the Function URL event to the request/response shape the
  MCP handler in `api/mcp.mjs` uses, so the handler is the same code tested locally.

Environment (all optional):
- `MEDS_HUB_CATALOG_API` - catalog API base (defaults to the live AWS endpoint)
- `MEDS_HUB_SITE_URL` - site base used in product links (defaults to https://medicinesupport.app)
- `MEDS_HUB_CATALOG_TIMEOUT_MS` - upstream timeout, default 9000
- `MSH_MCP_IP_PER_MIN`, `MSH_MCP_IP_PER_DAY`, `MSH_MCP_GLOBAL_PER_DAY`, `MSH_MCP_CACHE_TTL_MS`, `MSH_MCP_CACHE_MAX`
- `MSH_MCP_DISABLED=1` - kill switch, every call fails closed

## Test with any MCP client

```bash
curl -sS -X POST https://o3emoudzrtuz4jo5toio2mfmzq0iodao.lambda-url.us-east-1.on.aws/ \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_medicines","arguments":{"query":"panadol","limit":3}}}'
```

`GET` on the same URL returns health plus the instance's live limit counters.

## Interaction check (added 20 December 2026)

- `GET https://mcp.medshub.tech/interactions?medicines=linezolid,sertraline` (also `POST`, and a bare
  `GET /interactions` that lists the verified set). CORS `*`, no auth.
- MCP tool `check_interactions` exposes the same check to assistants.
- Data: the site's published file, `MSH_INTERACTIONS_DATA_URL`
  (default `https://medshub.tech/data/interactions/interactions.v1.json`), cached five minutes. It is
  read-only, holds no patient data, and touches no database except to turn a brand name or id into an
  active ingredient through the catalog API.
- It never answers that a combination is safe. An unreviewed pair is `not_covered`; if the data cannot
  be loaded the route answers 503 rather than an empty result.
- Counters: per-client via `lib/limits.mjs` (shared with the MCP surface) plus its own durable
  `ix#day#…` / `ix#month#…` items in the budget table, capped by `MSH_IX_DAY_CAP` (20,000) and
  `MSH_IX_MONTH_CAP` (600,000).
- Tests: `node --test apps/mcp-catalog/test/interactions.test.mjs`.

## Public hostname (added 20 December 2026)

- **https://mcp.medshub.tech** is the address to give to assistants and to connector directories.
  It is an API Gateway HTTP API (`meds-hub-mcp`, id `9rzt0v1767`, `$default` route and stage) with a
  regional custom domain, a TLS 1.2 security policy and an ACM certificate in `us-east-1`; the DNS record
  is a DNS-only CNAME in Cloudflare pointing at `d-orlj9cir60.execute-api.us-east-1.amazonaws.com`.
  The Lambda Function URL stays live and is what the API Gateway integration invokes.
- `GET /privacy` on the same hostname serves the connector privacy notice from `lib/privacy.mjs`.
  The same notice is on the site at `/mcp-privacy` (`apps/web/src/pages/mcp-privacy.tsx`); change both together.
- `index.mjs` is the Lambda entry point and adapts both the Function URL event and the API Gateway
  HTTP API (payload format 2.0) event, so the handler is unchanged between the two.

## Cost ceiling (added 20 December 2026)

The endpoint is free to use and capped so it can never become a bill.

- **Durable counters** in DynamoDB table `meds-hub-mcp-budget`: one item per UTC day (`day#YYYY-MM-DD`)
  and one per UTC month (`month#YYYY-MM`), incremented with `UpdateItem ADD` before any work is done.
  Caps: `MSH_MCP_DAY_CAP` (default 20,000 requests a day) and `MSH_MCP_MONTH_CAP` (default 600,000 a
  month). Past a cap the endpoint answers HTTP 503 with a JSON-RPC error saying the endpoint is at
  capacity and to try later, plus `Retry-After`.
- Because the counters live in DynamoDB, a cold start, a scale-out or a redeploy does not reset them.
  The table is provisioned at 5 RCU / 5 WCU, which is inside DynamoDB's always-free allowance, and
  expired counter items are removed by TTL at no charge.
- If the counter cannot be written, the endpoint **fails closed** (temporarily unavailable) rather than
  serving uncapped traffic.
- Belt and braces, all free to configure: Lambda reserved concurrency 5, API Gateway `$default` stage
  throttling at 5 requests/second with a burst of 20, and the per-IP limiter in `limits.mjs`
  (20/minute, 300/day per client) which remains as a per-caller speed bump.
- `GET /` reports the caps but does not increment them, so health checks are free.
