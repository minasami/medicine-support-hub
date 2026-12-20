# MedS Hub catalog MCP server

The public, read-only MCP server over the MedS Hub catalog of Egyptian medicines.

- **Endpoint:** `https://o3emoudzrtuz4jo5toio2mfmzq0iodao.lambda-url.us-east-1.on.aws/` (Streamable HTTP, no auth)
- **Health:** `GET` the same URL - returns the service block plus that instance's live rate-limit counters
- **Code:** `apps/mcp-catalog/`
- **AWS:** Lambda `meds-hub-mcp-catalog`, us-east-1, nodejs22.x, arm64, 256 MB, 30 s timeout, public Function URL,
  execution role `meds-hub-mcp-catalog-role` (only `AWSLambdaBasicExecutionRole`, i.e. CloudWatch Logs). No API
  Gateway, no CloudFront, no provisioned concurrency, no VPC, so it stays inside the Lambda free tier.
- **Data:** the same public catalog API the website reads,
  `https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1`, collections `medicines` and `company_profiles`.

## Tools

| Tool | Answers |
| --- | --- |
| `search_medicines` | brand in English or Arabic, active ingredient, or barcode |
| `get_medicine` | one product: price, company, active ingredient, category, catalog link, company directory matches |
| `find_alternatives` | other products with the same active ingredient, exact matches first, then same dosage form, then cheapest |
| `search_companies` | the company directory with product counts and catalog price range |
| `get_company` | one company profile by slug |
| `check_interactions` | two or more medicines: a known interaction with its label and date, or "not covered" |

Read-only throughout: no accounts, no patient data, no writes, no auth token.

## Interaction check (added 20 December 2026)

The same function also serves a plain REST route for people and for other systems:

- `GET /interactions?medicines=warfarin,linezolid` and `POST /interactions` ({"medicines":[…]})
- `GET /interactions` with no parameters lists the verified pairs
- Contract, examples and error codes: `docs/INTERACTIONS_API.md`

It answers from one static file (`/data/interactions/interactions.v1.json` on the site), not from the
database, and it fails closed: if that file cannot be loaded the answer is 503, never "nothing found".
It never says a pair is safe; unreviewed pairs come back as `not_covered`. Its own durable counters
(`ix#day#…`, `ix#month#…`) sit beside the MCP ones in `meds-hub-mcp-budget`, so the two surfaces cannot
spend each other's budget.

## Limits

20 requests/minute and 300/day per client IP, 5,000 tool calls/day for the whole endpoint, 5-minute cache of
identical calls, and a kill switch (`MSH_MCP_DISABLED=1`). The counters live in one Lambda instance's memory, so
the endpoint ceiling is a strong brake rather than a hard cap across many instances; see
`apps/mcp-catalog/lib/limits.mjs` for the details and the shared-counter option if traffic ever justifies it.

## Packaging for the assistants

| Ecosystem | Files |
| --- | --- |
| ChatGPT / Codex | `plugins/meds-hub-catalog/` (`plugin.json`, `mcp.json`, `.codex-plugin/plugin.json`), indexed by `.agents/plugins/marketplace.json` |
| Claude (Code + directory) | same plugin folder, indexed by `.claude-plugin/marketplace.json` |
| Grok | same plugin folder (`.mcp.json`), indexed by `.grok-plugin/marketplace.json` |
| Gemini CLI | `gemini-extension.json` + `GEMINI.md` at the repo root; the gallery crawls public repos with the `gemini-cli-extension` topic |

Submitting to a directory is a separate, manual step per platform - the requirements differ and several need
Mina's own account. The old runbook that covered them described the Appwrite-era server and was removed with it;
git history has it.
