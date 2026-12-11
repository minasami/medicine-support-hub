# Competitor / alternative pricing

Do not scrape pharmacy apps or price portals unless the owner grants a feed.

## What ships now

The catalog MCP server (`apps/mcp-catalog`, see `docs/MCP_CATALOG_SERVER.md`) exposes `find_alternatives`, which
lists products sharing the same active ingredient, exact matches first, then the same dosage form, cheapest first,
with each row's indicative catalog price.

That is brand-vs-brand list-price comparison inside our catalog, not Chefaa shelf prices.

## Allowed sources later

| Source | How |
|---|---|
| Hub catalog `current_price_egp` | live now |
| Licensed EDA / CAPA dumps | import dated CSV |
| CC0 public dumps (e.g. karem505/egyptian-drug-database) | snapshot file + `observed_at` + license |
| Partner pharmacy quote API | contract + env key |
| Manual field checks | `price-observations.json` |

## File format for snapshots

`apps/mcp-catalog/data/price-observations.json` (not yet created; the live server compares catalog prices only)

```json
[
  {
    "query": "Zurcal 20",
    "scientific_name": "pantoprazole",
    "source": "manual_field",
    "price_egp": 0,
    "observed_at": "2026-09-01",
    "license": "internal",
    "url": null,
    "note": "pack must be specified"
  }
]
```
