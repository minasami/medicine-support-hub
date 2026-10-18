# Medicine Support Hub — MCP 0.4.2 (catalog + OAuth account tools)

Protocol revisions: **2025-11-25** (latest), 2025-06-18, 2025-03-26, 2024-11-05. `initialize` echoes a supported
client version, otherwise answers 2025-11-25. Unsupported `MCP-Protocol-Version` headers get HTTP 400; a missing
header is treated as 2025-03-26. Optional `MCP_ALLOWED_ORIGINS` (comma-separated) enables Origin checking (HTTP 403
for an invalid Origin); unset keeps the public `*` behaviour. Protocol tests: `node --test scripts/test-protocol.mjs`.

Remote Model Context Protocol server so Grok, ChatGPT, Gemini, Claude, Codex, and Cursor can search the Egyptian catalog and produce indicative medicine cost estimates.

## Live endpoints

| Transport | URL | Clients |
|---|---|---|
| Streamable HTTP (preferred) | `https://mcp.medicinesupport.app/mcp` | Grok, ChatGPT, Codex, xAI API, Gemini, Claude |
| Streamable HTTP (Vercel) | `https://msh-mcp.vercel.app/mcp` | same |
| Streamable HTTP (legacy) | `https://medicine-support-hub-mcp.vercel.app/mcp` | catalog-only older deploy |
| SSE (legacy) | `https://mcp.medicinesupport.app/sse` | older Claude / Cursor SSE connectors |
| stdio (local) | `node apps/mcp-server/src/stdio.mjs` | Claude Desktop, Cursor |

Health: `https://mcp.medicinesupport.app/health`  
OpenAI domain challenge: `https://mcp.medicinesupport.app/.well-known/openai-apps-challenge` (env `OPENAI_APPS_CHALLENGE`)

## Tools

**Catalog search (0.4.1):** `search_medicines` ANDs every significant word (brand + strength/form, e.g.
`controloc 40mg`, `Panadol Extra`), ranks exact/prefix brand matches first, normalises Arabic (alef/hamza,
ة/ه, ى/ي, tatweel, diacritics, bidi marks) and, only when nothing matched, tries at most 2 extra bounded
queries for typos (`Augmentn`, `controlok`); the result reports `match_strategy` and `corrected_brand`.
An empty query is an invalid-params tool error (`isError`, code -32602). `get_medicine` is an exact id
lookup: an unknown id returns `found: false` (never a different record). Offline tests (mocked Appwrite,
read-cost asserted): `pnpm --dir apps/mcp-server test`.

**Like-for-like INN compare + dedupe (0.4.2):** `compare_inn_prices` only compares rows with the same
active-ingredient set (`PARACETAMOL(ACETAMINOPHEN)` = `Paracetamol`, but not `paracetamol + caffeine`), the same
dosage form, route (oral / I.V. / I.M. / S.C. ...) and, when it can be parsed from the name, the same strength as the
selected product. min / max / spread use only those rows; other forms and strengths are summarised in `other_groups`.
Each row shows `dosage_form`, `route`, normalized `strength`, `pack_count` and `unit_price_egp` (per tablet / capsule /
sachet when the pack count is in the name). The catalog `dosage_form` attribute is empty today, so the form is inferred
from `name_en` then `route` (`src/product-form.mjs`). Optional `form` input (`tablet`, `injection`, `iv`, `im`, `syrup`,
...). Peers come from one bounded query: `equal(scientific_name)` + `contains(name_en, strength spellings)`, ≤ 50 rows.
`search_medicines` and `compare_inn_prices` collapse duplicate catalog rows (normalized name + strength + form +
manufacturer) to the visible, priced, available, most complete, most recently updated row; the others are listed in
`duplicates` with their prices, and `duplicates_collapsed` counts them. The database is never modified;
`scripts/report-duplicates.mjs` writes a read-only duplicate report.

## Authenticated account tools (0.3.0)

