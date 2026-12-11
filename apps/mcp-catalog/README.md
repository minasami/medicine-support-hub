# MedS Hub Catalog MCP

Read-only Model Context Protocol server over the public MedS Hub catalog of Egyptian medicines.
Built for personal assistants (ChatGPT, Claude, Gemini, Grok, Cursor, any MCP client).

- Transport: Streamable HTTP at `/mcp` (also answers at `/`)
- Health: `GET /health` (served by `/api/mcp` via rewrite)
- Data source: the same public AWS catalog API the MedS Hub website reads
  (`https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1`, collections `medicines` and `company_profiles`)
- No authentication, no accounts, no patient data, no writes.

## Tools

| Tool | What it answers |
| --- | --- |
| `search_medicines` | Brand (English or Arabic), active ingredient, or barcode; returns strength, form, company, indicative EGP price and a catalog link |
| `get_medicine` | One product by id: price, company, active ingredient, category, plus the matching company directory entries |
| `find_alternatives` | Other products with the same active ingredient, cheapest first, with same-form marking |
| `search_companies` | The company directory: product counts, catalog price range, verification, company page link |
| `get_company` | One company profile by slug |

## Deploy

```bash
vercel deploy --prod
```

Environment (all optional):
- `MEDS_HUB_CATALOG_API` - catalog API base (defaults to the live AWS endpoint)
- `MEDS_HUB_SITE_URL` - site base used in product links (defaults to https://medicinesupport.app)
- `MEDS_HUB_CATALOG_TIMEOUT_MS` - upstream timeout, default 9000

## Test with any MCP client

```bash
curl -sS -X POST https://<deployment>/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_medicines","arguments":{"query":"panadol","limit":3}}}'
```
