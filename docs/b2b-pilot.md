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

7. **Retention period (owner decision):** the registration and order forms show a clearly marked
   placeholder instead of a made-up period. Replace `B2B_RETENTION_PERIOD_PLACEHOLDER` in
   `apps/web/src/lib/b2b/rules.ts` after legal review, and say the same period on `/privacy`.
   Consider tax/contract needs for the 2% commission ledger before choosing a period.
8. **Privacy policy:** `/privacy` does not yet describe the B2B pilot (what is collected, who
   receives it, consent, retention). Add a section after legal review. The forms already link to
   `/privacy` and use the same contact (`minasamitawfiksaad@gmail.com`).
9. **Account deletion (owner decision):** `/account-deletion` does not yet remove `b2b_*` records. The consent notice states this honestly; hook B2B into account deletion before or when the pilot is turned on.
10. **Consent record (owner decision):** the server requires `data_consent: true` on registration
   and on a first-time order, but does **not** store a consent timestamp (no schema attribute).
   Add `data_consent` / `consented_at` only if you want an audit trail; that needs a provision
   rerun if the collections already exist.

## Admin CSV export (privacy)

The default download is minimized: date, request id, buyer type, buyer name, city, whether the
licence was checked, company, product, quantity, status, agreed value, 2% commission due.

**Omitted unless the admin ticks “Include licence numbers, phone numbers and admin notes”:**
`buyer_licence`, `buyer_phone`, `admin_note`. Those are personal or may contain personal data.
The on-screen admin table still shows them for operational review. The opt-in is not remembered
across page loads. Files include a UTF-8 BOM and cells are guarded against CSV formula injection
(including after leading whitespace or quotes).

Buyer name and city stay in the default file so a commission ledger can be reconciled offline.
Whether those should also be opt-in is an owner decision.

## Consent copy

`B2BDataUseNotice` on `/b2b/register` and the company-page order form discloses (EN+AR): what is
collected, purpose, who receives it (admin and the chosen company), consent as the basis, Egypt
Law 151/2020 rights (access, correction, deletion, withdraw, object), the retention placeholder,
and the privacy contact. MedS Hub is stated as not a seller. The licence-declaration checkbox is
separate from data-use consent.
