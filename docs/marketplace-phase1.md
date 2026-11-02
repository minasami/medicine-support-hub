# Services marketplace — Phase 1 (behind `VITE_MARKETPLACE_ENABLED`, default OFF)

Services only (home nursing, equipment rental, delivery/errands, caregiving, physio home visits, lab sample home collection).
No medicines or products are sold. No clinical advice copy. Providers self-declare licences; `verified` is an admin flag.

- Routes (only when flag is `true`): `/services`, `/services/provider`, `/services/request/:id`
- Rules (pure, unit-tested): `apps/web/src/lib/marketplace/rules.ts` — keyword categorization (EN/AR, no LLM),
  category+area matching, status machine (requested → quoted → accepted → in_progress → completed / cancelled),
  quote validation/expiry, document-permission helpers, PII-free demand signals.
- Data: `apps/web/src/lib/marketplace/api.ts` (Appwrite; chat uses the same list + Realtime subscribe pattern as `components/rx/OrderChat`; push via existing `sendPush`, which only reaches users with registered tokens).
- Schema: `scripts/provision-marketplace-collections.mjs` (dry-run by default; `--apply` creates `mkt_*` collections). **Not applied live.**
- Tests: `pnpm run test:marketplace`

## Before turning the flag on
1. Owner approval, then run the provision script with `--apply`.
2. Server-side guard for admin-only fields (`verified`, `suspended`) and for request status writes (Phase 2: move to a function like `rx-order-service`).
3. Admin moderation view for `mkt_reports` and a demand dashboard over `mkt_demand_signals`.
