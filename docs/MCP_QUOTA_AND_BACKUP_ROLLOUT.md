# MCP protection and two-provider database backup

This follow-up is based on draft #259. Keep both PRs unmerged until reviewed. No live schema changes, payment activation, or source data export were performed by this implementation.

## Plan

1. Establish durable MCP accounting outside Appwrite; preserve #259 platform read-attribution telemetry.
2. Require verified MCP OAuth identity when enforcement is enabled. Count each tool invocation, including every batch member, and stop rejected calls before Appwrite access.
3. Reserve bounded read units before each database GET. Add account burst, global request, and global read ceilings; buying credits cannot bypass them.
4. Offer prepaid request packs through Stripe Checkout. Verify signed webhooks and current paid session state; grant each session once, revoke remaining credits on refunds/disputes. No automatic charge occurs from a tool call.
5. Export all Appwrite databases once into an encrypted archive; import the same archive into Supabase and Neon. Verify stored bytes and practice recovery before relying on either copy.

## MCP activation

Apply #259's migration, then the new CLI-generated `20260928172036_mcp_durable_quota_and_credits.sql` in a development database. The policy starts disabled. Run the SQL tests and a true multi-connection load test before production; embedded Postgres tests validate SQL behavior but cannot reproduce independent production connections.

Draft policy values: 250 free requests per account per UTC calendar month, 20 calls/minute, 5,000 total tool calls/day, 100,000 reserved MCP read units per Appwrite cycle. The draft cycle day is 28, based on the current student-organization billing context; confirm against the Console. These are adjustable rollout proposals, not measured capacity or live pricing. Accounts share allowance across OAuth clients. Explicit retries count as new admitted requests. Admitted requests consume allowance even if downstream work later fails; document this policy before selling credits.

Configure server-only `MCP_USAGE_SUPABASE_URL` and `MCP_USAGE_SERVICE_ROLE_KEY`. Set `mcp_policy.enabled=true` and `MCP_USAGE_ENFORCE=true` only after staged checks. Enforcement fails closed on missing credentials, denied admissions, meter outages, and invalid responses. During enforcement, all tools require sign-in, including formerly anonymous public catalog tools. Handshake/tool discovery still work. Stdio needs a valid `MCP_ACCESS_TOKEN`; it cannot supply a raw account or plan. The legacy #259 monthly gate remains only when new enforcement is off; do not leave it off expecting these protections.

A separate ledger stores hashed Appwrite subjects, tool names, timestamps and reserved read counts. No medicine queries, prescription contents, tokens, or patient names are recorded. `mcp_requests` is durable admitted-attempt accounting, not proof of successful completion. Plan retention for request history (e.g. 90 days); do not delete credit-grant or refund idempotency records while replay/reconciliation remains possible. Logs record actual returned document counts and status. Conservative reservations are never refunded automatically after ambiguous network failures. This is an operational ceiling, not an exact Appwrite invoice reproduction. Reconcile with the Console; functions, imports, and other clients remain outside this MCP cap.

Configure `MCP_STRIPE_SECRET_KEY`, `MCP_STRIPE_WEBHOOK_SECRET`, a server-selected one-time `MCP_STRIPE_PRICE_ID`, and `MCP_PAID_PACK_REQUESTS` after choosing price/currency and pack size. Register `/billing/webhook` for checkout.session.completed, checkout.session.async_payment_succeeded, charge.refunded and charge.dispute.created. The Vercel handler disables JSON body parsing. Test delayed payment, duplicate delivery, refund-before-fulfillment, invalid signatures, and database outages using Stripe test mode. A successful browser redirect never grants credits. Purchase IDs make checkout retries idempotent; a deliberate second purchase needs a new ID. Credit packs do not expire in this draft; partial or full refunds and disputes revoke all unused credits from the affected pack. Dispute resolution does not automatically regrant credits. Existing #259 Pro/internal plans are not automatically converted into paid packs.

`get_mcp_usage` and `create_mcp_checkout` have a separate 5/minute control allowance and remain usable after the free quota is exhausted. Checkout only creates a payment link. The payment provider displays price/currency for user confirmation. Paid users may still hit the platform circuit breaker. Do not sell availability guarantees based on unused credits.

## Backup scope and destinations

The discovered Appwrite project contains five databases: `medicine_support_hub`, `public`, `6a6109ba0000a7ddc1d2` (Supabase Migration), `6a6b3a780027d54e9b36` (Test), and `6a6b3d9e003c8cdb54c1` (donation_listings). The main database has 32 collections. The exporter handles both legacy collections/documents and TablesDB tables/rows and preserves full returned JSON, IDs, timestamps, permissions, attributes/columns, and indexes. Hidden and withdrawn rows belong in a private backup and are retained.

Scope excludes Appwrite Auth users/passwords, Storage file bytes, deployed Functions/Sites, organization settings and secrets. Those require separate exports. Relationship IDs and schema metadata are retained, but rebuilding Appwrite relationships and indexes needs a tested restoration procedure in an isolated project. The provided recovery command restores and validates an encrypted archive; it deliberately does not write back to production Appwrite.

The user selected active Supabase project `edgbirxeafstvqdpxgxv`; its management API lists it healthy, but SQL/list-table calls returned ECONNREFUSED. The user selected an existing Neon project but has not supplied its ID/console URL. The installed Neon tools require a project ID and expose no project-list command. These block live destination validation. No destination project was invented or created, and no paid plan changed.

## First backup procedure

- Restore Supabase database connectivity and identify the Neon project/database. Use a dedicated Neon backup database or branch and a private Supabase schema; review destination storage capacity for all five databases.
- Use direct Postgres connections with `sslmode=verify-full`, a trusted CA if required, and restricted server-side credentials. Never expose backup schemas through a frontend Data API. The importer creates only `msh_appwrite_backup`, enables RLS and revokes public/anon/authenticated access. Keep the backup encryption key in a durable secret manager separate from both databases; losing it loses recovery access.
- Create a read-only Appwrite API key with the necessary database/table/row metadata and read scopes. This is separate from the MCP write-capable key. Check quota headroom for one full export plus schema metadata. Stop on quota errors; no automatic retry loop or duplicate export per destination.
- Quiesce source writes for a consistent full export. API pagination is not transactional: stable counts detect some changes, but same-count updates/deletes/inserts can still produce an inconsistent live snapshot. The manifest records this limitation. Do not label it point-in-time consistent without an enforced quiet window.
- In `scripts/appwrite-backup`, run `npm ci --ignore-scripts`. Inject the variables from `env.example` via the secret manager, then run:

```sh
node backup.mjs export /secure-backups/msh-run-001
node backup.mjs verify /secure-backups/msh-run-001
node backup.mjs import /secure-backups/msh-run-001
```

The export refuses existing directories. Partial exports have no completed manifest and cannot be imported. The manifest and every data chunk use AES-256-GCM with authenticated context and ciphertext checksums. The importer reads actual stored bytes back and commits a verified run only after matching every checksum. Each provider commits independently; if one fails, rerun import against the same archive without reading Appwrite again. Earlier backup runs are never overwritten or pruned automatically.

For a recovery drill, set `BACKUP_RECOVERY_DATABASE_URL` and `BACKUP_RUN_ID` for each destination in turn:

```sh
node backup.mjs recover /secure-backups/recovered-run-001
node backup.mjs verify /secure-backups/recovered-run-001
```

Compare archive run IDs, chunk counts and hashes. Schedule/retention and automatic deletion are deliberately not enabled before the first successful live restore drill. Backup payloads and keys must never enter Git, build artifacts, logs, or client bundles.
