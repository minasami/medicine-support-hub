# B2B order-request pilot (Appwrite) — DEFAULT OFF

A licensed **pharmacy** or **distributor / warehouse** sends a supply request ("Request order / اطلب")
from a pharma company page. The request is saved in Appwrite and **forwarded** by email to the
company (verified profiles only) and to the MedS Hub admin inbox.

**MedS Hub is not a seller.** There is no price, cart, checkout, payment or markup. The company
handles supply, pricing and invoicing directly with the buyer under applicable regulations,
including checking the buyer's licence. The admin "agreed value" is entered only after the company
confirms it, and the 2% "commission due" is an internal ledger figure that depends on a signed
contract with each company.

## Backend decision

- Production backend is **Appwrite** (`docs/APPWRITE_ONLY.md`). The live web bundle contains the
  Appwrite endpoint and project id and no `*.supabase.co` URL.
- The Supabase marketplace migrations in `supabase/migrations/2026071122*_marketplace_*.sql`
  (`marketplace_seller_applications`, offers, quote requests) are **historical and not used by the
  live site**: every `/rest/v1/marketplace_*` path is behind `LEGACY_SUPABASE_SURFACES.publicDirectories`
  / `adminLegacy` = `false` (`apps/web/src/lib/legacy-supabase-surfaces.ts`), so `/marketplace` and
  `/admin/marketplace` render the "unavailable" page. No `marketplace_seller_*` collection exists in
  Appwrite (`medicine_support_hub` has 70 collections; checked read-only on 2026-12-02).
- The legacy seller-application flow is therefore **not reused** (it is a Supabase seller/offer
  model with prices, which conflicts with "MedS Hub is not a seller"). The pilot reuses the
  **pattern** of the Appwrite `connector-service` / `pharmalink-service` functions instead:
  function-only collections, JWT-verified caller, per-document read ACLs, per-item admin review.

## Pieces

| Piece | Path |
|---|---|
| Function (not deployed) | `functions/b2b-service` (`autoDeploy:false` in `appwrite.json`) |
| Schema as code (not run) | `scripts/provision-b2b-collections.mjs` |
| Company-page card | `apps/web/src/components/b2b-order-request-card.tsx` (in `entity-detail.tsx`, `eva-pharma-company.tsx`) |
| Buyer registration + my requests | `/b2b/register` → `apps/web/src/pages/b2b-register.tsx` |
| Admin table + verification queue | `/admin/b2b` → `apps/web/src/pages/admin-b2b.tsx` |
| Pure rules / CSV | `apps/web/src/lib/b2b/rules.ts` |
| Flag | `VITE_B2B_PILOT_ENABLED` (`apps/web/src/lib/b2b/flags.ts`) |
| Tests | `pnpm run test:b2b` |

No existing route is changed. The two new routes and the card exist only when the flag is `true`.

## Company contact block and unverified-company copy

Behind the same flag. `apps/web/src/lib/b2b/company-profile-view.ts` (pure, tested with `pnpm run test:b2b-company-profile`).

- **Contact block** (`company-contact-card.tsx`, on `/companies/:slug` and `/companies/eva-pharma`): address, email, phone, WhatsApp
  and website from the Appwrite `industry_company_profiles` row, **only** when `verification_status === "verified"` AND
  `is_public === true`. Each field is validated (email shape, 7-15 digit phone, http(s) website without credentials);
  an absent or invalid field is omitted, never replaced by a placeholder. No row, or nothing publishable → an empty-state message.
  The built-in fallback profiles and browser-stored profile edits are never used for contact data.
- **Order card copy** follows what `b2b-service` really does: it emails the company only when the profile is verified
  (`companyContact()` in `functions/b2b-service/src/access.js`). `verified` → existing copy. `unverified` (read worked, no
  verified public profile for that exact slug) → "goes to the MedS Hub team only, not sent to the company automatically",
  button "Send request to MedS Hub team". `unknown` (read failed) → neutral wording that makes no claim about the company.
  The server response (`company_notified`) still decides the post-submit message. Submit stays enabled: the request is
  saved and the admin is told, exactly as before.
- Lookup is by the exact page slug (same slug the card sends and the server looks up), one `limit(1)` read. A directory
  slug with a hash suffix that differs from the profile's `company_slug` therefore shows the unverified copy, consistent
  with the server; alias matching is a separate change.

## Actions (`b2b-service`)

| Action | Who | Notes |
|---|---|---|
| `my_b2b_status` | signed-in | own registration + last 25 own requests (no commission/admin fields) |
| `register_buyer` | signed-in | creates/updates own registration → always `pending` |
| `submit_order_request` | signed-in | validates, honeypot, ≤5/day, no duplicate in 10 min; rejected buyers blocked; the first request files a pending registration, afterwards every request carries the identity stored on the registration (edit it via `register_buyer`) |
| `admin_list_orders` | admin | filters status / company_slug, 25 per page, cursor |
| `admin_update_order` | admin | status on the request; agreed value (EGP), admin note and commission = value × 0.02 (computed server-side) in the admin-only `b2b_order_ledger` |
| `admin_list_buyers` | admin | by status, 25 per page |
| `admin_review_buyer` | admin | **one** registration per call; approve requires the licence and `$updatedAt` shown on screen to still match; reject needs a reason. No bulk/auto path |

Admins: labels `admin` / `platform_admin` / `super_admin`, founder user ids, verified founder emails,
or `B2B_ADMIN_USER_IDS`.

## Permissions

All three collections: collection permissions `[]`, `documentSecurity: true`, read-only document ACLs.

| Collection | Document read |
|---|---|
| `b2b_order_requests` (buyer-typed fields + status only) | `user:<buyer>`, `team:6a69695400002dade84d` (Management), `label:admin`, and `team:<company team>` only for a **verified** company with a `team_id` |
| `b2b_buyer_accounts` | Management team + `label:admin` (buyers see theirs through `my_b2b_status`) |
| `b2b_order_ledger` (agreed value, commission, admin note; doc id = request id) | Management team + `label:admin` |

Never `any` / `users` / `guests`; no client create/update/delete.

## Manual steps (owner approval required for each)

1. **Provision collections** (`b2b_buyer_accounts`, `b2b_order_requests`, `b2b_order_ledger`):
   `node scripts/provision-b2b-collections.mjs` (dry run), then
   `APPWRITE_API_KEY=… node scripts/provision-b2b-collections.mjs --apply` (waits for attributes, exits non-zero if an index fails).
2. **Create + deploy the function** (it is `autoDeploy:false`, so merging does not deploy it):
   `node scripts/deploy-appwrite-functions.mjs --only b2b-service --ensure` (or the Deploy Appwrite
   Functions workflow with `only=b2b-service`). Scopes: `documents.read`, `documents.write`.
3. **Function variables** in Appwrite: `RESEND_API_KEY`, `B2B_FROM_EMAIL` (a Resend-verified sender on
   the MedS Hub domain), `B2B_ADMIN_EMAIL`, optional `B2B_REPLY_TO_EMAIL`, `B2B_ADMIN_USER_IDS`.
   Without them requests are still saved; emails report `sent:false` and the admin table shows "not emailed".
4. **Company contacts**: only companies with `verification_status = "verified"` and a valid
   `contact_email` in `industry_company_profiles` are emailed. Others are forwarded manually by the admin.
5. **Web flag**: set `VITE_B2B_PILOT_ENABLED=true` in the Appwrite Site build env and rebuild.
6. **Contracts**: sign a commission agreement with each pilot company before recording commission.
