# Phase 1 cut-over plan: public catalog + web on AWS (not executed)
Prepared 2026-10-07 ~16:45 Cairo. Nothing in this file has been done. Every step that changes DNS, production hosting, Appwrite, or billing needs the user's explicit go-ahead.

> **Phase 2 addition (2026-12-04, documentation only):** see [Phase 2 cut-over and rollback](#phase-2-cut-over-and-rollback-appwrite-remaining-surface--aws) below. That section covers the remaining Appwrite surfaces after the Education-plan read cap unlocks on **27 Dec 2026, 02:00 Cairo** (00:00 UTC; 26 Dec 2026, 19:00 America/New_York). It does not execute Phase 1 DNS (D-E). **No DNS change in this plan without owner approval.**

## Current state (verified 2026-10-07)
- Catalog API `https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com` (stack `meds-hub-catalog`, RDS `meds-hub-catalog-pg`). Parity vs Appwrite: 47/48 identical; the 48th is the AWS-only `company_profiles.display_name` search, where Appwrite returns 400.
- Test web build: `https://aws-phase1.d3lqo1ub8r4z29.amplifyapp.com` (Amplify `meds-hub-web`, branch `aws-phase1`, manual deploy).
- API CORS already allows `https://medicinesupport.app` and `https://www.medicinesupport.app`.
- DNS today (public resolvers, read-only): the registrar is name.com. The NS set is **mixed**: 4× `name.com` + `ns1/ns2.appwrite.zone`. The apex is a CNAME-style record to `appwrite.network` (it also answers the CAA and MX lookups, so the apex is effectively a CNAME). `www` has **no record**. `appwrite.medicinesupport.app` → CNAME `fra.cloud.appwrite.io` (Appwrite API custom domain; **must keep working** until Auth/Rx move in Phases 2–3).

## D-A. Catalog writes (admin edits, drugeye-refresh, eda-tariff-sync, rankDrugs, detectCatalogQuality, processContribution)
All of these write `medicines` (and related tables) on Appwrite today. Options:
1. **Freeze + one-way sync Appwrite → RDS (recommended for Phase 1).** Appwrite stays the only writer. A scheduled job (GitHub Actions, every 15–30 min plus after each drugeye/eda run) reads rows with `$updatedAt > last_sync` via the read-only Appwrite API and invokes `meds-hub-catalog-loader` with an upsert batch. The loader needs a small `mode: "upsert"` change; it already has DB credentials and runs in the VPC. It needs no internet egress, because the data arrives in the invocation payload (≤6 MB, so chunk it). Deletes and merges are mirrored by also syncing `is_hidden` / `merged_into_id`, which the API already filters through the existing visibility rules. Big admin bulk edits: freeze them during the cut-over day. Lag ≤30 min. Cost ~$0.
2. Dual-write from each writer (Appwrite + RDS): touches 6+ code paths, and the two stores can drift on partial failures. Not worth it for a temporary phase.
3. Move the writers to AWS now (Lambda + Postgres): this is Phase 2 work. drugeye/eda fetch external sites, so in-VPC Lambdas need a NAT gateway (~$33/mo) or a non-VPC Lambda talking to a public RDS endpoint. Do this in Phase 2, not in the cut-over.
Recommendation: **option 1** until Phase 2 ports the functions. After that, RDS becomes the writer and the sync is turned off.

## D-B. Offline/local catalog (`VITE_LOCAL_CATALOG_ENABLED`)
Production defaults to the signed local catalog (`/data/catalog/manifest.json`, Ed25519) and falls back to the cloud. The test build turned it off only to prove the API path.
Recommendation: **keep it ON in production** (faster search, fewer API calls, works offline on Android). The AWS API then serves the cloud fallback, detail and long-tail queries. The manifest and its parts are static files served by Amplify/CloudFront with the site, so they need no Appwrite. Keep the manifest-signing step in the build as it is today.

## D-C. Production Amplify env + build pipeline
Prod branch: `meds-hub-web` → branch `main`. It currently holds an unverified manual deploy from the interrupted run (2026-10-07 15:01 Cairo); redeploy before attaching any domain.
Build-time env for production:
```
VITE_PUBLIC_SITE_URL=https://medicinesupport.app
VITE_APPWRITE_ENDPOINT=https://appwrite.medicinesupport.app/v1   # Auth/Rx/Teams/Storage stay on Appwrite
VITE_APPWRITE_PROJECT_ID=6a54ac3a00272c02d6e0
VITE_APPWRITE_DATABASE_ID=medicine_support_hub
VITE_APPWRITE_MEDICINES_COLLECTION_ID=medicines
VITE_CATALOG_API_ENDPOINT=https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1   # or https://api.medicinesupport.app/v1, see D-E
# VITE_LOCAL_CATALOG_ENABLED left unset (on), per D-B
```
Also copy over any other `VITE_*` values the Appwrite Site uses today (e.g. `VITE_ADAPTIVE_FUNCTION_URL`, `VITE_REMOTE_PUSH_ENABLED`, `VITE_APPWRITE_MESSAGING_PROVIDER_ID`, `VITE_CATALOG_MANIFEST_URL`). Read them from the Appwrite Site settings (read-only).
Build command: the same steps as `build:appwrite` minus the Appwrite-specific `prepare-appwrite-*` scripts, i.e. `pnpm run build` (catalog:publish + generate:seo + web build). Output: `apps/web/dist/public`. Keep the SPA rewrite rule (already set on the app). `_redirects` is an Appwrite/Netlify convention and is ignored by Amplify; port any rules in it to Amplify custom rules.

## D-D. Web upload path (avoid the eu-central-1 temp bucket)
The box cannot PUT to S3 in us-east-1, so today's manual deploys go through `meds-hub-tmp-deploy-243894880675-euc1`. Options:
1. **GitHub Actions + AWS OIDC (recommended).** Add workflow `deploy-amplify.yml` (on push to `main` or manual dispatch). It builds, zips `dist/public`, runs `aws amplify create-deployment`, PUTs the zip to the returned URL from the GitHub runner (no box restriction there), then runs `start-deployment`. Auth via an IAM role trusted for `token.actions.githubusercontent.com` with `repo:minasami/medicine-support-hub:ref:refs/heads/main`, and permissions limited to `amplify:CreateDeployment/StartDeployment/GetJob` on `apps/d3lqo1ub8r4z29/*`. No long-lived keys. Fits the existing CI (typecheck + build already run there).
2. Amplify's own Git-connected CI (connect the repo through the GitHub App, `amplify.yml`). Simple, but the build runs on Amplify (build minutes cost money beyond the free allowance) and needs the GitHub App installed on the repo.
Once option 1 works: empty and delete the eu-central-1 bucket (needs approval). Then eu-central-1 holds only the global budget.

## D-E. Exact DNS steps (do NOT run before go-ahead; name.com is the registrar)
Preconditions: D-A sync running; prod Amplify `main` built with the D-C env and smoke-tested on `main.d3lqo1ub8r4z29.amplifyapp.com`; AdSense/AdMob ads.txt present in the build (it is: `ads.txt`, `app-ads.txt`); TTLs lowered to 300 s at least 24 h before.
1. **Fix the NS set first** (separate change, 48 h before): decide which DNS host is authoritative. Today the name.com and appwrite.zone nameservers are mixed, so answers can differ by resolver. Recommended: name.com DNS. Copy every record from the Appwrite zone into name.com (apex, `appwrite` CNAME → `fra.cloud.appwrite.io`, MX/TXT if any), then set the NS at the registrar to the name.com nameservers only. Verify through several resolvers.
2. In Amplify: `meds-hub-web` → Domain management → add `medicinesupport.app` with `main` on the apex and on `www`. Amplify issues an ACM certificate (us-east-1) and shows a validation CNAME (`_xxxx.medicinesupport.app` → `_yyyy.acm-validations.aws`).
3. At name.com: add the ACM validation CNAME. Wait for the Amplify status to reach "Pending deployment" / certificate issued.
4. At name.com: replace the apex record. Remove the apex CNAME/ALIAS to `appwrite.network` and add an **ANAME/ALIAS** for `@` → the CloudFront domain Amplify shows (`dxxxx.cloudfront.net`); name.com supports ANAME. Add `www` CNAME → the same CloudFront domain, or let Amplify redirect www → apex. **Do not touch** `appwrite.medicinesupport.app`.
5. CAA: if a CAA record remains, add `0 issue "amazon.com"` (plus `amazontrust.com` / `awstrust.com` / `amazonaws.com`) before step 2, or the certificate cannot be issued.
6. Verify: `https://medicinesupport.app` and `www` serve the Amplify build (check a known asset hash); catalog search hits execute-api; login still works against `appwrite.medicinesupport.app`; ads load.
7. Rollback: point the apex back to `appwrite.network`. The Appwrite Site stays deployed and untouched for 1–2 weeks.
Optional: `api.medicinesupport.app` as an API Gateway custom domain (ACM cert + CNAME) so the client doesn't hard-code the execute-api ID. Add it to CORS first.

## Android app
Not switched. It keeps reading Appwrite (or its bundled local catalog) until a release built with `VITE_CATALOG_API_ENDPOINT` ships through Play. Plan that release separately; old versions keep working because Appwrite stays up.

## Decisions needed from the user
1. D-A: approve the freeze + one-way Appwrite→RDS sync (or choose dual-write / early Phase 2).
2. D-B: keep the offline catalog on in production (recommended).
3. D-D: GitHub Actions OIDC deploy (recommended) vs Amplify Git-connected CI. Approve creating the IAM OIDC role, then deleting the eu-central-1 temp bucket.
4. D-E: which DNS host is authoritative (name.com recommended), plus a cut-over date/time window.
5. Whether to add `api.medicinesupport.app` before cut-over.

## Status update (2026-10-07, ~16:55 Cairo) — the user approved the recommended options
- D-A done: `meds-hub-catalog-sync` (Lambda outside the VPC, reads Appwrite anonymously with GET only) runs every 15 min (EventBridge rule `meds-hub-catalog-sync-15m`) and hands batches to `meds-hub-catalog-loader`. The loader writes as the IAM-auth role `catalog_sync`, so no secret and no Secrets Manager endpoint are needed. The hard-delete reconcile runs daily after 03:00 UTC.
- D-B: offline catalog stays ON (the `deploy-amplify.yml` workflow leaves `VITE_LOCAL_CATALOG_ENABLED` unset).
- D-C/D-D done: `.github/workflows/deploy-amplify.yml` + IAM role `meds-hub-gh-amplify-deploy` (GitHub OIDC). It deploys production settings to `meds-hub-web` `main` (https://main.d3lqo1ub8r4z29.amplifyapp.com). No domain attached. The eu-central-1 temp bucket is deleted.
- After merge: set the `ExtraRef` parameter of stack `meds-hub-gh-deploy` to `refs/heads/main`, so the aws/phase1 ref can no longer deploy.
- D-E: NS consolidation instructions are in `DNS-CONSOLIDATION.md`. Not executed.


---

# Phase 2 cut-over and rollback (Appwrite remaining surface → AWS)

Prepared 2026-12-04. **Documentation only.** Nothing in this section has been executed, merged, or deployed. This is an extension of the Phase 1 plan above, not a replacement. Phase 1 catalog infrastructure stays as-is.

**Hard rules (owner-set, still in force):**

- The owner (Mena) approves every PR, every deploy, and every DNS step. PRs stay Draft until he says otherwise. Never merge without that approval.
- No DNS change in this plan without owner approval. Phase 1 section D-E and `DNS-CONSOLIDATION.md` remain instructions only and are not scheduled here.
- No Appwrite plan or cap changes. The owner will not pay for Appwrite Pro. Do not alter Appwrite Functions.
- No new paid AWS resources. No NAT gateway. Stay on the existing design: Lambda free-tier envelope, RDS `db.t3.micro`, S3, credit on account `243894880675` (us-east-1) only.
- Build now; copy data only after the Appwrite read cap unlocks. Do not invent current row or file counts. Unknown figures are **TBD** until the post-unlock count phase.

Sibling Draft PRs (same wave; refer to them by branch name; file layouts may still change):

| Branch | What it is for |
|---|---|
| `aws/loader-v2` | Generic paged, resumable exporter for all collections. Writes gzip chunks to S3 `meds-hub-storage-243894880675-us-east-1`, then loads RDS. Count phase first, then export. Per-collection counts and a checksum file. |
| `aws/schema-extractor` | Derive collection attributes from the repo so RDS DDL can be written before 27 Dec. |
| `aws/phase2-api` | Lambda + HTTP API for writes and non-catalog reads (Rx, profiles, contributions), RDS DDL, per-module `VITE_*_BACKEND=appwrite\|aws` toggles, and an auth plan (Cognito free tier vs keep Appwrite Auth). |
| `aws/storage-s3` | S3 presigned URLs, `VITE_STORAGE_BACKEND` toggle, and a file-migration step. |

Older Draft PRs `#279` (`aws/phase2`) and `#283` (`aws/phase2-writers`) are prior October work. They are not merged by this plan. Use them as background only; this wave is the path forward unless the owner says otherwise.

## 2.1 Current state (as of 2026-12-04)

Already on AWS (Phase 1, account `243894880675`, us-east-1):

- RDS Postgres (`meds-hub-catalog-pg`, `db.t3.micro`, private VPC, no NAT).
- Catalog API Lambda + HTTP API (`https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com`).
- Catalog loader and a one-way Appwrite → RDS sync for **10 catalog tables**.
- The 15-minute EventBridge rule `meds-hub-catalog-sync-15m` is **disabled until 27 Dec 2026, 02:00 Cairo**, so it cannot spend more Appwrite reads while the cap is exhausted.
- Amplify app `meds-hub-web` via GitHub OIDC. Test URLs exist (`main.d3lqo1ub8r4z29.amplifyapp.com`, `aws-phase1.d3lqo1ub8r4z29.amplifyapp.com`). **No production domain is attached.**
- S3 bucket `meds-hub-storage-243894880675-us-east-1` was created in the October Phase 2 work. Do not assume a current object inventory; listing was not always possible from the build box.

Still fully on Appwrite (project `6a54ac3a00272c02d6e0`, fra):

- Auth / sessions.
- Rx, Teams, Storage.
- All writes (including catalog writes: admin edits and the Appwrite Functions that mutate catalog rows).
- Push / Messaging.
- Appwrite Functions (this plan does not touch them).
- Production web hosting for `medicinesupport.app` (DNS still points at Appwrite; see Phase 1 “Current state” and D-E).
- The Android app, until a separately planned Play release. This plan does not ship to any app store.

The live collection list and current row counts are **unknown** until the Appwrite console and read API unlock. A 2026-10-05 read-only inventory is a historical snapshot only (then: 31 tables + `professional_records`; catalog examples included `medicines` 85,896, `company_profiles` 4,971, `platform_taxonomy` 6,053). Those numbers must not be used as current totals. Collections added since then (for example B2B / careers / other app data) will be discovered by `aws/schema-extractor` and confirmed by the count phase. All current counts stay **TBD**.

`appwrite.medicinesupport.app` (CNAME to `fra.cloud.appwrite.io`) must keep working for as long as Auth, Functions, or any un-flipped module still use Appwrite.

## 2.2 Timeline

Times below use **Africa/Cairo** as the lock clock (the cap was given in Cairo time). On 27 Dec 2026 Egypt is on standard time (UTC+2), so **27 Dec 2026, 02:00 Cairo = 27 Dec 2026, 00:00 UTC = 26 Dec 2026, 19:00 America/New_York**.

### A. Now until 27 Dec 2026, 02:00 Cairo — build only, no Appwrite reads

- Keep all PRs in this wave as Draft. The owner approves each one. Nothing is merged or deployed unless he says so.
- Run `aws/schema-extractor` against the repo and draft RDS DDL for non-catalog collections **before** unlock, so load is not blocked on schema work after 27 Dec.
- Review `aws/loader-v2`, `aws/phase2-api`, and `aws/storage-s3` (code, toggles, checksum format, migration steps). Exact file names live in those PRs.
- Record the [auth decision](#25-auth-decision-gate) (or explicitly defer it). Do not migrate users before that decision.
- Complete the [pre-flight checklist](#23-pre-flight-checklist) items that do not need Appwrite reads (RDS snapshot, storage headroom, credit check by the owner, staging Amplify plan).
- Do **not** re-enable the 15-minute sync rule.
- Do **not** run the exporter, a live count, or any other Appwrite database read.
- Do **not** change DNS, the Appwrite plan or cap, Appwrite Functions, or production hosting.
- Do **not** add a NAT gateway, a public RDS endpoint, or any other new paid AWS resource.

### B. From 27 Dec 2026, 02:00 Cairo — copy, verify, then flip (each step needs owner approval)

The requested sequence is: re-enable the sync rule, loader v2 count phase, export, load, verify counts and checksums, storage migration, then flip the `VITE` toggles module by module in a staging Amplify build.

**Recommended refinement (owner can override):** run the loader v2 **count phase before** re-enabling the 15-minute sync. The count is the cheapest way to learn per-collection sizes and whether the reset cap can cover export + a resumed sync. Re-enabling sync first would start spending reads before that budget is known. Section 2.4 writes the sequence with this refinement, and marks the original order as an alternative the owner may choose.

No production DNS work is included in window B.

## 2.3 Pre-flight checklist

Complete as much as possible before 27 Dec. Items that need a live Appwrite read wait until after unlock and owner approval.

- [ ] **Read budget (after unlock only).** Confirm that Appwrite database reads are accepted again. Then run the loader v2 count phase (one count per collection, no full export). Record the Education-plan remaining read (and write) quota as shown in the Console that day. Estimate reads for: export of every in-scope collection, any id-reconcile, and a resumed 15-minute catalog sync. **Stop** if the estimate would exhaust the cycle again. Do not start the export until the owner accepts the estimate. Current remaining quota is **TBD**.
- [ ] **RDS free-tier and capacity.** Existing instance is `db.t3.micro`, single-AZ, 20 GB gp3 (see Phase 1 README). Published AWS Free Tier envelopes to check against the account (do not assume this account still qualifies; the owner confirms in the billing console):
  - RDS: 750 hours/month of `db.t3.micro` Single-AZ, 20 GB general-purpose storage, 20 GB backup (12-month trial on eligible accounts).
  - Lambda: 1 million requests and 400,000 GB-seconds per month (always-free envelope).
  - S3 and API Gateway HTTP APIs also have published 12-month trial envelopes on eligible accounts.
  - The Phase 1 RDS instance is already running, so it already consumes that envelope or credits. Remaining eligibility, current RDS used space, and headroom for the full (TBD) load are **TBD** and must be checked, not guessed. 20 GB must fit the current catalog plus the post-27 Dec load, with room for indexes and the RDS snapshot.
- [ ] **Credit balance (owner only).** The owner checks AWS credits and the current bill for account `243894880675` in us-east-1. Work stays inside credit. No NAT gateway. No new paid SKU. If credit cannot cover the existing `t3.micro` after any free-tier expiry, stop and the owner decides.
- [ ] **Backups.** Take a manual RDS snapshot of `meds-hub-catalog-pg` before any Phase 2 load (and again immediately before a module flip). Confirm automated backups are on and that snapshot retention fits the 20 GB backup envelope if the account is still on the trial. Keep S3 versioning on the storage bucket. Do not delete Appwrite data as a “cleanup” step; Appwrite remains the rollback source until a module has been flipped and then successfully reconciled the other way. Record the snapshot id in the change log when the step is actually run.
- [ ] Sibling PRs reviewed. DDL from `aws/schema-extractor` is ready to apply (apply itself is a later, approved step).
- [ ] Staging Amplify plan: a non-production Amplify branch/build whose per-module toggles **default to `appwrite`**, so a build cannot silently switch production.
- [ ] Auth decision recorded, or explicitly deferred, with the consequences in §2.5.
- [ ] No DNS change is on the calendar for this window unless the owner has approved one in writing.

## 2.4 Order of operations (after 27 Dec 2026, 02:00 Cairo)

Every step below needs an explicit owner go-ahead before it runs. If a step fails its verify, stop; do not continue down the list.

1. **Confirm unlock.** Owner (or an approved read-only check) confirms Appwrite reads succeed again and notes the remaining quota.
2. **Loader v2 count phase** (`aws/loader-v2`). Per-collection counts only. Produce the count/checksum planning file. Decide in-scope collections (export all discovered collections unless the owner excludes some). Estimate the read cost of the full export and of re-enabling catalog sync. Owner accepts or adjusts the budget.
3. **Re-enable the catalog sync rule** `meds-hub-catalog-sync-15m` only if the budget in step 2 allows it. This catches up the existing 10 catalog tables from the disable window. If the budget is tight, keep the rule disabled and include those 10 tables in the one-shot loader v2 export instead. (If the owner prefers the originally requested order — re-enable sync *before* the count phase — do that only after accepting the risk of uncounted sync reads.)
4. **Export.** Loader v2, paged and resumable, honouring 429 with backoff. Write gzip chunks to `s3://meds-hub-storage-243894880675-us-east-1` (prefix as defined in `aws/loader-v2`). Do not re-scan from scratch after a 429; resume from the cursor.
5. **Load RDS.** Apply any approved Phase 2 DDL first (from `aws/schema-extractor` / `aws/phase2-api`). Then load the chunks. Idempotent upserts. Do not drop the existing Phase 1 catalog data in order to load; use a documented load strategy from `aws/loader-v2`.
6. **Verify counts and checksums.** For each collection: Appwrite count (from step 2, plus a fresh count if drift is possible) vs RDS count vs export count. Compare the checksum file. Any mismatch is a stop. Record results; do not invent them in advance.
7. **Storage migration** (`aws/storage-s3`). Count Appwrite files first (current file counts are **TBD**; a 2026-10-11 snapshot had 0 files in the non-Rx bucket and 2 in `prescription-images`). Copy with checksums. Rx files are health data (Egypt PDPL). They need the Rx ownership model and a distinct encryption setup described in `aws/storage-s3`; do not mix them into a public or non-Rx prefix. Historical Phase 2 notes already required a separate owner approval before copying Rx objects — that approval is still required.
8. **Staging toggle flips, one module at a time.** In a **staging Amplify build only** (an `*.amplifyapp.com` URL, not `medicinesupport.app`), flip the relevant `VITE_*` toggle from `appwrite` to `aws`, redeploy staging, and run that module’s go/no-go list (§2.7). Default remains `appwrite` for every module that has not been explicitly approved. Suggested module order (owner may change it):
   1. Catalog reads (already supported by `VITE_CATALOG_API_ENDPOINT`; confirm still healthy after the post-27 Dec sync/load).
   2. Profiles (non-Rx).
   3. Contributions.
   4. Storage non-Rx, if any objects exist.
   5. Rx reads/writes and Rx files — last, and only after auth, RLS, and storage go/no-go pass.
9. **Production module flip** is a separate owner decision after staging passes. It is a new build of whichever host currently serves users (today: the Appwrite Site), with the approved toggles, **or** a later DNS cut-over to Amplify under Phase 1 D-E. Neither happens in this plan automatically. An Appwrite Site deploy can also hit plan deploy/build caps; check remaining quota before that deploy.
10. **Do not change DNS** in this sequence.

Catalog **writes** stay on Appwrite until a later, separately approved writers cut-over. This plan does not port or disable Appwrite Functions (`drugeye-refresh`, `eda-tariff-sync`, `rankDrugs`, `detectCatalogQuality`, `processContribution`, and the others). Until then, Appwrite remains the catalog writer and the one-way sync (or loader v2 refresh) keeps RDS current.

## 2.5 Auth decision gate

`aws/phase2-api` will propose **Cognito (free-tier envelope) vs keeping Appwrite Auth for now**. This plan does not pre-empt that proposal. The owner decides before any auth migration or any module that cannot verify a session without the chosen issuer.

| Option | What it means for cut-over | Rollback |
|---|---|---|
| **Keep Appwrite Auth (lower risk for this window)** | Sessions, login, OAuth, and user IDs stay on Appwrite. `appwrite.medicinesupport.app` must keep working. Phase 2 APIs verify the Appwrite JWT and use the existing Appwrite user id as the row owner. Modules can flip data-plane toggles without moving accounts. | Auth rollback is a no-op: Auth never left Appwrite. |
| **Move to Cognito** | A separate, scheduled migration: user export, password or IdP cut-over (Google sign-in was used historically), id mapping (`custom:legacy_id` or equivalent), client env changes, and a forced re-login. This is not a silent `VITE_*_BACKEND` flip. Free-tier eligibility and the 50,000 MAU envelope must be checked by the owner; they are not assumed. | Harder. Users who already signed in to Cognito, and any rows keyed only by a Cognito sub, must be mapped back. Do not start this option without a written rollback rehearsal. |

**Gate:** no Auth cut-over, no Cognito user pool used in a production or staging-with-real-users build, and no deletion of Appwrite users, until the owner records the decision. The recommended default, if the owner wants the smallest rollback surface for the 27 Dec window, is to **keep Appwrite Auth for now** and treat Cognito as a later phase.

## 2.6 Writes freeze and dual-run

**Dual-run that is safe without DNS changes:** production users keep using the current Appwrite Site (toggles at their current values, catalog reads already optionally on AWS via `VITE_CATALOG_API_ENDPOINT` only if that production build already set it). Staging Amplify runs the same code with one module’s toggle set to `aws`. Compare behaviour. Production is untouched.

**Do not dual-write** (client or API writing the same record to Appwrite and RDS) unless the owner later asks for it. Partial failure drifts the two stores, and the Phase 1 plan already rejected dual-write for catalog for that reason.

**Per-module writes freeze (recommended when flipping a module that will start writing to AWS):**

1. Announce a short freeze for that module only (maintenance flag or disable the client write UI). Default off until approved.
2. Drain in-flight requests.
3. Run an incremental export + load for that module (loader v2 resume / “since watermark”).
4. Re-verify counts and checksums.
5. Record a **cut-over watermark** (UTC timestamp and last id/cursor) in the change log.
6. Flip **read and write together** for that module on the staging build (then, only after go/no-go and owner approval, on the production build).
7. Unfreeze writes, now landing on AWS.

If a freeze is skipped, new Appwrite writes during the export/load window will be missing from RDS; rollback and verify both get harder. Catalog is the exception: Appwrite stays the writer, so a freeze is only needed for a later writers cut-over, which is out of scope here.

After a module is flipped, stop writing that module to Appwrite from the flipped client/API. One-way Appwrite → RDS sync for that module should be turned off (or it will overwrite newer RDS rows). That sync change is part of the same approved flip, not a silent follow-on.

## 2.7 Per-module go / no-go

A module may flip on staging only when **all** of the following are true. A production flip needs the same list plus an explicit owner approval.

- Count phase and load verify for that module’s collections (or file set) passed: Appwrite count, export count, and RDS/S3 count match, and checksums match. Counts are the figures from the post-27 Dec run, not historical snapshots.
- RDS DDL / policies for that module are applied and the Phase 2 API (or storage presign path) answers on the staging endpoint.
- The toggle defaults to `appwrite` and the staging build sets only this module to `aws`.
- Staging smoke for the module’s critical flows passes, with console and network evidence. Examples (adapt to the PR’s actual routes; do not treat this as a passed result):
  - **Catalog:** search and a known detail page; compare with Appwrite or with the already-serving catalog API.
  - **Profiles:** read and update the signed-in user’s profile.
  - **Contributions:** submit and list the contributor’s own items.
  - **Storage:** upload, presigned GET, and (for Rx) a rejected GET as a non-owner.
  - **Rx:** list the owner’s prescriptions; a non-owner cannot read them; a write lands in RDS only after the flip.
- Auth mode is compatible (§2.5). If Appwrite Auth is kept, the AWS API accepted a real Appwrite session on staging.
- Rollback for this module was rehearsed once on staging: flip the toggle back to `appwrite`, redeploy staging, and confirm the app serves Appwrite again (§2.8).
- No new paid AWS resource was introduced. No NAT. No DNS change.
- Appwrite Functions were not modified.
- The owner approves the flip.

No-go (stop, leave the toggle on `appwrite`): checksum or count mismatch; auth failures; RLS / ownership leak; 429s or unexpected paid-SKU usage; any DNS or Function change sneaking into the step; missing watermark; or the owner withholds approval.

## 2.8 Rollback per module

Rollback of a module is first a **toggle flip**, not a data delete.

1. Set that module’s `VITE_*_BACKEND` (or `VITE_STORAGE_BACKEND`, or `VITE_CATALOG_API_ENDPOINT` unset for catalog-API rollback) back to `appwrite`.
2. Redeploy the same host that was serving the flipped build (staging Amplify, and production only if a production build had been flipped). Owner approves the redeploy.
3. Confirm traffic for that module hits Appwrite again (network evidence).
4. Leave AWS rows and S3 objects in place. They are the backup and the source for reconciliation. Do not drop tables or empty the bucket as part of rollback.

**Data written to AWS during the flipped window** will not be on Appwrite and must be reconciled if those writes should survive the rollback:

- Using the cut-over watermark from §2.6, export RDS rows (and S3 objects) with `created` / `updated` at or after the watermark, plus any ids issued only on AWS.
- Upsert those rows back to the Appwrite collection, preserving document ids where the loader kept them. Copy new S3 objects back to the Appwrite bucket, preserving file ids if the migration tool can; otherwise record the id map.
- This reconciliation **spends Appwrite writes** (and some reads). Check the remaining write quota before it runs. If the quota is too small, stop and the owner decides (delay rollback, extend AWS serving, or accept data loss — this plan does not choose data loss).
- Conflict rule if the freeze was incomplete and the same id also changed on Appwrite during the window: **stop and ask the owner**. Do not silently overwrite. If the freeze was held, AWS-window writes are the new data and should be copied to Appwrite as-is.
- Only after reconciliation verifies (counts + spot checks) is that module considered safely back on Appwrite.
- If catalog reads are rolled back but catalog writes never left Appwrite, no write reconciliation is needed; at most, turn the Appwrite → RDS sync back to a safe state (disabled if reads must be conserved).

## 2.9 Full rollback

Use this if several modules must revert, or if the whole Phase 2 experiment is called off.

1. Set every Phase 2 toggle back to `appwrite` (`VITE_*_BACKEND`, `VITE_STORAGE_BACKEND`; unset or revert `VITE_CATALOG_API_ENDPOINT` only if catalog-API rollback is also wanted).
2. Redeploy staging, and production if a production build had been flipped. Owner approves each deploy.
3. Reconcile each flipped module’s AWS-window writes back to Appwrite, as in §2.8, in reverse module order (Rx first if it was flipped, then storage, contributions, profiles).
4. Disable the 15-minute sync rule again if Appwrite reads must be conserved.
5. Keep RDS snapshots, RDS data, S3 objects, and checksum files. No resource teardown in this plan.
6. Leave Appwrite Functions, Auth, Teams, Push, and the Appwrite Site as they were.
7. **DNS:** if, and only if, the owner had separately approved and executed a DNS change, roll it back using Phase 1 D-E (point the apex back at `appwrite.network`) and/or `DNS-CONSOLIDATION.md`. If DNS was never changed — the expected state under this plan — full rollback does not touch DNS. Production users who were still on the Appwrite Site with `appwrite` toggles are already on the safe path.

Because production DNS is not changed in this plan, the cheapest full rollback, **as long as no production build with AWS toggles was deployed**, is: stop using the staging Amplify URL and leave `medicinesupport.app` alone.

## 2.10 What stays on Appwrite

Until a later, separately approved phase, the following stay on Appwrite even after a successful Phase 2 data cut-over:

- Auth and sessions, unless the owner has approved a Cognito migration (§2.5).
- Teams (until a Teams port exists and is approved).
- Push / Messaging / FCM token delivery (`sendPush` and related).
- **All Appwrite Functions.** This plan does not port, disable, or edit them. Catalog writers therefore stay on Appwrite.
- Appwrite Sites as the production host for `medicinesupport.app`, and the `appwrite.medicinesupport.app` API domain.
- Any module whose toggle is still `appwrite`.
- The Android / Play app, until a later release the owner approves. No store publish in this plan.
- Appwrite itself as the rollback source for any module that has not been reconciled away.

## 2.11 Who approves what

| Action | Who must approve | In this plan? |
|---|---|---|
| Merge any PR | Owner (Mena) only | No merge is scheduled. PRs stay Draft. |
| Apply RDS DDL, enable a Lambda, or deploy a stack update | Owner | Only after the matching PR is approved. |
| Re-enable `meds-hub-catalog-sync-15m` | Owner | After unlock, and after the read-budget decision. |
| Run count / export / load / storage migration | Owner | After unlock. |
| Staging Amplify deploy and per-module toggle flip | Owner | Yes, this is the intended prove-out path. |
| Production deploy (Appwrite Site or Amplify) with a toggle set to `aws` | Owner | Separate decision after staging go/no-go. |
| Auth / Cognito migration | Owner | Gated by §2.5. |
| **Any DNS change** (NS set, apex, `www`, ACM validation, `api.medicinesupport.app`) | Owner | **No DNS change in this plan without owner approval.** Not scheduled here. |
| Appwrite plan, cap, or Function changes | Owner | Not permitted by this plan. |
| New paid AWS resource (including NAT) | Owner | Not permitted by this plan. |
| Play Console / store publish | Owner | Not permitted by this plan. |

## 2.12 Open questions for the owner

These are unresolved on purpose. The plan does not invent answers.

1. Accept the recommended order (count phase, then maybe re-enable sync) or insist on re-enabling the 15-minute rule before any count?
2. Auth: keep Appwrite Auth for this window, or start Cognito? (See the `aws/phase2-api` PR text once it is up.)
3. After staging passes, should a production flip be an Appwrite Site rebuild with toggles, or a later DNS cut-over to Amplify (Phase 1 D-E), or neither yet?
4. Which collections are in-scope for the first export (all discovered collections vs catalog + Rx + profiles + contributions only)? Current list and counts are TBD.
5. Approve Rx file copy to S3 (PDPL / separate key), or leave `prescription-images` on Appwrite until a later decision?
6. For module rollback, confirm the conflict rule: stop and ask if the same id changed on both sides; otherwise copy AWS-window writes back to Appwrite.
7. Please record the current AWS credit balance and whether account `243894880675` still has RDS/S3/API Gateway free-tier eligibility (owner check; do not share secrets in the PR).
8. Should older Draft PRs `#279` and `#283` be closed, left open as reference, or revived instead of parts of this wave?
9. Is a short user-facing writes freeze acceptable for Rx / contributions / profiles, and in what Cairo-time window?

## 2.13 Change log

| Date (America/New_York) | What |
|---|---|
| 2026-12-04 | Phase 2 section drafted on branch `aws/cutover-rollback-notes`. No steps executed. No DNS, merge, or deploy. |
