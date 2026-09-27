# Catalog asset retention

Publishing a new signed manifest no longer deletes the previous snapshot pieces right away. A device, CDN or
service-worker cache can still hold an older signed manifest and then fetch that manifest's pieces. If the
pieces were already deleted, that download would return 404 and the device would drop to the cloud fallback.

**Rule** (`scripts/publish-local-catalog.mjs`, `recordPublication` / `pruneStaleAssets`). A published
manifest's snapshot pieces and delta stay online while **either** of these holds:
- it is one of the **2** most recent publications (the current one and the previous one), **or**
- it was published within the last **30 days**.

Any `snapshot-*` / `delta-*` file that no retained publication references is pruned after the new manifest is
written. The retained publications are listed newest first in `apps/web/public/data/catalog/catalog-history.json`.
That file is the only input to pruning. A directory published before this file existed bootstraps it from the
manifest being replaced.

Current state: `37581d62…` (this PR) and `5b5b5fe4…` (production before this PR) are both retained. The
`5b5b5fe4…` pieces were restored, so devices still holding the production manifest can finish their download.

Tests: `scripts/tests/local-catalog.test.mjs`, "retention: …" and "retention bootstraps …".
