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

- **Contact block** (`company-contact-card.tsx`, on `/companies/:slug` and `/companies/eva-pharma`): address, email
  and website from the Appwrite `industry_company_profiles` row, **only** when `verification_status === "verified"` AND
  `is_public === true`. Phone and WhatsApp are hidden unless the company has also set `publish_contact_phones === true`
  (opt-in checkbox on the company profile form, unchecked by default; existing profiles stay hidden). Each field is
  validated (email shape, 7-15 digit phone, http(s) website without credentials); an absent or invalid field is omitted,
  never replaced by a placeholder. No row, or nothing publishable → an empty-state message. The built-in fallback
  profiles and browser-stored profile edits are never used for contact data.
- **Order card copy** follows what `b2b-service` really does after this PR (code only; needs a `b2b-service` redeploy
  to take effect): the admin is always emailed; the company is emailed only when the profile is `verified` AND
  `is_public === true` AND has a valid `contact_email` (`companyContact()` in `functions/b2b-service/src/access.js`).
  `verified` + public + email → existing copy. `verified` without a public email → "may not reach the company directly".
  `unverified` (read worked, no verified public profile for that exact slug) → the company is "not yet verified on
  MedS Hub (pending verification)"; the request goes to the MedS Hub team only and is not sent to the company. Submit
  stays enabled. `unknown` (read failed) and `loading` → neutral wording with no claim about the company. Non-verified
  states relabel the button "Send request to MedS Hub team". The server response (`company_notified`) still decides the
  post-submit message, and the "not sent" message gives no reason.
- **Manual steps (do not run until approved; order matters):**
  1. Add the `publish_contact_phones` boolean (default `false`) on `industry_company_profiles`:
     `node scripts/provision-company-workspace-collections.mjs` (dry run), then with `--apply`.
  2. Redeploy `provision-company-workspace` (code only) so the function can persist the opt-in. Until this
     redeploy, checking the box and saving will succeed but the flag will be dropped (the numbers stay hidden).
  3. Redeploy `b2b-service` (code only) so `companyContact()` requires `is_public`. Until this redeploy, a
     verified but non-public profile with an email may still be emailed.
  The profile form only sends `publish_contact_phones` when the checkbox changed, so ordinary profile saves
  keep working before step 1. Existing profiles stay hidden until a company opts in after steps 1–2.
- Lookup is by the exact page slug (same slug the card sends and the server looks up), one `limit(1)` read. A directory
  slug with a hash suffix that differs from the profile's `company_slug` therefore shows the unverified copy, consistent
  with the server; alias matching is a separate change.

## Actions (`b2b-service`)

| Action | Who | Notes |
|---|---|---|
| `my_b2b_status` | signed-in | own registration + last 25 own requests (no commission/admin fields) |
| `register_buyer` | signed-in | creates/updates own registration → always `pending` |
| `submit_order_request` | signed-in | validates, **verifies the product is in the company's portfolio (see below)**, honeypot, ≤5/day, no duplicate in 10 min; rejected buyers blocked; the first request files a pending registration, afterwards every request carries the identity stored on the registration (edit it via `register_buyer`) |
| `admin_list_orders` | admin | filters status / company_slug, 25 per page, cursor |
| `admin_update_order` | admin | status on the request; agreed value (EGP), admin note and commission = value × 0.02 (computed server-side) in the admin-only `b2b_order_ledger` |
| `admin_list_buyers` | admin | by status, 25 per page |
| `admin_review_buyer` | admin | **one** registration per call; approve requires the licence and `$updatedAt` shown on screen to still match; reject needs a reason. No bulk/auto path |

Admins: labels `admin` / `platform_admin` / `super_admin`, founder user ids, verified founder emails,
or `B2B_ADMIN_USER_IDS`.

## Product must belong to the company's portfolio (server-side)

`submit_order_request` checks the product **before anything is saved** (a rejected request does not even
file a buyer registration). The client sends a catalog id (`product_canonical_id`); the server looks it up
for the target company and stores **its own** product name and id, never the client's text
(`functions/b2b-service/src/portfolio.js`).

Portfolio = what the company page lists, read from Appwrite, first hit wins:

1. `medicines` where `canonical_id` = id **and** `company_slug` = company, and the row is listed
   (not hidden, not merged, lifecycle empty/`active`/`published`; same rule as `company-portfolio.ts`)
2. `company_verified_medicine_products` (`status = "active"`)
3. `medicine_company_relationships` (empty in production today; kept for parity with the page)

