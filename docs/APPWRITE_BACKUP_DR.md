# Appwrite disaster-recovery backups

Medicine Support Hub uses Appwrite operationally. Disaster-recovery snapshots are copied into both Supabase Postgres and Neon Postgres so Appwrite quota exhaustion or an Appwrite outage does not leave the platform with one recoverable copy.

The backup payload is encrypted **before** it leaves the GitHub runner. Supabase and Neon store the same AES-256-GCM ciphertext, not plaintext medicine/patient/account rows.

## Scope

The current Appwrite project contains five databases and the exporter backs up all five by default:

| Database | API model | Notes |
| --- | --- | --- |
| `medicine_support_hub` | legacy Databases | Main application DB; currently 32 collections |
| `public` | legacy Databases | Catalog mapping/enrichment collections |
| `6a6109ba0000a7ddc1d2` — Supabase Migration | TablesDB | Currently empty |
| `6a6b3a780027d54e9b36` — Test | TablesDB | Contains test data |
| `6a6b3d9e003c8cdb54c1` — donation_listings | TablesDB | Currently empty |

Set `APPWRITE_BACKUP_EXCLUDE_DATABASES` only when a database is deliberately excluded from a particular backup.

The archive preserves full JSON returned by Appwrite for:
- database metadata
- collections / tables
- attributes / columns
- indexes
- documents / rows, including IDs, timestamps and permissions

This database backup does **not** include Appwrite Auth password hashes/sessions, Storage file bytes, deployed Function/Site source packages, organization settings, API keys, OAuth secrets or other project secrets. Those need separate recovery procedures.

## Avoiding a second ~86k medicine scan

The main `medicine_support_hub/medicines` collection is roughly 86k rows. The weekly catalog-refresh workflow already scans it completely.

`scripts/export-appwrite-medicines.mjs` therefore emits two short-lived backup handoff files while performing that existing scan:

- `appwrite-medicines-raw.ndjson.gz` — every Appwrite field returned for every medicine
- `appwrite-medicines-raw.manifest.json` — database/collection identity, row count and SHA-256 of the uncompressed NDJSON stream

The exporter fails if:
- the Appwrite-reported total changes during pagination
- the final row count differs from the reported total
- duplicate document IDs occur

The backup workflow downloads this handoff and verifies its count and SHA-256 before encrypting it into the DR archive. It does **not** make another medicine-document request.

Other collections/tables are read once during the backup export.

## Encrypted archive

Implementation: `scripts/appwrite-backup/backup.mjs`.

Each backup has a random run UUID and:
- AES-256-GCM encrypted data chunks
- a separately AES-256-GCM encrypted manifest
- a unique 96-bit IV per encrypted object
- authenticated additional data binding each chunk to its run ID and filename
- SHA-256 of every encrypted chunk
- source database/collection/type metadata
- row counts and source mode
- explicit record of the reused weekly medicine snapshot

A 32-byte `APPWRITE_BACKUP_KEY_BASE64` is required. Keep this key outside Appwrite, Supabase and Neon and retain it in a durable secret manager. Losing it makes both backup copies unrecoverable.

The runner directory is private, the encrypted archive is never uploaded as a GitHub artifact, and the runner copy is deleted in an `always()` cleanup step.

## PostgreSQL storage

Both destinations use the private `msh_appwrite_backup` schema:

- `runs` — encrypted manifest and verification status
- `chunks` — encrypted payload bytes and expected SHA-256

RLS is enabled. Schema/table access is revoked from PostgreSQL `PUBLIC`, and from Supabase `anon` and `authenticated` roles when they exist.

The import is transactional per provider. A run is marked `verified_at` only after the importer reads the ciphertext and encrypted manifest back from PostgreSQL and verifies the exact stored bytes against the local archive.

Importing the same run again is idempotent and re-verifies the stored copy.

## Required secrets

### Appwrite source

`APPWRITE_BACKUP_API_KEY` must be a dedicated read-only server key. Because this project contains both legacy Databases and TablesDB resources, grant only the read scopes the exporter needs:

