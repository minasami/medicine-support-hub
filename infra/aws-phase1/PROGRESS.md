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

## 2026-10-07 round 5 (parallel search probes + brotli catalog parts)
- medicines-appwrite-page.ts:
  - Fallback probes are now speculative and memoized: primary attrs, multi-token and variants, at most 3 in flight.
  - The decision logic and merge order are unchanged.
  - Equivalence test (old c1f8f4c vs new, 30 terms EN/AR, page 1 and page 2) against the live AWS API: 30/30 identical. The test was ad hoc, not committed.
- Typing latency on aws-phase1, from the last key to the last response (ms). The tool's "count" is every catalog/API request it saw, so some page requests are included:
  - Before: بانادول 2300/873 (12 requests); كونجستال 1651/982 (16); panadol 161/190 (5).
  - After: بانادول 416–932 (17); كونجستال 431–663 (17); panadol 152–248 (9).
- API keep-warm: 3 EventBridge targets with holdMs 400, so 3 environments stay warm. Free tier.
  - Without this, the parallel probes caused ~15 cold starts in 20 min; after it, 2 cold starts in 10 min.
- Catalog: the deploy workflow writes brotli q11 `<part>.br` copies. The app (VITE_CATALOG_BROTLI_PARTS=true) decodes them natively or with brotli-dec-wasm (208 KB raw / 92 KB over the wire), checks the same signed sha256, and falls back to the plain parts.
  - Amplify custom headers cannot set Content-Encoding (read-only), so that approach was rejected. A commit that would have shipped compressed bytes under the .json names was cancelled before deploy; nothing broken was served.
  - Amplify SPA rewrite rule: added `wasm|br` to the excluded extensions (update-app).
  - Bytes per first visit: 5.99 MB (CloudFront br) → 2.74 MB + 0.09 MB wasm.
  - Time-to-cards from the box: 6.6–8.4 s before, 7.2–9.8 s after. No change here; the box bandwidth is high, and the time goes to page boot (manifest at ~3.5–4 s) plus verify/parse/IndexedDB (~3 s).
  - The smaller download should help slow mobile networks, but that is not measured.
- Parity: 47/48 + 1 EXT. Plain-part fallback was verified when .br was unavailable (it served HTML before the rule fix).

## 2026-10-07 round 6: throttled first visit + startup
- Harness:
  - /tmp/pw/throttle-proxy.mjs is a CONNECT proxy emulating DevTools "Slow 4G" (which used to be called "Fast 3G"): 1.6 Mbps down, 750 kbps up, 150 ms RTT, shared link.
  - /tmp/pw/firstvisit.mjs records first cards, the manifest request time, when the parts finish, and when the catalog is stored (IndexedDB `checked` key).
  - Plain mode aborts the .br requests, so the app falls back to the plain parts.
- Baseline on the deployed build e97a8ad, /medicines on main:
  - Slow 4G, plain parts: first cards 58.1 / 60.3 s; manifest requested at 12.0 / 16.1 s; 6.01 MB.
  - Slow 4G, brotli parts: first cards 37.6 / 36.2 s; manifest requested at 12.9 s; 2.83 MB.
  - Unthrottled: plain 7.5 s, brotli 7.3 s. In every run, first cards waited for the full catalog to be stored.
- Cause: fetchMedicinesPage and fetchMedicineByCanonicalId block on `isLocalCatalogReadyInWorker()`, which waits for the whole first download, verify and store. The worker also starts only when the page mounts.
- Changes (commits 7e…, see git log):
  - Catalog worker: a non-blocking `status` op. On AWS builds (VITE_CATALOG_API_ENDPOINT set), when the catalog isn't loaded yet:
    - the first page and the detail lookup answer from the AWS API with an explicit read (listCatalogDocumentsFromCloud);
    - cloud cursors stay on the cloud path, so a listing never mixes sources.
  - Local cursors, offset paging and everything after the catalog is ready are unchanged.
  - Appwrite-backed builds keep the original blocking rule, so there are no new Appwrite reads.
  - main.tsx starts the catalog worker before React renders on /medicines and /encyclopedia routes.
  - Checksum and signature checks are untouched.
- Harness bug found and fixed: waitForFunction with an async predicate resolves immediately, so the earlier "catalogStoredMs" values were invalid. The first-cards numbers were valid, because cards waited for the catalog.
- After (deployed build, /medicines on main):
  - Slow 4G:
    - First cards: 12.3 / 14.7 s (brotli) and 12.9 / 13.3 s (plain).
    - Catalog stored, brotli: 35.2 / 37.7 s.
    - Catalog stored, plain: not done within 240 s in 2 of 2 runs. The existing 45 s per-part fetch timeout trips when 5 × 1.2 MB parts share 1.6 Mbps together with API traffic.
  - Unthrottled: first cards 2.6–3.2 s; catalog stored 5.6–6.1 s (brotli) and 6.0 s (plain).
  - The manifest request is now at 7.5–10.8 s on Slow 4G (was 12.0–16.1 s) and 2.0–2.5 s unthrottled.
