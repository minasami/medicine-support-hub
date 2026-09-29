# Appwrite database backups to PostgreSQL

Medicine Support Hub can back up Appwrite Databases into either Supabase, Neon, or another PostgreSQL 15+ database using the same portable schema.

The backup command lives at `lib/db/scripts/backup-appwrite-to-postgres.mjs`.

## Safety model

The backup deliberately treats Appwrite database reads as a scarce production resource.

- `--plan` performs metadata discovery plus a one-document probe per non-empty collection.
- In this Appwrite project, list responses for large collections report `total=5000` even when the collection is much larger. Any reported total of 5,000 or more is therefore treated as a **capped lower bound**, not an exact count.
- A backup containing a capped collection will not start unless `--allow-capped-totals` is supplied.
- `--max-reads N` / `APPWRITE_BACKUP_MAX_READS` is a hard runtime document-read ceiling. The backup stops and marks its target snapshot failed before crossing it.
- Appwrite requests are tagged `x-sdk-name=msh-backup` so authoritative Appwrite usage can identify backup traffic.

The default read ceiling is 20,000, intentionally below the known ~86k medicine catalog size. A first full backup therefore requires a deliberate larger ceiling.

Use a **dedicated read-only Appwrite API key** for backups. It needs only the scopes required to enumerate/read database metadata and documents (database/collection/attribute/index/document read scopes). Do not reuse an admin or write-capable application key. Rotate/revoke the backup key independently if the backup runner is retired.

## Snapshot semantics

**Full snapshots are the default.** They contain every document returned by every selected collection, plus collection metadata, attributes, indexes, permissions, timestamps, and the raw document JSON.

Incremental mode is opt-in with `--incremental`. It filters by `$updatedAt` using the previous successful snapshot's **start time**, which provides a safe overlap for writes that occur while the previous scan is running.

Incremental snapshots are **deletion-blind** because Appwrite does not expose deleted documents as `$updatedAt` tombstones. They are changes-only backups and must be replayed on top of a prior full snapshot. Use periodic full snapshots as restore anchors.

A full scan is also not an Appwrite-wide transactional snapshot: collections are read sequentially, so documents can change while a long backup is running. The backup preserves each document's Appwrite `$updatedAt` timestamp and the snapshot start/completion times so restore/audit tooling can identify this window. For strict point-in-time guarantees, use Appwrite's native backup/restore capability in addition to these independent PostgreSQL copies.

## PostgreSQL schema

The target database receives an isolated `msh_backup` schema:

- `msh_backup.snapshots` — run status, source project, mode, watermarks and read-budget metadata.
- `msh_backup.collections` — raw collection metadata, attributes, indexes, and per-collection counts.
- `msh_backup.documents` — raw JSONB documents with Appwrite IDs, timestamps and permissions.

Nothing in the target application's existing public schema is modified. The script explicitly revokes `PUBLIC` access to the `msh_backup` schema and its tables. Do not add `msh_backup` to Supabase's exposed Data API schemas.

Before a run is marked `complete`, the script recounts the stored documents for that snapshot and requires the target count to match the number written.

## Commands

Plan the current source without writing a backup:

```bash
APPWRITE_API_KEY=... pnpm run backup:appwrite:plan
```

Create a full snapshot in Supabase:

```bash
APPWRITE_API_KEY=... \
BACKUP_DATABASE_URL='postgresql://...' \
BACKUP_TARGET_LABEL=supabase \
pnpm run backup:appwrite -- --allow-capped-totals --max-reads 150000
```

Create a Neon-only snapshot by changing only the target connection string/label:

```bash
APPWRITE_API_KEY=... \
BACKUP_DATABASE_URL='postgresql://...' \
BACKUP_TARGET_LABEL=neon \
pnpm run backup:appwrite -- --allow-capped-totals --max-reads 150000
```

Optional changes-only run:

```bash
APPWRITE_API_KEY=... \
BACKUP_DATABASE_URL='postgresql://...' \
BACKUP_TARGET_LABEL=supabase \
pnpm run backup:appwrite -- --incremental --allow-capped-totals --max-reads 20000
```

Filters are repeatable:

```bash
pnpm run backup:appwrite -- \
  --database medicine_support_hub \
  --collection medicine_support_hub:prescriptions \
  --collection medicine_support_hub:orders \
  --allow-capped-totals \
  --max-reads 5000
```

## Production rollout

Do not schedule the first full backup until the target connection has been tested and the Appwrite read budget for that billing cycle is confirmed. After the first successful full snapshot, use incrementals only as supplemental recovery points and periodically create another full anchor.

For two independent destinations, prefer setting both `SUPABASE_BACKUP_DATABASE_URL` and `NEON_BACKUP_DATABASE_URL` in the **same run**. Appwrite is scanned once and each page is streamed to both targets, so maintaining two copies does not double the source read cost. Each destination still keeps and verifies its own snapshot history.

```bash
APPWRITE_API_KEY=... \
SUPABASE_BACKUP_DATABASE_URL='postgresql://...' \
NEON_BACKUP_DATABASE_URL='postgresql://...' \
pnpm run backup:appwrite -- --allow-capped-totals --max-reads 150000
```

The legacy single-target `BACKUP_DATABASE_URL` + `BACKUP_TARGET_LABEL` form remains supported.


## Manual GitHub Actions runner

The draft includes `.github/workflows/appwrite-postgres-backup.yml`. It is **workflow-dispatch only**; there is no recurring schedule until both destinations and the read budget have been verified.

Repository secrets expected:

- `APPWRITE_BACKUP_API_KEY` — dedicated read-only Appwrite key.
- `SUPABASE_BACKUP_DATABASE_URL` — privileged PostgreSQL connection used only by the backup runner.
- `NEON_BACKUP_DATABASE_URL` — privileged PostgreSQL connection used only by the backup runner.
- `APPWRITE_PROJECT_ID` is optional; the Medicine Support Hub project ID is the workflow fallback.

The workflow accepts:
- `mode=plan|full|incremental`
- `max_reads` hard source-read ceiling
- `allow_capped_totals` explicit acknowledgement for capped/unknown Appwrite totals

Start with `mode=plan`. The 2026-09-29 live inventory reported a raw lower bound of 17,449 documents. Replacing Appwrite's capped `medicines=5000` value with the known ~85,895 catalog gives a practical floor of about 98,344 documents; `platform_taxonomy` is the only other collection still capped/unknown above 5,000. A **150,000-read ceiling** is therefore the initial full-backup example, not an estimate of expected consumption. The runtime guard will stop before crossing it.