Legacy:
- `databases.read`
- `collections.read`
- `attributes.read`
- `indexes.read`
- `documents.read`

TablesDB:
- `tables.read`
- `columns.read`
- `indexes.read`
- `rows.read`

Do not reuse a write-capable application or Function key.

### Encryption

- `APPWRITE_BACKUP_KEY_BASE64` — exactly 32 random bytes encoded as base64

This must be retained independently of both database providers.

### Destinations

Both are required for the scheduled dual-copy workflow:

- `SUPABASE_BACKUP_DATABASE_URL`
- `NEON_BACKUP_DATABASE_URL`

Both URLs must use verified TLS via `sslmode=verify-full`.

Never expose these values through `VITE_` variables or client bundles.

## Workflow

`.github/workflows/appwrite-postgres-backup.yml` runs after a successful `Refresh static-to-live ID map` workflow on `main`.

The sequence is:

1. Download the short-lived verified medicine handoff from the refresh run.
2. Install the isolated backup package dependencies.
3. Validate all source/encryption/destination secrets.
4. Export Appwrite metadata and all remaining rows once.
5. Reuse and verify the weekly medicine handoff.
6. Encrypt every chunk and the manifest locally.
7. Verify the complete encrypted archive locally.
8. Import the exact same encrypted archive into Supabase.
9. Import the exact same encrypted archive into Neon.
10. Read stored bytes back and verify them inside each provider transaction.
11. Delete the runner copy even if a later step fails.

No backup payload or encryption key is retained as a GitHub artifact.

Manual workflow runs require the workflow-run ID of a successful catalog refresh so they can reuse its medicine handoff rather than silently spend another full-catalog read block.

## Consistency model

Appwrite's HTTP pagination APIs are not a transactional point-in-time snapshot.

For live API pagination the exporter:
- holds the initial total constant
- rejects changing totals
- rejects duplicate/missing IDs
- rejects stalled/incomplete pagination
- enforces row ceilings

This detects many concurrent-write problems, but same-count inserts/deletes/updates can still occur between pages. For a strict disaster-recovery snapshot, run the backup during a write-quiescent window.

The medicine rows come from the immediately preceding weekly catalog scan, while other collections are read by the follow-on backup workflow. The encrypted manifest records this mixed-time consistency limitation. Do not describe it as a transactional point-in-time backup.

## Recovery drill

Recovery is intentionally read-only with respect to Appwrite.

To recover a verified encrypted run from either Supabase or Neon:

1. Set `BACKUP_RECOVERY_DATABASE_URL` to that provider with `sslmode=verify-full`.
2. Set `BACKUP_RUN_ID`.
3. Use the same retained `APPWRITE_BACKUP_KEY_BASE64`.
4. Run:

```sh
cd scripts/appwrite-backup
node backup.mjs recover /secure/recovered-run
node backup.mjs verify /secure/recovered-run
```

The recovery command only reconstructs and cryptographically verifies the encrypted archive.

A production Appwrite restore is deliberately **not** automated. Restore into an isolated/staging Appwrite project first, rebuild schema/relationships/indexes, restore IDs and permissions, compare counts and application smoke tests, and only then make a separate production recovery decision.

## Destination outage behavior

Supabase and Neon are independent copies of the same archive.

If either configured destination fails, the backup job is red. The source export should not be repeated just to retry one provider: retry import using the same encrypted archive while the ephemeral runner still exists, or rerun the workflow with the same catalog-refresh handoff if necessary.

Older verified backup runs are never automatically overwritten or pruned by this implementation.

## Current rollout blockers

The connected Supabase project is identified as `edgbirxeafstvqdpxgxv`, but Supabase SQL/control-plane database calls recently returned `ECONNREFUSED` even while the project status reported healthy. No live backup schema/import has therefore been applied or claimed.

The Neon integration requires the actual Neon project/database connection details. No Neon project ID has been invented and no live Neon mutation has been performed.

Until both destination connections and the encryption key are configured and a recovery drill succeeds, this backup system remains staged rather than production-qualified.
