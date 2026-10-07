# Phase 1 cut-over plan: public catalog + web on AWS (not executed)
Prepared 2026-10-07 ~16:45 Cairo. Nothing in this file has been done. Every step that changes DNS, production hosting, Appwrite, or billing needs the user's explicit go-ahead.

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
