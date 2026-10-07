# Phase 1 progress
- 15:50 Cairo: resumed. Parity last run 26/29 (12:47Z). Verifying state.
- 16:00: fixed InnoDB min-token-size prefix emulation in api/index.mjs (redeployed). Parity extended; see parity-results.json.
- 16:10: added stopword + Arabic-diacritic emulation; parity 35/36 exact + 1 identical error (36/36 behaviour match).
- 16:20: web: added apps/web/src/lib/catalog-endpoint.ts (VITE_CATALOG_API_ENDPOINT) for read-only catalog modules; API CORS switched to explicit origins + credentials.
- 16:30: branch aws-phase1 (BETA) created on meds-hub-web; deployed via euc1 temp bucket sourceUrl (box can't PUT to us-east-1 S3; artifacts bucket no longer exists).
- 16:45: aws-phase1 branch build verified in headless Chrome: EN+AR search served by execute-api (no Appwrite writes; non-GET Appwrite blocked during test). Next: commit + draft PR.
- 16:35: API: company_profiles.display_name search (AWS-only), MariaDB-like string ordering; parity 47/48 + 1 aws-extension. CORS + medicinesupport.app/www. platform-taxonomy reads -> CATALOG_ENDPOINT.
- 16:50: CUTOVER-PLAN.md written (not executed).