- Parity 47/48 + 1 EXT; smoke test passes on main and aws-phase1.
- Not done: splitting the main bundle (index chunk 1.08 MB raw). On Slow 4G, most of the ~8–10 s before the manifest is JS download.

## 2026-10-07 round 7: bundle split + route preload
- Baseline on the deployed build 699bdc3, /medicines on main, brotli parts:
  - Slow 4G: manifest requested at 9.5 / 10.5 s; first cards 13.6 / 14.3 s. A third run was a 48 s network outlier and is excluded.
  - Unthrottled: manifest 1.98–2.32 s; first cards 2.46–2.83 s.
- Entry chunk analysis (source-map-explorer): 1,075,782 B raw / 246.9 kB gzip.
  - 347 KB of it is src/data/egyptian-medicines-dataset.json, statically imported by patient-auth.tsx (and mis-attributed to native-oauth.ts in the sourcemap).
  - Next largest: react-dom 174 KB, appwrite 51 KB, patient-auth 30 KB, vaul 30 KB, query-core 28 KB, tailwind-merge 27 KB, pwa-experience 19 KB, baby-formulas-data 17 KB.
- Changes (commits 23fcf0c, 078a2b6):
  - patient-auth.tsx: the dataset JSON is no longer statically imported. Its local-fallback paths (all in tryAppwriteFetch) now load the dataset on demand: /data copy first, bundled chunk if that fails. This is the same precedence as before, when the /data copy fetched at startup replaced the bundled one. Facets still come from the bundled copy.
  - The startup fetch of /data/egyptian-medicines-dataset.json (88 KB br) is gone.
  - layout.tsx:
    - lazy chunks for PwaExperience, PlatformFieldStandardizer, NativeFirstRunTip and FloatingFounderContact;
    - PWA/first-run/founder widgets mount after window load + idle.
  - global-medicine-search: the baby-formula fallback list is loaded on demand.
  - vite.config.ts: a routeModulePreload plugin. An inline script, first in <head> (after the stylesheet it waited for the CSS), adds modulepreload links for the /medicines and /medicines/:id chunks and their imports, so they download alongside the entry chunk.
- Entry chunk: 1,075,782 B (246.9 kB gzip) → 610,700 B (190.2 kB gzip); 182 kB br over the wire.
- After (deployed 078a2b6, /medicines on main, brotli parts):
  - Slow 4G: manifest 6.6–8.2 s (was 9.5–10.5); first cards 8.2–9.8 s (was 13.6–14.3); catalog stored 35.1–36.5 s.
  - Unthrottled: manifest 2.03–2.27 s (was 1.98–2.32); first cards 2.47–2.78 s (was 2.46–2.83). No change; it isn't size-bound.
- Checks:
  - Typecheck OK. CI tests all pass: collection-results/counter 7, ad-placement 2, account-deletion 13 + rx-isolation 33, eptts 1, recent-searches 2, local-catalog 77. i18n audit OK. pnpm run build OK.
  - Parity 47/48 + 1 EXT. Smoke test passes on main and aws-phase1.
  - Page check (/, /medicines, /companies, /baby-formulas, /account) on main: same text length as the previous build, no page errors.
- Not changed (needs a decision): Google Tag Manager (gtm.js, 119 KB) loads from index.html at startup and competes for bandwidth on slow links.

## 2026-10-08 round 8: delayed Google Tag Manager
- The published GTM container GTM-WLV5JX7C (gtm.js, 338 KB raw / ~119 KB transferred) has no tags, triggers or consent settings ("tags":[]). The web app itself has no other gtag/consent/ads code; AdMob is in the Android app only.
  - So there are no outgoing tag hits to check. "Fires" here means the GTM runtime starts and processes dataLayer: the gtm.js/gtm.dom/gtm.load events, plus a probe event pushed at DOMContentLoaded.
- Real-browser check before the change (/tmp/pw/gtm.mjs, main):
  - gtm.js requested at 1100 ms (before DOMContentLoaded at 1749 ms).
  - google_tag_manager['GTM-WLV5JX7C'] present; dataLayer [gtm.js, msh_test_early, gtm.dom, gtm.load]; GTM's data model returns the early probe value.
- Baseline on the deployed build 17db21b, /medicines on main:
  - Slow 4G first cards 8.2–8.9 s (manifest 6.7–7.0 s).
  - Unthrottled first cards 2.5–3.3 s (manifest 1.9–2.0 s). One 15.9 s outlier was excluded and re-run.
- Change (commit 14e86f6, deployed):
  - index.html still creates dataLayer and pushes gtm.start/gtm.js at startup.
  - gtm.js is injected after window load: requestIdleCallback with a 2 s timeout, plus a 2 s setTimeout, plus a 10 s hard fallback if load never fires. Native-shell skip unchanged.
  - Nothing else references GTM in the repo.
