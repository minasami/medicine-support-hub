# Moving the database call sites onto RDS: what exists, what to create, how the rows move

Plan only. No code, no migration run, nothing applied. Everything below was checked against the repo, the live
catalog API and the AWS account on 2026-12-04.

Scope: the 76 `databases.*` call sites in `apps/web/src` (inventory: `/downloads/msh-appwrite-inventory.md`).
This plan covers the 38 that sit on data the platform already keeps, or is about to keep, in RDS:
company workspace catalog (9), catalog admin writes (10), marketplace (7), donation exchange (7),
drug contributions (5).

## 1. What RDS holds today

The phase 1 instance (`meds-hub-catalog-pg`, database `medshub`) holds a **jsonb document store**: one table per
Appwrite collection, shaped `id text PK, seq bigint, created_at, updated_at, perms jsonb, doc jsonb`, plus generated
search columns on `medicines` and `company_profiles`. A scheduled job re-syncs these 10 tables from Appwrite every
15 minutes, and the phase 1 HTTP API serves them read-only in Appwrite's own response shape
(`GET /v1/databases/medicine_support_hub/collections/<collection>/documents`).

| RDS table | Appwrite collection | Rows |
| --- | --- | --- |
| `catalog.medicines` | `medicines` | 85,896 (load), 5,000 cap on API `total` |
| `catalog.company_profiles` | `company_profiles` | 4,976 live (4,971 at load) |
| `catalog.platform_taxonomy` | `platform_taxonomy` | 6,053 |
| `catalog.catalog_quality_flags` | `catalog_quality_flags` | 1,509 live |
| `catalog.manufacturer_stock_lots` | `manufacturer_stock_lots` | 847 |
| `catalog.manufacturer_stock_batches` | `manufacturer_stock_batches` | 4 |
| `catalog.pair_interest` | `pair_interest` | 29 |
| `catalog.company_portfolios` | `company_portfolios` | 0 |
| `catalog.medicine_facets` | `medicine_facets` | 0 |
| `catalog.pharmacy_inventory_items` | `pharmacy_inventory_items` | 0 |

Probed today: `company_profiles` returns documents, `industry_company_profiles` and `mkt_listings` return 404.
The API is GET-only, so nothing that writes can use it.

Two more things exist in RDS, and neither is the jsonb store:

- **`app.*` typed schema** (`infra/aws-phase2-api/migrations/001-app-schema.sql`, `002-user-access.sql`):
  `app.user_profiles`, `app.user_trust`, `app.drug_contributions`, `app.pharmacies`, `app.pharmacy_members`,
  `app.prescriptions`, `app.prescription_items`, `app.orders`, `app.order_quotes`, `app.order_messages`,
  `app.user_access`. Written, **not applied**: the migration says so, and there is no `meds-hub-phase2-api` stack in
  CloudFormation (only `meds-hub-catalog`, `meds-hub-phase2` storage + edge-api, `meds-hub-search-aliases`,
  `meds-hub-gh-deploy`). We hold no database connection, so "not applied" is the repo's statement, not a
  re-checked fact. Confirming it belongs to gate 1.
- **`core.*`, `crm.*`, `pharmalink.*`** schemas (users, companies, memberships, module roles, CRM accounts/products,
  jobs/applications). `core.companies` is a minimal entity (kind, name, status) used by the employer modules. It is
  **not** the industry profile; it has no slug, description, contact or verification fields.

There is no other copy of the data. The phase 1 artifacts bucket (`meds-hub-artifacts-bucket`) no longer exists, so
there are no export files to reload from, and Appwrite is blocked, so nothing can be re-exported right now.

## 2. Area by area

### 2.1 Company workspace catalog (9 call sites)

`lib/company-workspace-catalog.ts` (7), `lib/company-verified-portfolio-cloud.ts` (1),
`lib/company-subdomain-lookup.ts` (1).

| Collection | Read by | In RDS? | Needs |
| --- | --- | --- | --- |
| `medicines` | workspace catalog, product pages | yes, `catalog.medicines` | nothing for reads |
| `company_profiles` | subdomain lookup | yes, `catalog.company_profiles` | nothing for reads |
| `industry_company_profiles` | profile lookups, portfolio | **no** | new table + row copy |
| `company_verified_medicine_products` | portfolio | **no** | new table + row copy |
| `medicine_company_relationships` | medicine -> company links | **no** | new table + row copy |

The three missing collections are declared in the repo (26, 22 and 10 attributes, provisioned by
`scripts/provision-company-workspace-collections.mjs`, all `read("any")`), so the columns are known:

- `catalog.industry_company_profiles`: `company_slug` (128, required), `display_name` (256, required),
  `company_type` (64, required), `description` (5000), `website_url`, `logo_url` (512), `country`, `city` (80),
  `full_address` (300), `contact_email` (256), `mobile_phone`, `whatsapp_phone` (32), `whatsapp_same_as_mobile`,
  `publish_contact_phones`, `therapeutic_areas`, `product_categories`, `capabilities`, `services`,
  `differentiators`, `support_programs` (2000), `verification_status` (32, required), `is_public`,
  `verified_at` (40), `organization_id`, `team_id` (36), `product_limit` (integer).