Public catalog tools stay open. Account tools use **OAuth 2.1 + PKCE** with Appwrite/Google login on [medicinesupport.app/mcp-oauth/](https://medicinesupport.app/mcp-oauth/).

Protected: `whoami`, `submit_support_request`, `list_my_requests`, `submit_prescription_request`, `submit_drug_contribution`, `list_my_watchlist`, `add_watchlist_item`, `check_my_price_alerts`.

Discovery:

- `https://mcp.medicinesupport.app/.well-known/oauth-protected-resource`
- `https://mcp.medicinesupport.app/.well-known/oauth-authorization-server`

Full connect/login guide: [docs/OAUTH.md](./docs/OAUTH.md)

### Smoke (post-deploy)

```bash
# Expect AS + PRM metadata (not health JSON) and health version 0.4.2
pnpm --dir apps/mcp-server smoke:oauth
# or
MCP_BASE=https://mcp.medicinesupport.app EXPECT_VERSION=0.4.2 \
  node apps/mcp-server/scripts/smoke-oauth-wellknown.mjs
pnpm --dir apps/mcp-server test:oauth-ticket

curl -sS https://mcp.medicinesupport.app/.well-known/oauth-authorization-server | jq '{issuer,authorization_endpoint,token_endpoint}'
curl -sS https://mcp.medicinesupport.app/.well-known/oauth-protected-resource | jq '{resource,authorization_servers}'
curl -sS https://mcp.medicinesupport.app/health | jq '{version,oauth}'
```



- `search_medicines`, `get_medicine`, `estimate_cost`, `list_popular_medicines`, `get_disclaimer` (public)
- Insurance hints, INN compare, global catalog price alerts (public, read-only)
- OAuth account tools listed above (writes bound to Appwrite user id)

No TPA member eligibility with national IDs. Prescription **binary** upload remains on `/rx/upload` (MCP accepts text + optional storage file id/url).

## Install snippets

### Grok / xAI

```bash
# Plugin marketplace (this repo)
grok plugin marketplace add minasami/medicine-support-hub
grok plugin install medicine-support-hub --trust

# Direct MCP
grok mcp add --transport http msh https://mcp.medicinesupport.app/mcp
```

Grok website: Custom MCP → Streamable HTTP → `https://mcp.medicinesupport.app/mcp`  
xAI API: `tools: [{ type: "mcp", server_url: "https://mcp.medicinesupport.app/mcp" }]`

### Claude Code

```bash
claude plugin marketplace add minasami/medicine-support-hub
claude plugin install medicine-support-hub@medicine-support-hub
```

### Codex / ChatGPT

```bash
codex plugin marketplace add minasami/medicine-support-hub
```

ChatGPT Developer Mode: Plugins → + → MCP URL `https://mcp.medicinesupport.app/mcp`  
ChatGPT desktop: Plugins Directory → marketplace **Medicine Support Hub** (repo `.agents/plugins/marketplace.json`).

Public universal directory: submit via OpenAI plugin portal (see publish doc).

### Gemini CLI

```bash
gemini extensions link /path/to/medicine-support-hub/apps/mcp-server/marketplaces/gemini
# or
gemini mcp add --transport http msh https://mcp.medicinesupport.app/mcp
```

## Marketplace packaging

Cross-ecosystem manifests:

- `apps/mcp-server/marketplaces/` — Grok, OpenAI/Codex, Claude, Gemini packages
- `.grok-plugin/marketplace.json` · `.agents/plugins/marketplace.json` · `.claude-plugin/marketplace.json`
- Publish runbook: [docs/MCP_MARKETPLACE_PUBLISH.md](../../docs/MCP_MARKETPLACE_PUBLISH.md)
- Client configs: [clients/mcp.json](./clients/mcp.json)

## Run locally

HTTP:

```bash
cd apps/mcp-server
cp .env.example .env
npm start
```

stdio:

```bash
cd apps/mcp-server
npm run start:stdio
```

```bash
bash test-mcp.sh http://localhost:8787
```

See [docs/MCP_PHASE1.md](../../docs/MCP_PHASE1.md).
