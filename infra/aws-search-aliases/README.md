# Collaborative search aliases (AWS side): code only, NOT deployed, NOT applied

- `migrations/001-search-aliases.sql`: schema `search` on the phase-1 catalog RDS (aliases, daily stats, click signals,
  rate limits, append-only audit log). No PII, no Rx data.
- `handler.mjs`: public suggest/signal endpoints (rate-limited per salted daily anon hash) and reviewer-only queue,
  history and review endpoints. Reviewer = pharmacist or platform admin, from a **verified** JWT (PR #283 D3).
- Nightly aggregation (to wire later as a scheduled Lambda, DISABLED): bundle `apps/web/src/lib/search-aliases/signals.ts`
  (`aggregateSignals`) and `auto-approve.ts` (`decidePromotion` / `decideDemotion`) with esbuild. Then:
  1. aggregate `click_signals` into candidates (≥5 distinct anon ids, ≥60% share, 1 vote/anon/day, abusive anon ids dropped);
  2. upsert candidates as `pending_review` (source `implicit_signal`) and roll up `alias_stats_daily`;
  3. if `SEARCH_ALIAS_AUTO_APPROVE=true`: promote entries passing BOTH the signal gate and the safety gate
     (thresholds in `apps/web/src/data/search-aliases.config.json`), demote auto-approved ones with bounces/reports;
     every decision is written to `alias_audit`;
  4. delete `click_signals` older than 7 days.
- Offline app: the reviewer exports approved entries (admin page → Export) into
  `apps/web/src/data/search-aliases.approved.json`, or the app fetches `GET /search-aliases/approved` when enabled.

## Deployable pieces (this folder)
- `lambda/api.mjs`: alias API entry (in VPC; pg pool with RDS IAM auth as `search_api`; reviewer id only from the HTTP API authorizer context).
- `lambda/authorizer.mjs`: HTTP API Lambda authorizer for queue/history/review. Verifies the Appwrite JWT via `GET /account`
  and allows only Appwrite Auth labels `pharmacist` / `platform_admin` / `admin` / `super_admin` or a VERIFIED email in `REVIEWER_EMAILS`.
- `lambda/nightly.mjs` + `lambda/nightly-core.mjs`: nightly job (aggregate signals → queue, daily stats, auto-approve/demote when
  `SEARCH_ALIAS_AUTO_APPROVE=true`, purge raw signals > 7 days). The planning logic is pure and unit-tested.
- `template.yaml`: stack `meds-hub-search-aliases` (own HTTP API, 3 Lambdas, nightly EventBridge rule). Flags default `false`, schedule `DISABLED`.
- `migrations/001b-search-api-role.sql`: least-privilege role `search_api` (+ `search.daily_salt`).
- `build.mjs`: builds `dist/{api,authorizer,nightly}.zip` and `dist/seed-approved.sql` (the 9 pharmacist-approved seeds).
- `enable.sh`: the exact enablement commands. Prepared, not run.

Enablement (all OFF today): see `enable.sh`.
