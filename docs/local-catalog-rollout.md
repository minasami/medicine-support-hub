# Local public medicine catalog

The public catalog can be downloaded once and searched on the device. Appwrite remains the source of truth for publishing and for accounts, private records, writes, and administration. This reduces database reads; static hosting bandwidth and export reads still cost resources.

## Activation gate

`VITE_LOCAL_CATALOG_ENABLED=true` enables the new path at build time. It is disabled by default. The existing bundled dataset contains only 2,000 medicines: do not enable production against that bootstrap. No production settings or billing changes are part of this change.

1. Run the existing **Refresh static-to-live ID map** workflow after merging, using its existing Appwrite server credentials. This performs one full export and publishes an allowlisted public snapshot plus a delta when smaller. Budget for a full catalog read; if access is already restricted, restore access before exporting. Never expose the API key in Vite variables.
2. Review the generated `apps/web/public/data/catalog/manifest.json`, export count, public row count, canonical IDs, and representative Arabic/English/barcode searches. Hidden, merged, and unpublished rows are excluded. Investigate unexpected count drops before distributing the files. Confirm that description/image fields are approved for public redistribution.
3. Deploy the catalog assets before, or atomically with, their manifest. The workflow commits files with `[skip ci]`; a commit alone is not a verified publication. Trigger the normal site deployment explicitly and verify the live manifest and referenced assets. Serve the manifest with revalidation and immutable versioned assets with long-lived caching.
4. Enable `VITE_LOCAL_CATALOG_ENABLED=true` in a preview build containing the full snapshot. For native packaged apps, set `VITE_CATALOG_MANIFEST_URL` to the HTTPS public catalog manifest and allow the app origin through CORS. Otherwise native apps can only discover their bundled version. All referenced assets must share the manifest origin.
5. Check encyclopedia search, filters, pagination, SKU matching, and barcode lookup. On these catalog paths, verify zero Appwrite medicine reads even for empty searches. Reload with the network unavailable after the first download; then publish a test update with a withdrawal and verify removal. Confirm that sign-in and private workflows still use cloud permissions.
6. Enable and deploy production after those checks. Compare database reads per active user before/after, download bandwidth, export costs, search failures, and catalog age. Roll back by rebuilding with the flag false; this restores the existing cloud-backed paths.

## Update behavior and scope

The client shares concurrent loads and persists a complete version in IndexedDB. It checks for updates at most every six hours while in use, also on foreground/online events. SHA-256 verification and a single storage transaction prevent partial replacement. A delta applies only to its exact base version; otherwise the client downloads a full snapshot. Withdrawals use deleted-ID tombstones. Failed updates retain the last usable version. Devices without persistent storage work in memory and may download again on a later visit.

The existing workflow publishes weekly and can be run manually. Therefore the six-hour check is not a six-hour data freshness guarantee: normal data can be a week old, and offline devices retain older versions. Publish urgent corrections immediately. The encyclopedia displays the export date and labels prices as estimates. This catalog is not a source of real-time stock or clinical decisions.

The implementation covers encyclopedia pages, public canonical-ID lookup, the shared public search RPC adapter, SKU catalog indexing, taxonomy medicine enrichment, and the fast medicine helpers. Barcode medicine matching is local; its existing external product fallback remains. Company searches, other RPCs, taxonomy option lists, prescription companion aggregates, administration, and private/transactional data can still use cloud reads. This is not a full offline application shell: first installation and loading the web application itself still depend on existing hosting/offline-shell behavior.

`pnpm run catalog:publish` creates a bootstrap only when no manifest exists and preserves an existing publication after checksum validation. Explicit publication uses:

```sh
node scripts/publish-local-catalog.mjs scripts/reports/appwrite-medicines-export.json apps/web/public/data/catalog live_db
```

Keep the current snapshot and delta available; retain previous immutable assets through the deployment/cache overlap window. Old artifacts are not automatically pruned. A client older than the delta base uses the latest full snapshot.

## Verification

`pnpm run test:local-catalog` checks public-field filtering, duplicate IDs, delta withdrawals, checksum construction, invalid rows, and shared/offline memory loads. Run the repository Quality workflow for the full typecheck and production build. Browser/device smoke tests from step 5 remain a deployment gate.