Each lookup is one capped read (`limit <= 5`, `canonical_id` + `company_slug`, `total=false`) on attributes
that are already indexed in production (`canonical_id` and `company_slug` on all three collections, checked
read-only on 2026-12-03). No scan, no pagination, **no new index needed**. Reads per request: 1 for a
`medicines` hit; on a miss 3 (one per source) plus 1 to tell "no such product" (`PRODUCT_NOT_FOUND`) from
"another company's product in `medicines`" (`PRODUCT_NOT_IN_PORTFOLIO`); +1 for a relationship row without a
product name. If Appwrite cannot be read the order is refused (fail closed, `503`; the cause goes to the
function log only).

Parity note: the company page uses `medicine_company_relationships` *else* `medicines`; the server accepts a
product found in **any** of the three sources. Same listing rules for `medicines` (see above).

| Code | HTTP | When |
|---|---|---|
| `PRODUCT_REQUIRED` | 400 | no product id and no usable product |
| `PRODUCT_NOT_FOUND` | 422 | id is malformed or not in the catalog |
| `PRODUCT_NOT_IN_PORTFOLIO` | 422 | product exists but is not in this company's portfolio |
| `PRODUCT_FREE_TEXT_DISABLED` | 400 | typed product name while typed names are not enabled |
| `PRODUCT_CHECK_UNAVAILABLE` | 503 | the catalog lookup itself failed |

Responses carry `error` (English), `error_ar` (Arabic) and `error_code`; the card shows the one for the
current UI language.

**Typed ("free text") products:** rejected by default. `B2B_ALLOW_FREE_TEXT_PRODUCTS=true` on the
function enables them (stored with `product_source = "free_text"`, no id); the web card only shows
"Other (type the name)" when `VITE_B2B_ALLOW_FREE_TEXT_PRODUCTS=true` (UI hint only, the server decides).

**Known gap:** the bundled static dataset (`/data/egyptian-medicines-dataset.json`) is a browser-only
fallback for the company page. A product that exists only there is not in Appwrite and is rejected.
The card offers only products with a numeric catalog id, and (with the pilot on) never offers rows that
came from the bundled dataset (their ids can collide with other live products).

