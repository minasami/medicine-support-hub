# Local public medicine catalog

The public catalog can be downloaded once and searched on the device. Appwrite remains the source of truth for publishing and for accounts, private records, writes, and administration. This reduces database reads; static hosting bandwidth and export reads still cost resources.

## Activation gate

`VITE_LOCAL_CATALOG_ENABLED=true` enables the new path at build time. It is disabled by default. The existing bundled dataset contains only 2,000 medicines: do not enable production against that bootstrap. No production settings or billing changes are part of this change.

### Go-live (27 Sep 2026, emergency)

Appwrite database reads returned HTTP 402 (`limit_databases_reads_exceeded`) until the billing cycle resets on 11 Oct 2026. No billing changes were made. To keep the public service working:

- The local catalog is **on by default**. Build with `VITE_LOCAL_CATALOG_ENABLED=false` to roll back.
- The committed catalog (`apps/web/public/data/catalog`) is signed with `msh-cat-ed25519-56500e1f7dd138d0`. It has 85,896 medicines from the 20 Sep 2026 export, enriched by `$id` from the same-day raw export (image, strength and company slug fields), split into 5 pieces of about 6.6 MB each.
  - **Caveat:** that export has no `is_hidden`, `merged_into_*` or `lifecycle_status` fields, so hidden, merged or withdrawn medicines cannot be excluded yet. Five exact duplicate pairs are known (same name, company, price and ingredient) and were kept so that no links break.
  - **Replace it with a fresh verified export after 11 Oct.**
- `appwrite-db-guard.ts` blocks Appwrite reads of `medicines`, `facets` and `company_profiles`. For other collections, the first 402 pauses cloud reads for 30 minutes and shows a bilingual notice. Sign-in uses the Account API, which is not a database read.
- Native apps use the catalog bundled in the app until `VITE_CATALOG_MANIFEST_URL` is set.

### Status (27 Sep 2026)

- The live catalog is about **86,000 medicines** (85,896 in the last available export, dated 20 Sep 2026), not about 5,000. A single snapshot file would be about 29 MB raw, which is above Cloudflare Workers' 25 MiB per-file asset limit.
- The snapshot is therefore **split into pieces**. A dry run on the 20 Sep export produced 5 pieces of about 5.5 MiB raw each (3.5 MB gzip in total), and reassembly matched the input exactly. That export is not committed and must not be published.
- **A fresh full export is required before activation.** The 20 Sep export predates the `lifecycle_status`, `is_hidden`, `merged_into_id` and `merged_into_canonical_id` fields, so the hidden/merged/withdrawn exclusions cannot be verified on it. The Appwrite project has exceeded its database read allowance for the billing cycle that ends on **11 Oct 2026**. Run the export after that date (no billing changes are planned), and check that the exported count equals the live public count.

### Split snapshot format (manifest schemaVersion 2)

`publish-local-catalog.mjs` drops empty fields (null or blank; readers treat a missing field as null) and splits the sorted rows into balanced, ordered pieces. Each piece is at most 8,000,000 bytes raw and is named `snapshot-<version>-NN-of-MM.json`. The manifest lists every piece with its own SHA-256, row count and byte size, plus `rowCount` and a SHA-256 of the reassembled snapshot. The client downloads every piece and verifies each checksum. It then checks the piece order, version and row count, and verifies the reassembled checksum before it stores anything. Delta files follow the same rules as before and are published only when they are smaller than the full snapshot and within the piece limit.

If a piece is missing, corrupt or out of order, the device keeps its last verified catalog. If it has none, the catalog paths fall back to their existing cloud-backed behaviour, with no partial data. A device waits 5 minutes before retrying a failed first download.

