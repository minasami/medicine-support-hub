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

7. **Provision the consent attributes, then redeploy** (order matters): re-run
   `node scripts/provision-b2b-collections.mjs` (dry run) and then `--apply` so `b2b_buyer_accounts` gets
   `consented_at` and `consent_version`; only after that redeploy `b2b-service`. The new function writes those
   two fields, and Appwrite rejects a document with an attribute the collection does not have yet.
8. **Redeploy `delete-account`** (`node scripts/deploy-appwrite-functions.mjs --only delete-account`, owner
   approval needed). Until it is redeployed, deleting an account does **not** touch the `b2b_*` collections.
   It already skips collections that do not exist, so it is safe to deploy before provisioning.
9. **Legal review of the retention text.** The owner chose "12 months after the last order or request, unless
   the law requires longer" on 2026-12-03. It has **not** been reviewed by a lawyer, is not presented as
   reviewed anywhere in the UI, and `B2B_RETENTION_NEEDS_LEGAL_REVIEW` in `rules.ts` stays `true` until it is.
   After a review changes any consent text, bump `B2B_CONSENT_VERSION` (web) and `CONSENT_VERSION`
   (`functions/b2b-service/src/access.js`) and update the pinned hash in `rules.test.ts`.
10. **Retention is not enforced by code.** Nothing deletes B2B rows 12 months after the last request. Until a
    purge job exists (a new function or an admin action: owner decision), the 12-month rule is a manual task.
    Registrations that never send a request have no "last order", so measure those from registration (owner
    decision: the copy only says "last order or request").

## Consent record

`b2b-service` requires `data_consent: true` on `register_buyer` and on the first-time `submit_order_request`
(the only places buyer identity is collected). It stores `consented_at` (server clock, ISO) and
`consent_version` on the buyer registration; editing a pending/rejected registration asks again and refreshes
both. A client that sends an older `consent_version` gets 409 and nothing is saved. `/admin/b2b` shows the
time and version in the verification queue. Later orders by a registered buyer do not rewrite the record.
The full consent text is not stored, only its version; the pinned hash in `rules.test.ts` forces a version
bump whenever the text changes.

## Account deletion

`functions/delete-account` now also handles the pilot data (collections that are not provisioned yet are
skipped):

- `b2b_buyer_accounts` for the user: **deleted**.
- `b2b_order_requests` with `buyer_id` = the user: **kept for accounting but anonymized**: `buyer_id` becomes
  `deleted-user`, `buyer_account_id` is cleared, name/licence/phone/city become `[deleted buyer]` / `[deleted]`
  (required attributes cannot be empty), the free-text `note` is cleared and the user's read permission is
  removed from the document. Company, product, quantity and status stay.
- `b2b_order_ledger` row of each such order: agreed value and commission stay; the free-text `admin_note`
  (it may name the buyer) is cleared.

Anonymized rows export in the CSV with the name column `[deleted buyer]`. A company that already received a
request by email keeps its own copy; the copy says so. Known gap: if an *admin or reviewer* deletes their own
account, `b2b_buyer_accounts.reviewed_by` and `b2b_order_ledger.updated_by` (staff ids, not indexed) are left
as they are.

## Admin CSV export (privacy)

The default download is minimized: date, request id, buyer type, buyer name, whether the licence was
checked, company, product, quantity, status, agreed value, 2% commission due.

**Omitted unless the admin ticks “Include licence numbers, phone numbers, city and admin notes”:**
`buyer_licence`, `buyer_phone`, `buyer_city`, `admin_note`. Those are personal or may contain personal data.
The on-screen admin table still shows them for operational review. The opt-in is not remembered
across page loads. Files include a UTF-8 BOM and cells are guarded against CSV formula injection
(including after leading whitespace or quotes).

Owner decision (2026-12-03): buyer **name** stays in the default file (needed to match commission); **city**
moved to the opt-in set rather than being dropped, because admins still need it for follow-up contact. It is
the least identifying of the four, but name + city together can single out a small pharmacy, so it only
leaves the system on purpose.

## Consent copy

`B2BDataUseNotice` on `/b2b/register` and the company-page order form discloses (EN+AR): what is
collected, purpose, who receives it (admin and the chosen company), consent as the basis, Egypt
Law 151/2020 rights (access, correction, deletion, withdraw, object), retention, deletion and the privacy
contact. MedS Hub is stated as not a seller. The licence-declaration checkbox is
separate from data-use consent.

The same paragraphs are rendered as section 3e of `/privacy` (`B2BPrivacySection`) and as extra items on
`/account-deletion`, **only while `VITE_B2B_PILOT_ENABLED=true`**, so the public policy never describes a pilot
that is not live and the three places cannot drift.
