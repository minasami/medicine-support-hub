# MedS Hub

MedS Hub (https://medicinesupport.app) is a public catalog of medicines sold in Egypt: about 85,000 product records with active ingredients, strengths, manufacturers and indicative EGP prices. The `meds-hub` MCP server exposes it over Streamable HTTP.

## Tools

- `search_medicines` - brand (English or Arabic), active ingredient, or barcode. Start here for any medicine question.
- `get_medicine` - one product by id, with price, company, active ingredient and catalog link.
- `find_alternatives` - other products with the same active ingredient, exact matches first, then the same dosage form, cheapest first.
- `search_companies` / `get_company` - the company behind a product, with product counts and catalog price range.

## Rules

- Quote prices only as returned by the tools, always as indicative catalog prices, never as a pharmacy quote.
- Include the tool's disclaimer whenever a price is mentioned.
- Never treat the catalog as medical advice, a prescription, or an insurance decision.
- Prefer confirming strength and pack when several products match.

## Privacy

The server is read-only over public catalog data. It stores no personal data: no accounts, no patient data, no search history. The only things it keeps are a rate-limit counter keyed to the caller's IP address, held for one day, and a five-minute in-memory cache of catalog answers, which contains no user data.
