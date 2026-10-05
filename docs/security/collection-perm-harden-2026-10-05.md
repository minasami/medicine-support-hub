# Collection permission harden (2026-10-05)

Live Appwrite project `6a54ac3a00272c02d6e0`, database `medicine_support_hub`.
Follows the `user_trust` / `pharmacies` pattern from #272: prefer **read-own / create-own / function-only write**.

## Live collection permissions (after)

| Collection | Permissions | documentSecurity | Writers |
|---|---|---|---|
| `platform_taxonomy` | `read("any")` | false | API key / seed only |
| `fcm_tokens` | `create("users")` | true | Client create + owner doc ACL; `sendPush` API key |
| `user_watchlist` | `create("users")` | true | MCP API key (+ owner doc ACL) |
| `mcp_support_requests` | `create("users")` | true | MCP API key (+ owner doc ACL) |
| `drug_contributions` | `read("any")`, `create("users")` | true | Client create + owner ACL; `processContribution` API key updates |
| `catalog_quality_flags` | `read("any")`, `update("user:…")` × founders | true | `detectCatalogQuality` API key create; founder clients update |
| `catalog_admin_audit` | `read("any")`, `create("user:…")` × founders | true | Founder clients create (best-effort) |
| `user_trust` / `pharmacies` | `read("any")` | true | Unchanged (function-only write) |

## Client / script fixes in this PR

- `apps/web/src/lib/appwrite-push.ts` — set owner document permissions on FCM mirror upsert.
- `apps/web/src/lib/drug-contributions.ts` — set owner (+ public read) document permissions on create.
- `apps/web/src/lib/platform-taxonomy.ts` — stop requesting `update("any")`; overlay handles write failures.
- `scripts/provision-upgrade-collections.mjs` / `provision-mcp-user-collections.mjs` / `seed-platform-taxonomy.mjs` — match live defaults.
- `apps/web/src/lib/appwrite-teams-sync.ts` — refuse `pharmacy_` team ids from the browser.

## Pharmacy team name squatting

Rx access uses Appwrite Auth teams `pharmacy_<pharmacyId>`. Any logged-in user can normally `teams.create` with a chosen id, so a stranger could squat `pharmacy_<id>` before recovery runs.

**Mitigation in-repo:** create pharmacy teams only via API key (`scripts/rx-team-recovery.mjs --apply`) when pharmacies are provisioned; client org sync skips `pharmacy_` prefixes.

**Still needs approval / ops:** run `rx-team-recovery.mjs --apply` for missing pharmacy teams; consider Appwrite Auth policy / custom function-only team mint if Console adds it; do not revoke keys in this change.

## Not changed (needs separate approval)

- Broader medicines ACL beyond the existing founder `update("user:…")`.
- Backfill of empty `$permissions` on historical `catalog_quality_flags` rows (collection-level admin update still covers resolve).
- Key rotation / revocation (explicitly out of scope).
