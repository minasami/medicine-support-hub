# Phase 1 progress
- 15:50 Cairo: resumed. Parity last run 26/29 (12:47Z). Verifying state.
- 16:00: fixed InnoDB min-token-size prefix emulation in api/index.mjs (redeployed). Parity extended; see parity-results.json.
- 16:10: added stopword + Arabic-diacritic emulation; parity 35/36 exact + 1 identical error (36/36 behaviour match).
- 16:20: web: added apps/web/src/lib/catalog-endpoint.ts (VITE_CATALOG_API_ENDPOINT) for read-only catalog modules; API CORS switched to explicit origins + credentials.
- 16:30: branch aws-phase1 (BETA) created on meds-hub-web; deployed via euc1 temp bucket sourceUrl (box can't PUT to us-east-1 S3; artifacts bucket no longer exists).
- 16:45: aws-phase1 branch build verified in headless Chrome: EN+AR search served by execute-api (no Appwrite writes; non-GET Appwrite blocked during test). Next: commit + draft PR.
- 16:35: API: company_profiles.display_name search (AWS-only), MariaDB-like string ordering; parity 47/48 + 1 aws-extension. CORS + medicinesupport.app/www. platform-taxonomy reads -> CATALOG_ENDPOINT.
- 16:50: CUTOVER-PLAN.md written (not executed).
- 16:55: pushed 8487865, PR #274 body updated.
- 16:30: round 3 (sync job, OIDC deploy, prod main build, delete euc1 bucket, DNS doc).
- 17:00: sync Lambda added; loader->catalog_sync IAM auth. Secrets endpoint TEMPORARILY ENABLED for init_sync — must be disabled after (redeploy EnableSecretsEndpoint=false).
- 17:10: catalog_sync role created; Secrets endpoint disabled again.
- 17:20: sync verified (4999 changed-since-10-01 medicines re-pulled, 0 diffs; counts equal all 10 tables; 49-row sample identical); schedule ENABLED rate(15m).
- 17:50: OIDC deploy verified (run 37631238616, Amplify main job 2); euc1 temp bucket deleted (user-approved).
- 16:55 (box clock): DNS-CONSOLIDATION.md written (not executed). Note: earlier timestamps in this file after 16:05 were estimates; box clock is authoritative.
- 17:00 (box clock): PR #274 body updated; all round-3 items done.
- 17:56: round 4 (search perf) started.
- 18:00: Secrets endpoint TEMPORARILY ENABLED for search-index DDL; disable after.
- 18:11: migrations 002/003 applied (generated search cols + trgm, score order idx, canonical_id idx); Secrets endpoint disabled again.
- 18:20: API: \m/\M regex, response cache 60s, token cache, persistent pool, keep-warm rule 5m; memory stays 512 (1024 no gain).

## 2026-10-07 round 4 wrap-up
- Final parity: 47/48 exact + 1 aws-extension.
- Final bench, warm uncached: EN p50 51 / p95 206, AR p50 42 / p95 63 ms. Cached: EN 36/46, AR 37/52. Details in PERF.md.
- Added cutover-smoke.mjs (read-only). It passes 12/12 against main.d3lqo1ub8r4z29.amplifyapp.com.