1. Run the existing **Refresh static-to-live ID map** workflow after merging, using its existing Appwrite server credentials. This performs one full export and publishes an allowlisted public snapshot plus a delta when smaller. Budget for a full catalog read; if access is already restricted, restore access before exporting. Never expose the API key in Vite variables.
2. Review the generated `apps/web/public/data/catalog/manifest.json`, export count, public row count, canonical IDs, and representative Arabic/English/barcode searches. Hidden, merged, and unpublished rows are excluded. Investigate unexpected count drops before distributing the files. Confirm that description/image fields are approved for public redistribution.
3. Deploy the catalog assets before, or atomically with, their manifest. The workflow commits files with `[skip ci]`; a commit alone is not a verified publication. Trigger the normal site deployment explicitly and verify the live manifest and referenced assets. Serve the manifest with revalidation and immutable versioned assets with long-lived caching.
4. Enable `VITE_LOCAL_CATALOG_ENABLED=true` in a preview build containing the full snapshot. For native packaged apps, set `VITE_CATALOG_MANIFEST_URL` to the HTTPS public catalog manifest and allow the app origin through CORS. Otherwise native apps can only discover their bundled version. All referenced assets must share the manifest origin.
5. Check encyclopedia search, filters, pagination, SKU matching, and barcode lookup. On these catalog paths, verify zero Appwrite medicine reads even for empty searches. Reload with the network unavailable after the first download; then publish a test update with a withdrawal and verify removal. Confirm that sign-in and private workflows still use cloud permissions.
6. Enable and deploy production after those checks. Compare database reads per active user before/after, download bandwidth, export costs, search failures, and catalog age. Roll back by rebuilding with the flag false; this restores the existing cloud-backed paths.

## Signed manifest

Every published manifest carries an Ed25519 signature in its `signature` member: `{ "alg": "Ed25519", "kid": "<key id>", "sig": "<base64url>" }`. The signature is stored inside `manifest.json` rather than in a separate `.sig` file, so the manifest and its signature always change together on the CDN.

**Signed bytes.** The signed bytes are `UTF-8("msh-catalog-manifest-v1\n" + canonicalJSON(manifest without "signature"))`. canonicalJSON is RFC 8785 (JCS) for the value types a manifest contains: object keys sorted by UTF-16 code units, no whitespace, arrays in order, `JSON.stringify` for strings, numbers, booleans and null, members that are `undefined` omitted, and non-finite numbers rejected. `scripts/publish-local-catalog.mjs` and `apps/web/src/lib/local-catalog.ts` each implement this canonical form, and the tests check that they agree. The prefix separates catalog signatures from any other message signed with the same key.

**Device verification.** The device verifies the signature before it uses anything in the manifest (versions, checksums, piece URLs, delta). The key id must appear in `apps/web/src/lib/catalog-trusted-keys.json`, which holds public keys only. The device uses WebCrypto Ed25519 when available. Older Android WebViews lack WebCrypto Ed25519 (it arrived in Chrome 137), so there the audited `@noble/ed25519` (v2, strict RFC 8032 mode) loads on demand. Verification is never skipped. A missing or invalid signature, the wrong key, or an unknown key id is handled exactly like a corrupt piece: the device keeps the last verified catalog, or falls back to the cloud path, with the 5-minute retry backoff.

**Publishing modes.**
- When `CATALOG_SIGNING_PRIVATE_KEY` is set, signing is required. Publishing fails, and leaves the previous manifest in place, if the key is invalid, is not Ed25519, or is not in the trusted list.
- An explicit publish (with an input path) fails when no key is set.
- The default build step (`pnpm run catalog:publish`, run by `pnpm run build`) publishes nothing unsigned. An existing committed manifest is checked against its checksums and signature.
- Local development can use `pnpm run catalog:publish:dev` (`CATALOG_UNSIGNED_DEV=1`), which writes `signature: { alg: "none", mode: "unsigned-dev" }`. Only the Vite dev server with `VITE_CATALOG_ALLOW_UNSIGNED=true` accepts that. Production app builds always reject it. The publisher also refuses unsigned dev mode when `VITE_LOCAL_CATALOG_ENABLED=true` and `NODE_ENV` is not `development`.