- `catalog.company_verified_medicine_products`: `contribution_id` (36, required), `profile_id` (36, required),
  `organization_id` (36), `company_slug` (128, required), `canonical_id` (bigint), `canonical_key` (900),
  `commercial_name_en` (200, required), `commercial_name_ar` (200), `scientific_name` (300), `manufacturer` (256),
  `route` (80), `image_url` (500), `product_url` (180), `product_code` (80), `registration_reference` (64),
  `strength`, `dosage_form`, `pack_size` (80), `source_name` (256), `status` (32, required), `approved_by` (256),
  `approved_at` (40).
- `catalog.medicine_company_relationships`: `canonical_id` (bigint), `company_name` (180, required),
  `company_slug` (128, required), `relationship_role` (32, required), `relationship_position` (integer),
  `source_manufacturer_label` (180), `relationship_basis` (64), `product_name`, `name_ar`, `manufacturer` (180).

Recommendation: same shape as phase 1 (`doc jsonb` + the ids and slugs promoted to generated columns and indexed),
so the existing read API extends to them without new query code. A typed table is the alternative, but then the
API needs a second code path, and these collections are public catalog data with no ownership rules.

Rows: only in Appwrite. Copy is blocked until the project is unblocked (section 4).

### 2.2 Catalog admin writes (10 call sites)

`lib/catalog-admin-actions.ts`: 1 create in `catalog_admin_audit`, 4 updates on `medicines`, 2 updates + 2 lists on
`catalog_quality_flags`, 1 get on `medicines`.

- `medicines` and `catalog_quality_flags` are in RDS, but **the API cannot write**. The catalog admin screen
  (edit, hide, merge, resolve flag) has no AWS path at all today.
- `catalog_admin_audit` is **not** in RDS: new table `catalog.catalog_admin_audit` with `action` (32, required),
  `medicine_id` (64), `canonical_id` (bigint), `actor_email` (256), `reason` (512), `detail` (2048), `at`.

Needs a write route (`PATCH /v2/catalog/medicines/{id}`, `PATCH /v2/catalog/flags/{id}`, `POST /v2/catalog/audit`),
which means the phase 2 API stack deployed (gate 1). Merge is the risky one: it rewrites two documents and their
relationships, so it needs a transaction and an audit row written in the same transaction.

### 2.3 Marketplace (7 call sites)

`lib/marketplace/api.ts` reads `mkt_providers`, `mkt_listings`, `mkt_requests`, `mkt_quotes`, `mkt_messages`
(and the `marketplace-service` function writes them). None of the seven `mkt_*` collections is in RDS. All need new
tables. Columns are declared in `scripts/provision-marketplace-collections.mjs`:

- `market.providers`: `owner_id` (36, required), `display_name` (120, required), `bio` (1000), `phone_public` (32),
  `categories` (40), `areas` (64), `licence_number` (64), `licence_declared`, `verified`, `active`, `suspended`.
- `market.listings`: `provider_id`, `owner_id` (36, required), `category` (40, required), `title` (120, required),
  `description` (1000), `price_from_egp` (double), `active`, `suspended`, `verified` (two last ones undeclared in
  the repo; land them in `extra` until the schema is readable).
- `market.requests`: `buyer_id` (36, required), `category` (40, required), `description` (1000, required),
  `city` (64, required), `area` (64), `preferred_time` (40), `status` (20, required), `timeline` (4000),
  `accepted_quote_id`, `accepted_provider_user_id` (36).
- `market.quotes`: `request_id`, `provider_id`, `provider_user_id`, `buyer_id` (36, required), `price_egp` (double,
  required), `notes` (1000), `valid_until` (timestamptz, required), `status` (20, required).
- `market.messages`: `request_id`, `quote_id`, `sender_id` (36, required), `message` (2000, required),
  `timestamp` (timestamptz, required).
- `market.reports`, `market.demand_signals`: written only by the `marketplace-service` function today. Same treatment
  when that function moves.

Ownership: `owner_id` / `buyer_id` / `sender_id` are Appwrite user ids, the same ids `app.user_access` keys on, so
RLS can be the phase 2 pattern (`app.actor()`), not a new model.

### 2.4 Donation exchange (7 call sites)

`lib/donation-data.ts` reads and writes `donation_listings`, `donation_lots`, `donation_requests`. None is in RDS.
Columns are documented in `docs/donation-exchange-schema.md` (19, 22 and 19 attributes), so the tables can be built
exactly: `donation.listings`, `donation.lots`, `donation.requests`, with `listing_id` / `lot_id` as text ids and the
quantity fields as integers.

One thing that makes this area cheaper: `donation-data.ts` already has a local-storage fallback
(`msh_donation_*_v1`) for when Appwrite is unreachable, so the module can keep working while its backend moves.
Worth deciding whether the fallback stays as a read cache or goes away.

### 2.5 Drug contributions (5 call sites)

`lib/drug-contributions.ts`: `getDocument`/`listDocuments` on `user_trust` (2), `createDocument` on
`drug_contributions` (1), `getDocument` on the new document (1), plus the trust read behind the submit flow.

