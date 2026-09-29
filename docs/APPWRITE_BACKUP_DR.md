# Appwrite disaster-recovery backups

Medicine Support Hub keeps Appwrite as its operational database service. Disaster-recovery snapshots are copied into **both Supabase Postgres and Neon Postgres** so an Appwrite outage or read-quota incident does not leave the platform with a single recoverable copy.

The backup is private, encrypted before storage, and independently byte-verified in each destination.

## Scope

The Appwrite project currently has five databases. The scheduled DR backup includes all five by default:

- `medicine_support_hub` — legacy database, including the ~86k medicine catalog and private application collections.
- `public` — legacy database with canonical/mapping/enrichment collections.
- `6a6109ba0000a7ddc1d2` — TablesDB, “Supabase Migration”, currently empty.
- `6a6b3a780027d54e9b36` — TablesDB, “Test”, currently contains test records.
- `6a6b3d9e003c8cdb54c1` — TablesDB, “donation_listings”, currently empty.

`APPWRITE_BACKUP_EXCLUDE_DATABASES` is available only for an intentional operator override; the scheduled workflow leaves it empty.

The exporter understands both Appwrite legacy Databases and TablesDB. It preserves the full JSON returned by Appwrite for databases, collections/tables, attributes/columns, indexes, and documents/rows, including IDs, permissions and hidden/withdrawn records.

This database backup does **not** include Appwrite Auth password material, Storage file bytes, Functions/Sites deployments, organization settings, or secrets. Those require separate recovery procedures.

## Avoiding a second 86k-read medicine scan

The weekly catalog-refresh workflow already performs the expensive complete scan of `medicine_support_hub/medicines`. That scan now produces two backup handoff files:

- `appwrite-medicines-raw.ndjson.gz` — complete raw medicine documents.
- `appwrite-medicines-raw.manifest.json` — document count and SHA-256 of the decompressed NDJSON stream.

During the export, the reported Appwrite total must remain stable and the final row count must match it. The follow-on backup job re-hashes and recounts the downloaded raw stream before using it.

Therefore the scheduled DR run **reuses the weekly medicine scan** instead of spending another ~86k Appwrite reads. All other collections/tables are read once during the backup.

## Archive format and encryption

The implementation is in `scripts/appwrite-backup/backup.mjs`.

Each backup run gets a random UUID and consists of:

- `manifest.bin` — encrypted manifest.
- `chunk-NNNNNN.bin` — encrypted data/metadata chunks.

Every file is encrypted with **AES-256-GCM** using the 32-byte `APPWRITE_BACKUP_KEY_BASE64` secret. The run ID and chunk filename are authenticated as additional data, so swapping/replaying a chunk under another filename or run fails authentication.

The manifest records each encrypted chunk's SHA-256, row count, kind, database, collection/table, and whether its source was live Appwrite or the verified weekly medicine artifact.

The encryption key is not stored in Appwrite, Supabase, Neon, the repository, or retained GitHub artifacts. Keep an independently retained copy in a durable secret manager. Losing the key makes all encrypted backups unrecoverable.

## Destination storage

Supabase and Neon store the **encrypted bytes**, not plaintext application rows, in the private `msh_appwrite_backup` schema:

- `msh_appwrite_backup.runs`
- `msh_appwrite_backup.chunks`

The schema and tables have public access revoked. On Supabase, access is also revoked from `anon` and `authenticated` when those roles exist; RLS is enabled as defense in depth.

For each destination the importer runs in a PostgreSQL transaction, writes the encrypted manifest/chunks, rereads the actual stored bytes, verifies every SHA-256, compares the stored manifest byte-for-byte, and only then sets `verified_at`.

Importing the same run again is idempotent and re-verifies the existing stored bytes.

## Source credential

Use a **dedicated read-only Appwrite backup API key**. It needs read access across both legacy and TablesDB databases:

- `databases.read`
- `collections.read`
- `attributes.read`
- `documents.read`
- `tables.read`
- `columns.read`
- `rows.read`
- `indexes.read`

Do not reuse a write-capable application/MCP key.

## Required CI secrets

The backup workflow expects:

- `APPWRITE_BACKUP_API_KEY`
- `APPWRITE_BACKUP_KEY_BASE64`
- `SUPABASE_BACKUP_DATABASE_URL`
- `NEON_BACKUP_DATABASE_URL`

Both PostgreSQL URLs are server-only and must use `sslmode=verify-full`.

The workflow deliberately requires **both** destinations. If either destination is unavailable or verification fails, the scheduled DR run is red so stale redundancy cannot look healthy.

## Scheduling and read control

`.github/workflows/appwrite-postgres-backup.yml` runs after a successful `Refresh static-to-live ID map` workflow on `main`.

A manual run requires a successful catalog-refresh workflow run ID. It downloads that run's medicine handoff instead of triggering a new catalog scan.

The generated encrypted archive lives only in the ephemeral GitHub runner directory. It is destroyed in an `always()` cleanup step after import. The sensitive archive is not uploaded as a GitHub artifact.

## Consistency limitation

Appwrite's API pagination is not a transactional snapshot across collections. The exporter detects count changes, duplicate/missing IDs and stalled pagination, but same-count concurrent updates can still occur.

For a strict disaster-recovery snapshot, use a write-quiescent window while the non-medicine collections are exported. The medicine rows are internally consistent with the preceding weekly catalog export, but cross-collection point-in-time consistency still depends on operational quiescence.

Do not describe an API export as a point-in-time database snapshot unless this condition is enforced.

## Verification and recovery drill

Local archive verification:

```sh
cd scripts/appwrite-backup
node backup.mjs verify /secure/path/run
```

To recover a verified run from either PostgreSQL destination, set:

- `BACKUP_RECOVERY_DATABASE_URL`
- `BACKUP_RUN_ID`
- `APPWRITE_BACKUP_KEY_BASE64`

Then run:

```sh
node backup.mjs recover /secure/path/recovered-run
node backup.mjs verify /secure/path/recovered-run
```

Recovery downloads the stored encrypted manifest/chunks and verifies their authenticated encryption and hashes locally.

This is intentionally **not** an automatic production Appwrite restore. A real restore should:

1. Recover and verify the encrypted archive from Supabase and Neon independently.
2. Decrypt/process it in an isolated recovery workspace.
3. Recreate schemas and data in a new/staging Appwrite project/database.
4. Validate row counts, IDs, permissions, relationship behavior, indexes and application smoke tests.
5. Promote/copy to production only after review.

Never overwrite the live Appwrite database as the first recovery step.

## Tests

The isolated package uses pinned dependencies and PGlite tests. CI covers:

- AES-256-GCM round-trip and wrong-key/tamper failure.
- Stable pagination totals, duplicate IDs and stalled pagination.
- Full IDs/permissions/hidden records.
- Verified weekly medicine reuse and handoff checksum failure.
- Test-database exclusion.
- Idempotent Postgres import.
- Read-back verification of actual destination bytes.
- Backup-schema privacy.

No production backup is considered operational until both destination credentials are configured and a restore drill succeeds.