**Key storage.**
- The private key (PKCS#8 PEM) is kept only in two places: the GitHub Actions secret `CATALOG_SIGNING_PRIVATE_KEY` on `minasami/medicine-support-hub`, and an offline copy on the operator box at `/workspace/catalog-signing/` (directory mode 700, file mode 600). It is never committed and never printed.
- Only the **Refresh static-to-live ID map** workflow step "Publish signed public local catalog and delta" receives the secret.
- The key id is `msh-cat-ed25519-` followed by the first 16 hex characters of SHA-256 of the raw 32-byte public key. The current key id is `msh-cat-ed25519-56500e1f7dd138d0`.

**Key rotation.**
1. Generate a new Ed25519 key offline and compute its key id the same way (`keyIdFor` in the publish script).
2. Add its public key to `catalog-trusted-keys.json` next to the current key, then build and release the web and native apps. Wait until most active devices (including native app versions in the stores) have the new trust list.
3. Replace the `CATALOG_SIGNING_PRIVATE_KEY` secret with the new private key (`gh secret set CATALOG_SIGNING_PRIVATE_KEY < new.pem`) and publish. New manifests are then signed with the new key id.
4. After the overlap period, remove the old public key in a later release and destroy the old private key. For a compromised key, do steps 1 to 3 immediately, then remove the old key in an urgent release. Until they update, devices keep their last verified catalog.

**Planned step 2 (after 11 Oct 2026, not built):** anchor each manifest's hash on a public chain or transparency log. That would make any key misuse visible in public records, beyond what the signature alone shows.

## Update behavior and scope

The client shares concurrent loads and persists a complete version in IndexedDB. It checks for updates at most every six hours while in use, also on foreground/online events. SHA-256 verification and a single storage transaction prevent partial replacement. A delta applies only to its exact base version; otherwise the client downloads a full snapshot. Withdrawals use deleted-ID tombstones. Failed updates retain the last usable version. Devices without persistent storage work in memory and may download again on a later visit.

The existing workflow publishes weekly and can be run manually. Therefore the six-hour check is not a six-hour data freshness guarantee: normal data can be a week old, and offline devices retain older versions. Publish urgent corrections immediately. The encyclopedia displays the export date and labels prices as estimates. This catalog is not a source of real-time stock or clinical decisions.

The implementation covers encyclopedia pages, public canonical-ID lookup, the shared public search RPC adapter, SKU catalog indexing, taxonomy medicine enrichment, and the fast medicine helpers. Barcode medicine matching is local; its existing external product fallback remains. Company searches, other RPCs, taxonomy option lists, prescription companion aggregates, administration, and private/transactional data can still use cloud reads. This is not a full offline application shell: first installation and loading the web application itself still depend on existing hosting/offline-shell behavior.

`pnpm run catalog:publish` preserves an existing publication after checksum and signature validation, and never creates an unsigned bootstrap. Use `pnpm run catalog:publish:dev` for a local unsigned bootstrap. Explicit publication requires `CATALOG_SIGNING_PRIVATE_KEY` and uses:

```sh
node scripts/publish-local-catalog.mjs scripts/reports/appwrite-medicines-export.json apps/web/public/data/catalog live_db
```

Keep the current snapshot pieces and delta available; retain previous immutable assets through the deployment/cache overlap window. Old artifacts are not automatically pruned. A client older than the delta base uses the latest full snapshot.

## Verification

`pnpm run test:local-catalog` checks public-field filtering, duplicate IDs, delta withdrawals, checksum construction, invalid rows, snapshot splitting and reassembly, piece checksum mismatches, missing or reordered pieces, shared/offline memory loads, and manifest signatures: valid, tampered manifest, tampered piece, wrong key, unknown key id, missing signature in production, unsigned dev mode, and the `@noble/ed25519` fallback. Run the repository Quality workflow for the full typecheck and production build. Browser/device smoke tests from step 5 remain a deployment gate.

## Search performance (worker + index)

Local-catalog queries run in a dedicated Web Worker (`apps/web/src/lib/catalog-worker.ts`) that
loads and verifies the signed catalog once per version and answers search, id, barcode and company
lookups from `CatalogSearchIndex` (`catalog-search-core.ts`): normalized search keys are computed
once per version and cached in IndexedDB (`search-keys`), 1-2 letter queries use a sorted token
index, typo tolerance runs against the token vocabulary (not every row), and only the top 60 hits
are re-ranked. A same-version re-check writes only a small `checked` timestamp instead of the full
snapshot. If a WebView cannot start a module worker, `catalog-client.ts` runs the same engine
in-process. Benchmark: `pnpm bench:catalog-search -- --legacy`; tests: `pnpm test:local-catalog`.
