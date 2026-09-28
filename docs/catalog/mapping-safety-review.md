# Catalog identity safety review (2026-09-28)

Draft changes based on main de1dc316e30acdbc672d8431ba594a37aecaca1d. No production writes, remaps, visibility-policy changes or releases.

## Audit and behavior

`pnpm audit:catalog-mappings` compares every stored static-ID mapping with the signature/checksum-verified published snapshot. The report records the snapshot version and the map SHA-256 in `mapping-audit.json`.

- 1,191 static mappings: 3 match exact full name plus manufacturer/barcode with no conflicting pack fields; 1,187 fail strict identity comparison; 1 lacks sufficient evidence.
- 804 name-only entries are uncertain because they do not identify a source product/pack.
- A strict mismatch is not a clinical finding that every pair denotes different medicines; spelling/format differences also fail. These entries are suppressed, not automatically corrected.
- Static 10899 (AMIKACIN AMOUN 250MG/2ML VIAL) maps to 50693 (GLYSOLID SET): the stored entry is unchanged but cannot produce a public link. It is not remapped to 10905.
- Runtime requires a separately reviewed evidence entry matching source label, destination label and stored destination ID. No such entries are activated by this change. Even the three audit candidates stay disabled pending review.
- Unknown-source IDs and name-only fallbacks cannot create product links. Explicit live IDs retain their namespace, including Concor 1002.
- When neither cloud nor a verified installed snapshot can answer search, show the existing catalog error state and no static medicine results. Global search, barcode fallback and SKU fallback cannot repopulate with unverified static IDs.
- Tradeoff: static-only company/formula products lose product links, and a device with no verified catalog cannot search while offline. Installed verified catalogs continue to work offline.

## Link inventory and evidence

The regression tests exercise the actual shared resolver and URL builder; they are not rendered-page tests. Typechecking covers nullable links at callers. The inventory distinguishes those tests from pending browser checks.

| Public entry point | Identity boundary | Current evidence |
|---|---|---|
| Encyclopedia results / encyclopedia-catalog-card | Shared URL builder; unknown/static without reviewed evidence produces no card | mapping-safety tests: mismatched/uncertain, reviewed label+target, live control; typecheck |
| Global medicine search | Verified search only; shared URL builder; no formula/RPC refill on failure | search-failure + resolver tests; rendered interaction pending |
| Product-action-card (including barcode results) | Shared URL builder; no monograph action for unknown source | resolver tests; typecheck; rendered interaction pending |
| Barcode lookup / barcode-scan | No static fallback; cloud visibility policy; direct catalog QR IDs remain explicit live URLs | helper tests; QR and rendered barcode scenarios pending |
| Company portfolios: patient-auth, eva-pharma-company, entity-detail, local-catalog-queries | Cloud visibility filtering; shared URL builder; nullable links have no href | resolver tests; typecheck; rendered company scenarios pending |
| SKU matching | Signed catalog or eligible cloud rows only; no static-ID candidate fallback | SKU fallback test |
| Marketplace, physician requests, patient care | Direct IDs from their existing live record relationships, not static-to-live map | inspected; no new end-to-end identity claim |
| Deep links and medicine detail redirects | Explicit live IDs; existing publication/merge-target policy | existing publication tests; detail browser suite attempted but environment blocked |
| Admin quality/enrichment/marketplace | Authenticated tools, existing live IDs; nullable helper caller corrected | typecheck; not public mapping approval |

## Validation

- `pnpm test:local-catalog`: 84 passing, including seven new mapping/search/SKU regressions.
- `pnpm typecheck`: passed.
- `pnpm --filter @workspace/web build` with public Appwrite settings: passed. This is the web build, not a new signed publication or Android release.
- Browser execution is blocked in this workspace: Chromium exits with `socket() failed: Operation not permitted`. No browser or phone pass is claimed.
- Required before merge: browser tests must jointly verify label, destination ID and rendered product online and with cloud/catalog failures; test every affected public UI above, Concor control, uncertain mappings and known AMIKACIN mismatch. Existing detail-failure tests must also pass in a browser-enabled runner.

The deployed legacy-null policy remains approval disputed, clarification pending, already deployed. The same-name pairs, ten proposed remaps and private prescription work remain unchanged.