**What the order picker lists (pilot on).** The company page (`entity-detail.tsx`) and the EVA page list, in
this order: (1) the company's own approved products (`company_verified_medicine_products`, `status = active`,
read by the indexed `company_slug`, 100 per page, "Load more" pages on), then (2) the live public catalog
(`medicine_company_relationships`, else `medicines` by `company_slug`, unchanged). A product that is in both
is listed once, by `canonical_id` (the identity the server check uses), as the company's own row (it keeps the
public price). The public catalog is the fallback when the own portfolio is empty. With the pilot off the page
makes no extra read and shows what it showed before. The server check is unchanged.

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
    decision: the copy only says "last order or request"). The capped, paginated procedure — and how to
    anonymize ledger rows like account deletion rather than deleting them — is under
    [Manual retention purge (NEEDS LEGAL REVIEW)](#manual-retention-purge-needs-legal-review).

## Consent record

`b2b-service` requires `data_consent: true` on `register_buyer` and on the first-time `submit_order_request`
(the only places buyer identity is collected). It stores `consented_at` (server clock, ISO) and
`consent_version` on the buyer registration; editing a pending/rejected registration asks again and refreshes
both. A client that sends an older `consent_version`, or none, gets 409 and nothing is saved (so a stale cached page cannot create a false consent record). `/admin/b2b` shows the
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

The same paragraphs are rendered as section 3f of `/privacy` (after 3e Children) (`B2BPrivacySection`) and as extra items on
`/account-deletion`, **only while `VITE_B2B_PILOT_ENABLED=true`**, so the public policy never describes a pilot
that is not live and the three places cannot drift.

## Company screen (`/company/b2b`)

Members of a **verified** company's Appwrite team see the order requests addressed to their company and
can confirm receipt (`company_list_orders`, `company_acknowledge_order` in `functions/b2b-service/src/company.js`).

- The caller's teams come from `GET /teams` with the caller's own JWT (Appwrite returns confirmed memberships
  only), so the function needs **no new API-key scope**. A company counts only when its profile is
  `verified` and its `team_id`/`organization_id` is one of those teams. A body `company_slug` only picks
  among those companies; a body team id is ignored. Lookup failures fail closed (403).
- Companies see buyer name/type/city/licence/phone/note (the same data the company email carries), product,
  quantity, status and receipt time. Never agreed value, commission, admin notes, buyer user ids or email flags.
- Confirming receipt is one request at a time, allowed while the status is `new`, `contacted` or `agreed`,
  idempotent (a second call keeps the first timestamp), stores `company_acknowledged_at` /
  `company_acknowledged_by`, and does not change the admin-managed status.
- Another company's request id returns 404 (same as a missing id). A page cursor must be one of the
  company's own request ids; missing and foreign cursors get the same 400.
- Company profiles are matched on `organization_id` (existing index; provisioning writes it equal to
  `team_id`). A profile with only `team_id` set is not matched (fails closed).

Manual step: re-run `node scripts/provision-b2b-collections.mjs` (dry run) then `--apply` to add the two
new attributes to the live `b2b_order_requests` collection. Until then, confirming receipt returns a
clear "not set up yet" error; listing works.

## Manual retention purge (NEEDS LEGAL REVIEW)

**Status:** manual only. There is no purge job, cron, or admin button in this repository. Do not
add one without a separate, owner-approved PR. The 12-month period and this procedure have
**not** been reviewed by a lawyer and must not be described as legally reviewed.

**Period (owner decisions, 2026-12-03):**

- A buyer who has sent at least one order request: **12 months after the last order or request**,
  unless the law requires longer.
- A registrant who has **never** sent a request: **12 months after the registration date**
  (`$createdAt` on `b2b_buyer_accounts`).

The public consent / `/privacy` text currently says only “12 months after the last order or
request, unless the law requires longer.” It does **not** yet mention the registration-date rule.
Do not change that copy in a docs-only change: the consent text is versioned, and a wording
change would require bumping `B2B_CONSENT_VERSION` (web) and `CONSENT_VERSION`
(`functions/b2b-service/src/access.js`). Flag this gap until legal review and a consent-version
bump are approved.

**Reads:** use capped, paginated, indexed queries only. **Never** a full-collection scan
(`listDocuments` without a limit, or walking every document in one call). The Education plan
allows about 1.75M Appwrite reads a month (resets on the 28th at 03:00 Cairo). Suggested page
size: **25** (hard cap **100**). Always pass `limit` and a cursor/`$createdAt` bound. Useful
indexes already provisioned:

- `b2b_buyer_accounts.status_created` (`status`, `$createdAt` desc) and the built-in `$createdAt` index
- `b2b_order_requests.buyer_created` (`buyer_id`, `$createdAt` desc)
- `b2b_order_requests` built-in `$createdAt` index

**How to decide who is in scope (per page, then stop):**

1. Set `cutoff = now − 12 months`.
2. List buyer registrations in pages of ≤25, ordered by `$createdAt` ascending, only those with
   `$createdAt < cutoff` (registrations younger than 12 months cannot be due yet, even with no
   requests). Do not request the next page until the current page is processed.
3. For each registration on the page, query `b2b_order_requests` with `buyer_id` equal to that
   user, `order $createdAt desc`, `limit 1` (uses `buyer_created`). That is the last request.
4. Due if: (a) there is a last request and its `$createdAt < cutoff`, or (b) there is no request
   and the registration `$createdAt < cutoff`.
5. Skip already-anonymized rows (`buyer_id` is `deleted-user`, or buyer name is `[deleted buyer]`).

**What to do when a registration is due — same shape as account deletion in #409**
(`functions/delete-account/src/deletion.js`), **not** a hard delete of accounting rows:

- `b2b_buyer_accounts` for that user: **delete** the registration document (name, licence, phone,
  city, consent record).
- Each in-scope `b2b_order_requests` row: **keep for accounting but anonymize**. Set
  `buyer_id` to `deleted-user`, clear `buyer_account_id` and `note`, replace name/licence/phone/city
  with `[deleted buyer]` / `[deleted]` (required attributes cannot be empty), and remove the
  buyer's user-read permission. Keep company, product, quantity and status.
- Matching `b2b_order_ledger` row (same document id as the request): **do not delete**. Keep
  agreed value and commission; **clear** `admin_note` (it may name the buyer). Update the ledger
  **before** clearing `buyer_id` on the request, so a retry can still find it.

Work one buyer (or one page) at a time, record what was changed, and be prepared to pause if a
write fails. Companies that already received a request by email keep their own copy; this purge
does not recall it.

**After a legal review** that changes any public retention wording, bump the consent versions
as in the Consent record section and re-run the version-hash test. Until then, leave the live
consent copy unchanged.

## Company slug aliases (hashed / compact slugs)

A company page can be reached with a slug that is not the profile's canonical
`industry_company_profiles.company_slug`. Where those slugs come from:

- `seoEntitySlug(name)` (`apps/web/src/lib/seo-entities.ts`) = `<name lower-cased, non letters/digits -> "-">-<FNV-1a(name) base 36, first 7 chars>`
  (hash-suffixed directory slugs such as `eva-pharma-1a2b3c4`; the hash is 5-7 characters, never 8);
- the compact SEO route slug (`cleanCompanyRouteSlug`: hash removed, only `[a-z0-9]`, e.g. `evapharma`);
- admin-approved `company_directory_overrides` rows with `override_kind = "alias"` (`company_slug` -> `canonical_slug`).

`submit_order_request` now resolves the company **on the server** (`functions/b2b-service/src/slug-alias.js`), whatever the
browser sent. Order of precedence: exact canonical slug (never re-mapped) > admin alias override (single hop, target profile must
exist) > hash-verified (the slug is exactly `seoEntitySlug(display_name)`; upper/lower-case variants tried; letters-only and short
hashes included) > key match (same letters/digits; a hash suffix on at most one side, or the same hash on both). For key matching a
hash suffix is 6-7 chars of `[a-z0-9]` containing a digit.

Fail-safe: two or more matching profiles (collision), a full 25-row prefix page, keys shorter than 3 characters, different hash suffixes,
substring look-alikes (`soulpharmacy` is not `soul-pharma`), and an alias override that is conflicting, dangling (target profile missing) or
capped all resolve to **no company**: the request is recorded unverified (`company_verified:false`, admin email only, no company team read
access). There is no fallback company. A failed Appwrite read of the profiles is not swallowed: the request errors instead of being
silently recorded as unverified (only a missing overrides collection, HTTP 404, counts as "no overrides"; any other overrides read error also fails the request).
The card also sends `page_slug` (only when it differs); the server resolves both slugs and keeps the browser's mapping only if it
reproduces it. Orders are stored under the **canonical** slug, so the company screen and the duplicate guard see one company.

Reads (all capped, no scans): `industry_company_profiles` equal on `company_slug` (unique index) up to 5 slugs; then, unless the slug was
exact, one `or(startsWith(company_slug, ...))` read limit 25 over the first three letters/digits in all four hyphen placements
(`eva`, `e-va`, `ev-a`, `e-v-a`, so `al-noor` and `alnoor` are both seen); `company_directory_overrides` equal on `company_slug` limit 5
(optional). The portfolio check runs for at most 3 slugs: the canonical slug, the alias the request arrived with, and the page slug (the
last only when the server reproduced the mapping).

Browser: with the B2B flag on, `entity-detail` looks the profile up through `fetchPublicCompanyProfileResolved` (same rules, verified
public profiles only, at most two capped reads, no admin overrides because that function requires sign-in) and the order card sends the
profile's canonical slug plus `page_slug` (`b2bCardCompany`). The built-in Soul Pharma / Eva encyclopedia fallbacks are never used as a
B2B company. The browser result is a hint; the server never trusts it. With the flag off nothing changes.

**Heuristic risk and switch.** Stripping a hash-looking suffix without verifying it against the display name is a heuristic: a code
such as `eva-pharma-branch1` also looks like a hash and resolves to `eva-pharma`. If the directory contains such slugs, set the function
variable `B2B_SLUG_ALIAS_STEM_MATCH=false`: overrides, hash-verified and hyphen/compact (no hash) matching keep working, unverified suffix
stripping stops. Default is on. The browser copy has no such switch: with the switch off the page may still show the matched profile, but the server records the request as unverified (and the portfolio check can reject products it does not find under the page slug).

Known limits: a directory slug that differs from the profile slug by more than hash/hyphens (for example a longer legal name) is not
guessed; add an alias override for it in the existing company-directory admin. Numeric directory ids (`-112`) are not treated as
hashes. Two profiles with the same display name under unrelated slugs are not detected by the hash tier. Orders already stored under an
alias slug are not re-keyed (the company screen lists by canonical slug). Production data could not be sampled: the only public
profile is `meds-hub-test-co-qa` and `/entity-directory.json` is empty, so real hashed slugs were not observed.
