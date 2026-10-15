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

Enablement (all OFF today): apply the migration, deploy the handler + nightly job, set `SEARCH_ALIASES_ENABLED=true`
(server), `VITE_SEARCH_ALIASES_ENABLED=true` and `VITE_SEARCH_ALIAS_API_URL` (app), and optionally `SEARCH_ALIAS_AUTO_APPROVE=true`.
