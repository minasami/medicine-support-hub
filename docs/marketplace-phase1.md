# Services marketplace — Phase 1 (behind `VITE_MARKETPLACE_ENABLED`, default OFF)

Services only (home nursing, equipment rental, delivery/errands, caregiving, physio home visits, lab sample home collection).
No medicines or products are sold. No clinical advice copy. Providers self-declare licences; `verified` is an admin flag.

- Routes (only when flag is `true`): `/services`, `/services/provider`, `/services/request/:id`
- Rules (pure, unit-tested): `apps/web/src/lib/marketplace/rules.ts` — keyword categorization (EN/AR, no LLM),
  category+area matching, status machine (requested → quoted → accepted → in_progress → completed / cancelled),
  quote validation/expiry, document-permission helpers, PII-free demand signals.
- Server function: `functions/marketplace-service` (same structure as `rx-order-service`; caller from verified JWT, body ids/roles ignored).
  It is the **only writer** of every `mkt_*` collection:
  - `upsert_provider` (never accepts `verified`/`suspended`), `create_request` (returns matched provider ids for push)
  - `submit_quote` → request becomes `quoted`; `respond_quote` accept (others auto-declined, accepted provider recorded) / decline (last pending decline → back to `requested`)
  - `transition` (`in_progress` / `completed` / `cancelled`, role-checked against the status machine)
  - `send_message` — **per-quote chat threads**: buyer ↔ each quoting provider before acceptance; closed on declined quotes, and after acceptance only the accepted quote's thread stays open
  - `save_listing` / `delete_listing` — owner only; the provider profile must be active and not suspended
  - `create_report` — reporter can read their own report; admins read all
  - Demand signals (`request_created`, `no_match`) are logged inside `create_request` (category + normalized city + day only)
  - Push notifications are sent server-side via Appwrite Messaging (only users with registered push targets); recipient ids are never returned to the client
  - `set_provider_flags` (`verified` / `suspended`) — admins only: account label `admin` / `platform_admin` / `super_admin` or member of team `MARKETPLACE_ADMIN_TEAM_ID` (default `marketplace_admins`)
- Permissions: **no** `mkt_*` collection grants client create, and documents carry read-only ACLs
  (providers/listings `read(any)`, requests `read(users)`, quotes/messages buyer + provider + admins, reports reporter + admins,
  demand signals admins). Who counts as an admin is still labels `admin`/`platform_admin`/`super_admin` **or** `team:marketplace_admins`. Document ACLs grant only `label:admin` plus that team; underscore labels are not permission roles.
  Clients therefore cannot write `status`, `verified`, `suspended`, listings, reports or demand signals.
- Client: `apps/web/src/lib/marketplace/api.ts` calls the function via `execRx("marketplace-service", …)` for every write; chat uses list + Realtime filtered by `quote_id`. The client never calls `sendPush` or writes demand signals.
- Schema: `scripts/provision-marketplace-collections.mjs` (dry-run by default; `--apply` creates `mkt_*` collections). **Not applied live.**
- Tests: `pnpm run test:marketplace` (pure rules + server-side transitions, quotes, admin flags, client-permission denial on every collection, per-quote chat isolation incl. declined quotes, server-side push without id leakage, server demand logging, listing ownership/suspension, reports, server/client rule parity).

## Before turning the flag on
1. Owner approval, then run the provision script with `--apply` (also re-asserts collection permissions) and deploy `marketplace-service` (registered in `appwrite.json`, **not deployed**; env: `APPWRITE_API_KEY` with documents + teams.read + messages.write scopes, optional `MARKETPLACE_ADMIN_TEAM_ID` — if changed, also update `ADMIN_TEAM_ID` in rules.ts).
2. Admin UI for `set_provider_flags` (server action exists; no admin screen yet).
3. Admin moderation view for `mkt_reports` and a demand dashboard over `mkt_demand_signals`.