This is the one area where the typed schema is **already written**: `app.drug_contributions` and `app.user_trust`
match the Appwrite fields (id, contributor_id, barcode, kind, medicine_id, canonical_id, payload, name_en, name_ar,
status, trust_score_at_submit, plus `extra`). What is missing is applying the migration and deploying the API: the
routes are written (`POST /v2/contributions`, `GET /v2/contributions/mine`, `GET /v2/trust/me`) and the web module
already has an AWS backend switch (`lib/aws-phase2/contributions.ts`).

Rows: `drug_contributions` and `user_trust` live only in Appwrite. Same copy problem as 2.1.

## 3. Tables to create, in one list

| Table | Area | Rows to copy from Appwrite |
| --- | --- | --- |
| `catalog.industry_company_profiles` | workspace catalog | yes |
| `catalog.company_verified_medicine_products` | workspace catalog | yes |
| `catalog.medicine_company_relationships` | workspace catalog | yes |
| `catalog.catalog_admin_audit` | catalog admin | yes |
| `market.providers`, `market.listings`, `market.requests`, `market.quotes`, `market.messages`, `market.reports`, `market.demand_signals` | marketplace | yes |
| `donation.listings`, `donation.lots`, `donation.requests` | donation exchange | yes |
| `app.drug_contributions`, `app.user_trust` | contributions | already written, not applied |
| `app.user_profiles`, `app.pharmacies`, `app.pharmacy_members`, `app.prescriptions`, `app.prescription_items`, `app.orders`, `app.order_quotes`, `app.order_messages`, `app.user_access` | Rx and access | already written, not applied |

## 4. How the rows move

Source: Appwrite REST, the same way phase 1 did it (`infra/aws-phase1/export/export-public.mjs` pages 1000
documents at a time with `cursorAfter`, then the in-VPC loader upserts into `catalog.<table>`). It works anonymously
for the `read("any")` collections and needs an API key for the rest. **It is blocked right now**: the Appwrite
project is restricted, so both the export and the 15-minute sync are dead until support lifts it or a backup is
provided.

Order, following the references between collections:

1. `industry_company_profiles`, then `company_verified_medicine_products` and `medicine_company_relationships`
   (they point at profiles by `profile_id` / `company_slug`).
2. `mkt_providers` -> `mkt_listings`; `mkt_requests` -> `mkt_quotes` -> `mkt_messages`.
3. `donation_listings` -> `donation_lots` -> `donation_requests`.
4. `drug_contributions`, `user_trust` (both keyed by the Appwrite user id, which Cognito carries as
   `custom:appwrite_id`), then `user_profiles`.

Rules that keep it safe:

- **Keep the Appwrite `$id` as the primary key.** Every cross-reference in the code is an Appwrite id
  (`profile_id`, `contribution_id`, `medicine_id`, `provider_id`, `listing_id`, `lot_id`). No id rewrite, no mapping
  table. `app.doc_id` already enforces Appwrite's id format.
- **Idempotent upsert by id**, with `$updatedAt` as the watermark, exactly like the existing sync, so a re-run is
  free and a partial run can be resumed.
- **Verify per table**: row count exported vs loaded, a checksum over the sorted id list, and a 50-document spot
  check on the largest tables. Phase 1's parity harness (same query, same order, same page) is the model.
- **Nothing is deleted in Appwrite** during the move. Cutover is a web switch flip per module, so a bad copy is
  reversible by flipping back.

## 5. What the API needs

- **Reads**: extend the phase 1 API's table set to the new catalog tables (it is a set of table names plus query
  translation, no per-table code), or add the same shape to the phase 2 API. The web modules already talk to an
  Appwrite-shaped endpoint when their switch is on, so this is the cheap half.
- **Writes**: the phase 2 API (stack `meds-hub-phase2-api`, `Enabled=false` today) with new routes for catalog
  admin, marketplace, donation and contributions. Transactions per request and RLS on `app.actor()` are already the
  pattern in `handler.mjs`.
- **Switch**: one backend switch per module, same as the auth adapter (`appwrite` default, `aws` when the module is
  migrated), so each module moves on its own.

## 6. Gates and sequence

Nothing in section 2 can be finished without one of these:

1. **AWS credential with `lambda:UpdateFunctionCode`** (and CloudFormation deploy rights for the phase 2 API stack).
   Unblocks: applying the `app` schema, deploying the write API, extending the sync job's table list.
2. **Appwrite access or a backup.** Unblocks: the actual row copy for every table in section 3.
3. No SES or Google dependency here.

Order that keeps each step verifiable: new tables + DDL first (no data), then the API read extension against empty
tables, then the row copy when Appwrite is reachable, then the write routes, then flip each module's switch.

## 7. Size

- Marketplace and donation: new tables, new read routes, a copy, then a write path each. Both are self-contained and
  have no overlap with auth or Rx.
- Company workspace catalog: three new tables, no write path except admin, reads only. Smallest of the four.
- Contributions: mostly done, blocked on applying the schema and deploying the API.
- Catalog admin writes: small surface, highest risk (merge rewrites two documents), needs the audit table and a
  transaction.
