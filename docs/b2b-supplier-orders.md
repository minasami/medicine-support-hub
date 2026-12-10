# Supplier ordering and the 2% commission (AWS)

The pilot the supplier one-pager promises: a licensed pharmacy or warehouse orders from a supplier's price list
inside medicinesupport.app, the supplier moves the order through fulfilment, and MedS Hub records 2% of the order
value on the order itself. No spreadsheet.

Status: built and tested; the web screens are behind `VITE_B2B_SUPPLIER_ORDERS_ENABLED` (default off), and the API
routes answer only after `migrations/010-supplier-orders.sql` has run on RDS.

## What each side does

| Who | What they can do | Where |
| --- | --- | --- |
| Pharmacy / warehouse | Register the business (pending review), browse a supplier's price list, place an order with quantities, cancel before the supplier starts | `/b2b/orders`, `/b2b/order/<supplier>` |
| Supplier representative | See the orders addressed to their company, move each one placed → confirmed → preparing → ready → delivered (or cancel), keep the price list | `/b2b/orders` |
| Platform staff | Verify or reject buyers, open a supplier for orders, read the commission per supplier | `/b2b/orders` (admin block) |

A supplier becomes orderable in one of two ways:

1. The company's representative claims the company through `/industry`; approving the claim creates the supplier
   profile and marks that user as its verified representative. Staff then open the profile for orders and can set
   a rate other than 2%.
2. Staff create the supplier directly with `POST /v2/b2b/suppliers`.

## Why the commission cannot be wrong

- Line prices and the subtotal come from `app.supplier_products` at the moment of the order, never from the browser.
- `commission_rate` is copied from `app.supplier_profiles` (the rate agreed with that supplier), not from the request.
- `commission_egp` is a **generated column**: `round(subtotal_egp * commission_rate, 2)`. No INSERT or UPDATE grant
  includes it, so neither the API role nor a crafted request can write a commission an order did not earn.
- `app.supplier_order_events` records every status change with the commission snapshot, so the history survives any
  later rate change.

The API also refuses request bodies that carry `subtotal_egp`, `commission_egp`, `commission_rate` or
`buyer_user_id`: `body([...])` rejects unknown fields, and the tests assert it.

## Routes (`infra/aws-phase2-api`)

| Route | Who |
| --- | --- |
| `GET /v2/b2b/me` | caller: own buyer account, own supplier roles, admin flag |
| `POST /v2/b2b/buyers` | caller: register/update own business, always lands back at `pending` |
| `PATCH /v2/b2b/buyers/{buyerId}` | platform staff: verify / reject |
| `GET /v2/b2b/suppliers` | signed-in: orderable suppliers |
| `POST /v2/b2b/suppliers` | platform staff: create or open a supplier, set the rate |
| `GET /v2/b2b/suppliers/{slug}/products` | signed-in: the public price list; `scope=manage` for the representative's full list |
| `POST`/`PATCH /v2/b2b/supplier/products` | the supplier's verified representative |
| `POST /v2/b2b/orders` | verified buyer |
| `GET /v2/b2b/orders` | `scope=buyer` (default) or `scope=supplier&company=<slug>` |
| `GET`/`PATCH /v2/b2b/orders/{orderId}` | the order's two parties, plus staff; status transitions are checked server-side |
| `GET /v2/b2b/admin/overview` | platform staff: pending buyers, commission per supplier, totals |

## Deploy order

1. Apply `migrations/010-supplier-orders.sql` (needs `002-user-access.sql` for `app.user_access`; independent of 009).
2. `cd infra/aws-phase2-api && npm ci && npm run build`, update the `meds-hub-phase2-api` stack with the new
   `template.yaml` (adds the routes), then push both zips:
   `aws lambda update-function-code --function-name meds-hub-phase2-api --zip-file fileb://dist/api.zip` and the same
   for `meds-hub-phase2-authorizer` (a stack update always resets the authorizer to its placeholder).
3. Set the repository variable `VITE_B2B_SUPPLIER_ORDERS_ENABLED=true` and re-run the Amplify deploy.

Rollback: unset the variable (the screens disappear, the API routes stay harmless) or set
`is_orderable=false` on the supplier, which stops new orders without touching existing ones.

## Tests

- `cd infra/aws-phase2-api && npm test` - the real migrations in PGlite with forced RLS: buyer verification,
  supplier onboarding from an approved claim, priced order, 2% recorded, client-supplied money rejected, party
  isolation, fulfilment transitions, cancellation rules, commission totals.
- `node --experimental-strip-types --test apps/web/src/lib/b2b/supplier-orders.test.ts` - the display rules
  (commission rounding, piaster cart maths, which buttons each role sees).
