# Catalog search performance (2026-10-07, measured from the box → us-east-1, ~40 ms network RTT)
Benchmark: `parity/bench.mjs` (10 terms: 5 English, 5 Arabic; `search` on name_en/name_ar + orderDesc search_score + limit 24).
"Uncached" means a cache-busting param was added, so every request reaches Postgres.

| | Before | After |
|---|---|---|
| Warm, English, p50 / p95 | 443 / 5,615 ms (p95 includes 1 cold start) | 51 / 206 ms uncached; 36 / 46 ms cached |
| Warm, Arabic, p50 / p95 | 368 / 710 ms | 42 / 63 ms uncached; 37 / 52 ms cached |
| Worst term (`omeprazole 20`) | ~400–550 ms server-side | ~200 ms |
| Cold start, client total (3 samples) | 2.0–11.0 s (Lambda duration 1.4–10.4 s) | 1.2–1.7 s (Lambda init ~230 ms + IAM/TLS connect 0.5–0.9 s) |

## Causes found
1. **Postgres (main cause).**
   - Arabic searches seq-scanned 86k rows: the harakat-stripping `regexp_replace` expression had no index (~240 ms per query).
   - Multi-word queries with a short last word (`omeprazole 20`, `vitamin c`) seq-scanned too.
   - Every row's jsonb `doc` was detoasted to evaluate the regex.
   - Case-insensitive `~*` with a `(^|[^[:alnum:]_])` prefix is ~10× slower than `\m`. Same rows, verified on the full table.
2. **Connections.** The pool closed idle connections after 60 s, so pauses in typing paid TLS + IAM auth + catalog warm-up again (0.5–0.9 s).
3. **Client.** Company search sent up to ~8 `startsWith` probes one after another (case variants are redundant: both backends are case-insensitive). With 300–500 ms per API call, that chain alone took seconds.

## Changes
- `migrations/002`: generated columns `s_name_en`, `s_name_ar`, `s_scientific_name`, `s_manufacturer`, `s_barcode`, `s_toll_manufacturer` (harakat stripped), with trigram GIN indexes. Also `s_search_score` / `s_completeness_score` (float8) with btree `(score DESC NULLS LAST, seq)`, and `company_profiles.s_display_name` (trigram). The sync keeps them current automatically.
- `migrations/003`: expression indexes for `canonical_id` equality (detail page: 1.5 s → 3 ms), taxonomy `kind`, and `lower(name_en)`.
- API:
  - searches the generated columns;
  - uses `\m`/`\M` word anchors when the word starts/ends with a word character;
  - orders numeric scores by the indexed column;
  - keeps a persistent pool (no idle close) with both connections opened during init;
  - caches the IAM token for 10 min;
  - has a 60 s per-container response cache (matches the `Cache-Control: max-age=60` already sent);
  - logs per-request query and count timings.
- EventBridge rule `meds-hub-catalog-api-warm` (rate 5 min) pings the API Lambda, which keeps one environment and its DB connections warm. Concurrent bursts can still cold-start extra environments.
- Lambda memory stays at 512 MB: 1024 MB was measured with no meaningful gain, because the work is DB-bound.
- Provisioned concurrency was not added: 1 × 512 MB ≈ $5.4/month, and the keep-warm ping covers the single-user case.
- Web: company search dedupes case-only variants and runs the probes in parallel. Results are merged in the original order, so the output is the same.
- Amplify `customHeaders` (`amplify-custom-headers.yml`): `Cache-Control: public, max-age=31536000, immutable` for `/assets/**` and `/data/catalog/snapshot-*` (all content-hashed). Before, they were `max-age=0`.

## Client measurements after (headless Chrome, typing 7 characters 120 ms apart)
- aws-phase1 (offline catalog off):
  - English: 5 API requests while typing; the last response arrived 387 ms after the last key.
  - Arabic: 11–12 requests. The medicines page runs a sequential fallback cascade (transliteration, prefix) inside `medicines-appwrite-page.ts`, and the last response arrives ~1.6–3.6 s after the last key. This app-side cascade is not changed here (see "Open").
- main (offline catalog on, production settings): 4 API requests (company lookups only); the last response arrived 164–225 ms after the last key. Medicine results come from the offline catalog.
- Offline catalog first load: 7.5–8.4 s to the first cards (5 parts, ~1.06 MB brotli each from Amplify, versus ~0.62 MB from Appwrite's CDN). A repeat visit takes 2.7–2.8 s and downloads no catalog parts again.

## Cost impact
- Keep-warm rule: ~8.6k invocations/month at ~10 ms, inside the Lambda free tier, so $0.
- Indexes and generated columns: table grew 164 → 196 MB, inside the existing 20 GB volume, so $0.
- The Secrets Manager VPC endpoint was enabled for ~20 minutes for the DDL, then disabled: ≈ $0.01.
- No provisioned concurrency.

## Open
- The Arabic fallback cascade in `medicines-appwrite-page.ts` (sequential variants) only matters when the offline catalog is off or still loading. It would need app-side changes to make it parallel or stop early.
- First offline-catalog download is larger on Amplify (its brotli compresses less). Options: pre-compressed parts, or fewer, smaller fields in the snapshot.