- Real-browser check after (main, unthrottled):
  - gtm.js requested at 1979–2178 ms, after the load event at 1746–1948 ms.
  - google_tag_manager['GTM-WLV5JX7C'] present; dataLayer [gtm.js, msh_test_early, gtm.dom, gtm.load]; GTM's data model returns the probe pushed at DOMContentLoaded (before gtm.js loaded). So queued events are replayed.
  - Slow 4G: requested at 6.0 s, runtime ready at 29.7 s (it now downloads alongside the 2.8 MB catalog).
- First cards, same-build A/B (/tmp/pw/gtmab.mjs). The HTML is served from memory in both modes; "old" restores the previous snippet. Four pairs on Slow 4G, three unthrottled:
  - Slow 4G first cards: old 6.75–7.04 s, new 6.94–7.97 s. No improvement (new is equal or slightly slower).
  - Slow 4G GTM runtime ready: old 11.3–27.1 s (one run not ready within 60 s); new 27.7–30.3 s.
  - Unthrottled first cards: old 1.90–2.31 s, new 1.85–2.25 s. No difference.
  - Separate before/after runs on the deployed builds agree. Slow 4G: before 8.2–8.9 s, after 8.1–9.2 s. Unthrottled: before 2.5–3.3 s, after 2.39–2.64 s.
  - Likely reason: Chrome already loads the async third-party gtm.js at low priority behind the app's critical requests.
  - Recommendation: revert (it is a one-file change) unless delaying GTM is wanted for other reasons. Left deployed as approved, pending the user's call.
- Checks:
  - Typecheck OK. CI tests pass: 7, 2, 13 + 33, 1, 2, 77. i18n audit OK. Build OK.
  - Parity 47/48 + 1 EXT. Smoke test passes on main and aws-phase1. Page check on /, /medicines and /companies has no errors.

## 2026-10-11 13:50 Cairo: sync with main + Appwrite drift check
- main since the branch point 0e5b530 (2026-10-07 11:05 Cairo): 4 commits, all github-actions "Update catalog price snapshot" (apps/mcp-server/src/data/price-snapshot.json only). No merged PRs after the branch point. Merged into aws/phase1 with a merge commit (19ed68d), no force-push.
- PRs merged after the 10-05 07:23 export but before the branch point (so already in this branch): #271 (Rx pharmacy teams, client), #272 (submit-annotation 404 fix; pharmacies/user_trust provisioning read(any) only), #270 (Android R8). No schema, attribute or catalog-read changes.
- Live Appwrite (read-only, 2026-10-11 ~13:55 Cairo) vs dump/_tables.json: same 32 tables; **no column or index changes**. Only table permissions were tightened (2026-10-05 19:25–19:30 Cairo): pharmacies, user_trust, platform_taxonomy → read(any) only; catalog_quality_flags / catalog_admin_audit → writes limited to 2 admin users; drug_contributions → read(any)+create(users); fcm_tokens, user_watchlist, mcp_support_requests → create(users) only. The phase 1 API is read-only and exposes none of the tightened write paths; catalog_admin_audit isn't served. **No loader/sync/API/parity changes needed.**
- Functions: 17, all last deployed 2026-10-07 10:54 Cairo (delete-account 10-04); nothing new. Buckets unchanged (non-Rx 0 files, Rx 2).
- Local checks on the merged branch: typecheck OK; CI tests 7, 2, 13+33, 1, 2 pass; i18n audit OK; function syntax check OK; pnpm run build OK.
- AWS: `meds-hub` session still expired at 13:58 Cairo, so nothing deployed and phase 1 parity was not re-run.

## 2026-10-11 23:33 Cairo: redeploy after re-login
- `aws sts get-caller-identity --profile meds-hub` → root, 243894880675.
- Stack `meds-hub-catalog`: the deployed template is identical to phase1.yaml (only a trailing newline differs), so no stack update was needed. Sync and loader code SHA256 match the repo zips.
- The API code SHA (dTaq…, 10-07 19:06) didn't match the stale box zip, so I rebuilt it from the repo's api/ (`npm ci --omit=dev`) and pushed it with update-function-code at 23:34 Cairo (new SHA 1RHh9Ra5…). /health → `{"status":"pass","medicines":85896}`.
- Parity: 47/48 exact + 1 AWS extension, 0 failures (parity/parity-results.json). company_profiles is now 4,974 on both sides (was 4,971), so the 15-min sync is tracking Appwrite.
- Cutover smoke test: passes on main.d3lqo1ub8r4z29 and aws-phase1.d3lqo1ub8r4z29, and again on main after the phase 2 stack was added.
- Note: from the box, S3 data/bucket-config calls are denied ("no VPC endpoint policy allows…"); use Cloud Control/CloudFormation for read-back.
