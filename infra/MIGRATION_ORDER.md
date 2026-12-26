# Migration order and the dependencies behind it

The migrations live in six directories under `infra/` and their file numbers restart in each one,
so the numbers alone do not give an order. This file is the order, with the reason each dependency
exists. It is what a replay, a replica or a staging copy has to follow.

If you add a migration, read the constraint column before picking a directory and a number. A new
file that another module's migration needs must run before it, and the number has to say so.

## Step 0: what the catalog loader creates first

`infra/aws-phase1/loader/index.mjs` creates the `catalog` schema and its tables on its first run:
`catalog.medicines`, `catalog.company_profiles`, `catalog.platform_taxonomy`, and the
`catalog_api` / `catalog_sync` roles. Several migrations grant on those objects, so the loader's
schema has to exist before the chain runs. A replay reproduces exactly what that loader creates.

## The order

| # | File | Why it has to be here |
| --- | --- | --- |
| 1 | `aws-core/000-core.sql` | The `core` schema and its roles; everything else references it. |
| 2 | `aws-core/001-employer-onboarding.sql` | Creates `core_onboarding_owner` and the onboarding operation. |
| 3 | `aws-phase2-api/001-app-schema.sql` | Creates the `app` schema, `app_owner` and `app_api`, and `app.doc_id` / `app.new_id()`. |
| 4 | `aws-core/002-employer-onboarding-api.sql` | **Needs `app_api`**: it grants the onboarding function to that role, so it cannot run before step 3. |
| 5 | `aws-pharmalink/001-pharmalink.sql` | Creates the `pharmalink` schema, `pharmalink_owner`, `pharmalink_api`. |
| 6 | `aws-pharmalink/002-employer-drafts.sql` | **Needed by `core/003`**: it creates `pharmalink.publish_company_drafts(uuid)`, which `core/003` asserts exists and refuses to run without. |
| 7 | `aws-core/003-employer-selfserve.sql` | Asserts `pharmalink.publish_company_drafts` exists (step 6) and creates policy `verify_append` on `core.audit`. |
| 8 | `aws-core/004-employer-first-touch.sql` | Builds on 003's self-serve path. |
| 9 | `aws-core/005-provision-on-first-use.sql` | Creates `core.provision_user`; re-creates the 003 definer role if absent, so it also stands alone. |
| 10 | `aws-core/040-applicant-identity.sql` | Applicant email/name onto the account row on first touch. |
| 11 | `aws-core/041-provision-user-fix.sql` | Fixes the ambiguous parameter in `provision_user`. |
| 12 | `aws-pharmalink/003-public-jobs.sql` | Public jobs read path. |
| 13 | `aws-pharmalink/004-applicant-contact.sql` | Applicant contact columns. |
| 14 | `aws-phase2-api/002` … `024` (numeric order) | The app schema's own objects. `024-catalog-id-lookup.sql` **needs `catalog.medicines`** from step 0. |
| 15 | `aws-phase2-api/025-loop-foundation.sql` | **Needed by 031-038**: the correction-loop tables and functions that previously existed only in the live database. Numbered 025, not 051, because it must run before 031. |
| 16 | `aws-phase2-api/031` … `040` (numeric order) | The correction loop, admin email and platform admins. |
| 17 | `aws-crm/001-crm.sql` | Separate `crm` schema and roles. |
| 18 | `aws-phase1/002-search-columns.sql` | **Needs `catalog.medicines`, `catalog.company_profiles`, `pg_trgm`, and the `catalog_api` / `catalog_sync` roles** (step 0 and step 15). |
| 19 | `aws-phase1/003-filter-indexes.sql` | **Needs `catalog.platform_taxonomy`** from step 0. |
| 20 | `aws-search-aliases/001-search-aliases.sql` | Search alias tables. |
| 21 | `aws-search-aliases/001b-search-api-role.sql` | **Needs `rds_iam`**, which the RDS cluster provides and a plain PostgreSQL cluster does not. |
| 22 | `aws-pharmalink/042` … `050` (numeric order) | The employer desk and archive work. `050` **needs `app_api`** (step 3) for its grant, and drops the policies it creates first so it applies to a database that already has the earlier version. |
| 23 | `aws-phase2-api/041` … `055` (numeric order) | The B2B guards, the affiliate pay override, the account-erase chain and the audit actor. `053`-`055` are the jobs-side identity erase: they create `core.erase_user` and `pharmalink.scrub_applicant_identity`, then the policies those writes need, so they **need `pharmalink.applications`** (step 5 and `004-applicant-contact`) and **`core.external_ids` / `core.platform_roles`** from `aws-core/000` and `001`. Applied to production on 22 Dec 2026. |
| 24 | `aws-pharmalink/051` … `055` (numeric order) | Reference prices and the supplier price comparison (`051`, `052`), then the jobs fee: `053` adds the fee acceptance a published posting carries and the `hire_confirmations` record; `054` hands that table to `pharmalink_owner` (owned by the migration runner until then); `055` replaces `publish_company_drafts` so verification publishes only drafts that already carry an acceptance, because `053`'s constraint refuses the rest. `054` and `055` applied to production on 26 Dec 2026. |

## What production does not run

`aws-crm/migrations/001-crm.sql` is in the chain and is not in the live database. That is deliberate
as far as the evidence goes: there is no CRM stack among the deployed CloudFormation stacks, no
`crm_api` or `crm_owner` role on the live cluster, no `crm` schema, and nothing in the API handler or
the web app reads it. The module is built and tested in CI and has never been switched on. Do not
"fix" the difference by applying it; switching the module on is a product decision, and this file is
where that decision should be recorded when it is made.

Two more known differences between a replay and production, both expected:
- `app.affiliate_pay` exists in production with two extra arguments (`p_override_review`,
  `p_override_reason`). That is the affiliate work in pull request #541, not yet merged. A replay of
  main produces the five-argument version until that merges.
- `core.pharmalink_recipients` is owned by `core_owner` from `039-pharmalink-recipients.sql`. On the
  live database it is still owned by `medshub_admin`, because it was created before that migration
  pinned the role. `ALTER FUNCTION core.pharmalink_recipients(uuid) OWNER TO core_owner;` brings live
  in line; the function returns the same rows either way, because `core_owner` carries the
  `owner_read` policies on the tables it reads (checked by calling it as `pharmalink_api` on a
  seeded replay database).

## Constraints worth knowing before you add a migration

- Roles are cluster-wide, not per-database. A replay on a cluster where the roles already exist will
  fail at the unguarded `CREATE ROLE` statements in `core/001` and `pharmalink/001`. A fresh
  database on an existing cluster is not the same thing as a fresh cluster.
- `pg_trgm` must be available (the search-column indexes need it).
- Any `CREATE POLICY` on a table that an earlier migration already polices has to
  `DROP POLICY IF EXISTS` first, or the chain stops on a database built from zero. `050` learned
  that the hard way.
- The loop migrations assume RLS is not enabled on the loop tables and that
  `app.data_reports` keeps its partial unique index. If that changes in production, change
  `025-loop-foundation.sql` in the same commit.
