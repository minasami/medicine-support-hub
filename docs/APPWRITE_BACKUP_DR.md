# Appwrite disaster-recovery backups

Medicine Support Hub keeps Appwrite as its operational database service, but disaster-recovery snapshots are copied into PostgreSQL so Appwrite read exhaustion or an Appwrite outage does not remove the only recoverable copy.

The same immutable snapshot is written to:
- Supabase Postgres
- Neon Postgres

Both targets use the private `msh_appwrite_backup` schema.

The Appwrite project currently contains five databases. The backup includes every non-test database by default:
- `medicine_support_hub`
- `public`
- `6a6109ba0000a7ddc1d2` (`Supabase Migration`, currently empty)
- `6a6b3d9e003c8cdb54c1` (`donation_listings`, currently empty)

The explicit `Test` database (`6a6b3a780027d54e9b36`) is excluded by default. Override `APPWRITE_BACKUP_EXCLUDE_DATABASES` only when a test snapshot is intentionally required.

## Why medicines reuse the weekly catalog export

The medicines collection is roughly 86k rows. A separate full backup scan would consume another catalog-sized Appwrite read block.

The weekly `Refresh static-to-live ID map` workflow already performs the expensive full medicine scan. `scripts/export-appwrite-medicines.mjs` now emits:

- `scripts/reports/appwrite-medicines-export.json` — publication-oriented subset
- `scripts/reports/appwrite-medicines-raw.ndjson.gz` — complete raw Appwrite documents for backup

The backup workflow consumes the raw artifact and reads the remaining collections once.

## Backup format

`scripts/export-appwrite-backup.mjs` creates a gzip-compressed portable PostgreSQL SQL stream.

Tables:

- `msh_appwrite_backup.backup_runs`
- `msh_appwrite_backup.backup_databases`
- `msh_appwrite_backup.backup_collections`
- `msh_appwrite_backup.backup_documents`

Each document row preserves:

- source database ID
- source collection ID
- Appwrite document ID
- Appwrite created/updated timestamps
- Appwrite document permissions
- complete raw document JSON

Each database row preserves database metadata and aggregate counts. Each collection row preserves Appwrite collection metadata, attributes and indexes plus a SHA-256 digest over the exported document stream.

Snapshots are append-only. A backup run never overwrites an older run.

## Required GitHub secrets

### Source

`APPWRITE_BACKUP_API_KEY`

Create a dedicated Appwrite server key with only the scopes needed for backup:

- `databases.read`
- `collections.read`
- `attributes.read`
- `indexes.read`
- `documents.read`

Do not reuse a write-capable application key.

### Targets

Configure at least one; configure both for dual-copy DR:

- `SUPABASE_BACKUP_DATABASE_URL`
- `NEON_BACKUP_DATABASE_URL`

Use PostgreSQL connection URLs for server-side backup jobs only. Never expose them to web/mobile bundles.

## Scheduling

`.github/workflows/appwrite-postgres-backup.yml` starts automatically only after a successful scheduled `Refresh static-to-live ID map` run on `main`.

A manual backup requires a successful catalog-refresh workflow run ID so the backup can reuse its raw medicine artifact. This deliberately prevents a manual backup from silently triggering another 86k-row medicine scan.

## Security

The backup schema is not part of the application API surface.

The archive SQL:
- creates a dedicated schema
- revokes access from `PUBLIC`
- also revokes `anon` and `authenticated` when those Supabase roles exist
- contains patient/account/private collection data, so the generated SQL archive is not uploaded as a retained GitHub artifact
- uploads only the non-sensitive manifest after both target loads

GitHub secrets are passed only to server-side workflow steps.

## Verification

Each target load must end with a `complete` row in `backup_runs`. The workflow verifies:

```sql
select status, collection_count, document_count
from msh_appwrite_backup.backup_runs
where run_id = '<manifest run id>';
```

Expected status: `complete`.

For stronger periodic verification:

```sql
select
  r.run_id,
  r.completed_at,
  r.database_count,
  r.collection_count,
  r.document_count,
  count(distinct d.database_id) as stored_databases,
  count(distinct (d.database_id, d.collection_id)) as stored_collections,
  count(*) as stored_documents
from msh_appwrite_backup.backup_runs r
join msh_appwrite_backup.backup_documents d using (run_id)
where r.status = 'complete'
group by r.run_id, r.completed_at, r.collection_count, r.document_count
order by r.completed_at desc
limit 10;
```

`stored_databases`, `stored_collections` and `stored_documents` should match the run metadata for non-empty databases/collections; empty database metadata is verified in `backup_databases`.

## Restore procedure

Restoration is intentionally manual and two-stage.

1. Pick a completed backup run in Supabase or Neon.
2. Export its collection metadata and documents to an isolated restore workspace.
3. Restore into a new/staging Appwrite database first.
4. Validate counts, sampled hashes, permissions and application smoke tests.
5. Only after validation, promote/copy into the production database.

Do **not** restore directly over the live Appwrite database.

Example extraction query:

```sql
select
  database_id,
  collection_id,
  document_id,
  created_at,
  updated_at,
  permissions,
  document
from msh_appwrite_backup.backup_documents
where run_id = '<run id>'
order by collection_id, document_id;
```

The raw document JSON includes Appwrite system fields. A restore tool must strip immutable system fields before `createDocument` while explicitly restoring the original `document_id` and permissions.

## Failure behavior

A failed target load does not mark or delete older backups.

If Supabase is unavailable but Neon is configured, the workflow currently fails the Supabase step and stops. Re-run after recovery. This is deliberate: a scheduled DR job should be visibly red if either configured redundancy target is stale.

The weekly medicine raw artifact is retained only long enough for the backup job to consume it.
