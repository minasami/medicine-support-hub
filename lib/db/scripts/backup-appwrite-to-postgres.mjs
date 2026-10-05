#!/usr/bin/env node
/**
 * Appwrite Databases -> PostgreSQL backup.
 *
 * Designed for Supabase, Neon, or any PostgreSQL 15+ target.
 *
 * Safety:
 * - Requires APPWRITE_API_KEY and at least one configured PostgreSQL target for execution.
 * - SUPABASE_BACKUP_DATABASE_URL + NEON_BACKUP_DATABASE_URL can be set together:
 *   the source is read once and every page is streamed to both targets.
 * - Performs a 1-row-per-collection preflight to estimate Appwrite document reads.
 * - Refuses to exceed --max-reads / APPWRITE_BACKUP_MAX_READS (default 20,000).
 * - Appwrite totals >=5000 are treated as capped/unknown, never exact.
 * - Capped totals require --allow-capped-totals plus the hard runtime read ceiling.
 * - Use --plan for estimate/lower-bound-only mode.
 * - Full snapshots are the default because Appwrite document deletion has no $updatedAt tombstone.
 * - --incremental is opt-in and captures changed/created documents only; it is deletion-blind
 *   and must be restored on top of a prior full snapshot.
 *
 * Examples:
 *   pnpm --filter @workspace/db exec node scripts/backup-appwrite-to-postgres.mjs --plan
 *   APPWRITE_BACKUP_MAX_READS=120000 BACKUP_TARGET_LABEL=supabase \
 *     pnpm --filter @workspace/db exec node scripts/backup-appwrite-to-postgres.mjs \
 *       --allow-capped-totals --max-reads 120000
 *   # Optional changes-only run (deletion-blind):
 *   pnpm --filter @workspace/db exec node scripts/backup-appwrite-to-postgres.mjs \
 *       --incremental --allow-capped-totals --max-reads 20000
 */

import { randomUUID } from "node:crypto";
import pg from "pg";

const { Pool } = pg;

const ENDPOINT = String(
  process.env.APPWRITE_ENDPOINT ||
    process.env.VITE_APPWRITE_ENDPOINT ||
    "https://fra.cloud.appwrite.io/v1",
).replace(/\/$/, "");
const PROJECT_ID =
  process.env.APPWRITE_PROJECT_ID ||
  process.env.VITE_APPWRITE_PROJECT_ID ||
  "6a54ac3a00272c02d6e0";
const API_KEY = String(process.env.APPWRITE_API_KEY || "").trim();
export function configuredTargets() {
  const raw = [
    {
      label: String(process.env.BACKUP_TARGET_LABEL || "postgres").slice(0, 64),
      url: String(process.env.BACKUP_DATABASE_URL || "").trim(),
    },
    {
      label: "supabase",
      url: String(process.env.SUPABASE_BACKUP_DATABASE_URL || "").trim(),
    },
    {
      label: "neon",
      url: String(process.env.NEON_BACKUP_DATABASE_URL || "").trim(),
    },
  ].filter((target) => target.url);

  const seen = new Set();
  return raw.filter((target) => {
    const key = `${target.label}\0${target.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const PAGE_SIZE = 100;
// Live Appwrite responses in this project report total=5000 for collections known
// to be much larger (~86k medicines). Treat >= this sentinel as a lower bound,
// never as an exact count.
export const OBSERVED_TOTAL_CAP = 5000;

function hasFlag(name) {
  return process.argv.includes(name);
}
function argValues(name) {
  const values = [];
  for (let i = 0; i < process.argv.length - 1; i++) {
    if (process.argv[i] === name) values.push(process.argv[i + 1]);
  }
  return values;
}
function argValue(name, fallback = "") {
  return argValues(name).at(-1) || fallback;
}

export function parseBackupOptions(argv = process.argv) {
  const oldArgv = process.argv;
  process.argv = argv;
  try {
    const maxReadsRaw = Number(
      argValue("--max-reads", process.env.APPWRITE_BACKUP_MAX_READS || "20000"),
    );
    if (!Number.isSafeInteger(maxReadsRaw) || maxReadsRaw < 1) {
      throw new Error("--max-reads must be a positive integer");
    }
    return {
      plan: hasFlag("--plan"),
      full: !hasFlag("--incremental"),
      incremental: hasFlag("--incremental"),
      maxReads: maxReadsRaw,
      databaseIds: new Set(argValues("--database")),
      collectionSelectors: new Set(argValues("--collection")),
      allowCappedTotals: hasFlag("--allow-capped-totals"),
    };
  } finally {
    process.argv = oldArgv;
  }
}

function appwriteHeaders() {
  if (!API_KEY) throw new Error("APPWRITE_API_KEY is required.");
  return {
    "X-Appwrite-Project": PROJECT_ID,
    "X-Appwrite-Key": API_KEY,
    "X-SDK-Name": "msh-backup",
    "X-SDK-Version": "1",
    "X-SDK-Platform": "server",
    "X-SDK-Language": "javascript",
    Accept: "application/json",
  };
}

function query(method, attribute, values) {
  const payload = { method };
  if (attribute) payload.attribute = attribute;
  if (values != null) payload.values = Array.isArray(values) ? values : [values];
  return JSON.stringify(payload);
}

function queryString(queries = []) {
  const params = new URLSearchParams();
  for (const q of queries) params.append("queries[]", q);
  return params.toString();
}

async function appwriteGet(path, queries = []) {
  const suffix = queries.length ? `?${queryString(queries)}` : "";
  const response = await fetch(`${ENDPOINT}${path}${suffix}`, {
    headers: appwriteHeaders(),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Appwrite returned non-JSON for ${path}: ${text.slice(0, 200)}`);
  }
  if (!response.ok) {
    throw new Error(
      `Appwrite ${response.status} ${path}: ${String(data?.message || text).slice(0, 300)}`,
    );
  }
  return data;
}

async function listAllMetadata(path, key) {
  const out = [];
  let offset = 0;
  for (;;) {
    const data = await appwriteGet(path, [
      query("limit", null, [100]),
      query("offset", null, [offset]),
    ]);
    const rows = Array.isArray(data?.[key]) ? data[key] : [];
    out.push(...rows);
    if (rows.length < 100) break;
    offset += rows.length;
    if (offset > 100000) throw new Error(`Metadata pagination safety limit exceeded for ${path}`);
  }
  return out;
}

export function collectionSelected(databaseId, collectionId, options) {
  if (options.databaseIds.size && !options.databaseIds.has(databaseId)) return false;
  if (!options.collectionSelectors.size) return true;
  return (
    options.collectionSelectors.has(`${databaseId}:${collectionId}`) ||
    options.collectionSelectors.has(collectionId)
  );
}

async function discoverCollections(options) {
  const databases = await listAllMetadata("/databases", "databases");
  const selected = [];
  for (const database of databases) {
    if (options.databaseIds.size && !options.databaseIds.has(database.$id)) continue;
    const collections = await listAllMetadata(
      `/databases/${encodeURIComponent(database.$id)}/collections`,
      "collections",
    );
    for (const collection of collections) {
      if (!collectionSelected(database.$id, collection.$id, options)) continue;
      selected.push({ database, collection });
    }
  }
  return selected;
}

function documentQueries({ since = null, limit = PAGE_SIZE, cursor = null } = {}) {
  const queries = [
    query("limit", null, [limit]),
    query("orderAsc", "$id"),
  ];
  if (since) queries.push(query("greaterThan", "$updatedAt", [since]));
  if (cursor) queries.push(query("cursorAfter", null, [cursor]));
  return queries;
}

async function preflightCollection(databaseId, collectionId, since) {
  const data = await appwriteGet(
    `/databases/${encodeURIComponent(databaseId)}/collections/${encodeURIComponent(collectionId)}/documents`,
    documentQueries({ since, limit: 1 }),
  );
  const reportedTotal = Number(data?.total || 0);
  return {
    total: reportedTotal,
    totalIsCapped: reportedTotal >= OBSERVED_TOTAL_CAP,
    probeReads: Array.isArray(data?.documents) && data.documents.length ? 1 : 0,
  };
}

const SCHEMA_SQL = `
create schema if not exists msh_backup;
revoke all on schema msh_backup from public;

create table if not exists msh_backup.snapshots (
  snapshot_id uuid primary key,
  source_project_id text not null,
  source_endpoint text not null,
  target_label text not null,
  mode text not null check (mode in ('full','incremental')),
  since_at timestamptz,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  status text not null check (status in ('running','complete','failed')),
  planned_document_reads bigint not null default 0,
  actual_documents bigint not null default 0,
  database_count integer not null default 0,
  collection_count integer not null default 0,
  error_text text,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists snapshots_completed_idx
  on msh_backup.snapshots(source_project_id, status, completed_at desc);

create table if not exists msh_backup.collections (
  snapshot_id uuid not null references msh_backup.snapshots(snapshot_id) on delete cascade,
  database_id text not null,
  collection_id text not null,
  database_name text,
  collection_name text,
  collection_metadata jsonb not null,
  attributes jsonb not null default '[]'::jsonb,
  indexes jsonb not null default '[]'::jsonb,
  planned_documents bigint not null default 0,
  backed_up_documents bigint not null default 0,
  primary key(snapshot_id, database_id, collection_id)
);

create table if not exists msh_backup.documents (
  snapshot_id uuid not null references msh_backup.snapshots(snapshot_id) on delete cascade,
  database_id text not null,
  collection_id text not null,
  document_id text not null,
  created_at timestamptz,
  updated_at timestamptz,
  permissions jsonb not null default '[]'::jsonb,
  document_json jsonb not null,
  primary key(snapshot_id, database_id, collection_id, document_id)
);

create index if not exists documents_lookup_idx
  on msh_backup.documents(database_id, collection_id, document_id);
create index if not exists documents_updated_idx
  on msh_backup.documents(database_id, collection_id, updated_at desc);

revoke all on all tables in schema msh_backup from public;
`;

async function latestCompletedSnapshot(pool) {
  const { rows } = await pool.query(
    `select snapshot_id, started_at, completed_at
       from msh_backup.snapshots
      where source_project_id = $1
        and status = 'complete'
      order by completed_at desc
      limit 1`,
    [PROJECT_ID],
  );
  return rows[0] || null;
}

async function insertSnapshot(target, snapshot) {
  await target.pool.query(
    `insert into msh_backup.snapshots(
       snapshot_id, source_project_id, source_endpoint, target_label,
       mode, since_at, status, planned_document_reads,
       database_count, collection_count, metadata
     ) values ($1,$2,$3,$4,$5,$6,'running',$7,$8,$9,$10::jsonb)`,
    [
      snapshot.id,
      PROJECT_ID,
      ENDPOINT,
      target.label,
      snapshot.mode,
      snapshot.since,
      snapshot.plannedReads,
      snapshot.databaseCount,
      snapshot.collectionCount,
      JSON.stringify(snapshot.metadata || {}),
    ],
  );
}

async function failSnapshot(target, snapshotId, error) {
  await target.pool.query(
    `update msh_backup.snapshots
        set status='failed', completed_at=now(), error_text=$2
      where snapshot_id=$1`,
    [snapshotId, String(error?.message || error).slice(0, 4000)],
  ).catch(() => {});
}

async function completeSnapshot(target, snapshotId, actualDocuments) {
  const { rows } = await target.pool.query(
    `select count(*)::bigint as document_count
       from msh_backup.documents
      where snapshot_id=$1`,
    [snapshotId],
  );
  const storedDocuments = Number(rows[0]?.document_count || 0);
  if (storedDocuments !== actualDocuments) {
    throw new Error(
      `Target verification failed: expected ${actualDocuments} documents, found ${storedDocuments}.`,
    );
  }

  await target.pool.query(
    `update msh_backup.snapshots
        set status='complete', completed_at=now(), actual_documents=$2,
            metadata = metadata || $3::jsonb
      where snapshot_id=$1`,
    [
      snapshotId,
      actualDocuments,
      JSON.stringify({ target_verified_documents: storedDocuments }),
    ],
  );
}

async function loadCollectionMetadata(item) {
  const dbId = item.database.$id;
  const collectionId = item.collection.$id;
  const [attributes, indexes] = await Promise.all([
    listAllMetadata(
      `/databases/${encodeURIComponent(dbId)}/collections/${encodeURIComponent(collectionId)}/attributes`,
      "attributes",
    ),
    listAllMetadata(
      `/databases/${encodeURIComponent(dbId)}/collections/${encodeURIComponent(collectionId)}/indexes`,
      "indexes",
    ),
  ]);
  return { attributes, indexes };
}

async function writeCollectionMetadata(targets, snapshotId, item, plan, metadata) {
  const dbId = item.database.$id;
  const collectionId = item.collection.$id;
  await Promise.all(targets.map((target) => target.pool.query(
    `insert into msh_backup.collections(
       snapshot_id, database_id, collection_id, database_name, collection_name,
       collection_metadata, attributes, indexes, planned_documents
     ) values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9)
     on conflict (snapshot_id, database_id, collection_id) do update set
       collection_metadata=excluded.collection_metadata,
       attributes=excluded.attributes,
       indexes=excluded.indexes,
       planned_documents=excluded.planned_documents`,
    [
      snapshotId,
      dbId,
      collectionId,
      item.database.name || dbId,
      item.collection.name || collectionId,
      JSON.stringify(item.collection),
      JSON.stringify(metadata.attributes),
      JSON.stringify(metadata.indexes),
      plan.total,
    ],
  ))));
}

async function insertDocumentPage(targets, snapshotId, databaseId, collectionId, docs) {
  if (!docs.length) return;
  await Promise.all(targets.map((target) => target.pool.query(
    `insert into msh_backup.documents(
       snapshot_id, database_id, collection_id, document_id,
       created_at, updated_at, permissions, document_json
     )
     select
       $1::uuid,
       $2::text,
       $3::text,
       d->>'$id',
       nullif(d->>'$createdAt','')::timestamptz,
       nullif(d->>'$updatedAt','')::timestamptz,
       coalesce(d->'$permissions','[]'::jsonb),
       d
     from jsonb_array_elements($4::jsonb) d
     on conflict (snapshot_id, database_id, collection_id, document_id)
     do update set
       created_at=excluded.created_at,
       updated_at=excluded.updated_at,
       permissions=excluded.permissions,
       document_json=excluded.document_json`,
    [snapshotId, databaseId, collectionId, JSON.stringify(docs)],
  )));
}

async function backupDocuments(targets, snapshotId, item, since, maxReads, counters) {
  const dbId = item.database.$id;
  const collectionId = item.collection.$id;
  let cursor = null;
  let backedUp = 0;

  for (;;) {
    if (counters.documentReads >= maxReads) {
      throw new Error(
        `Read budget reached at ${counters.documentReads}/${maxReads}; refusing further Appwrite document reads.`,
      );
    }
    const remaining = maxReads - counters.documentReads;
    const limit = Math.min(PAGE_SIZE, remaining);
    const data = await appwriteGet(
      `/databases/${encodeURIComponent(dbId)}/collections/${encodeURIComponent(collectionId)}/documents`,
      documentQueries({ since, limit, cursor }),
    );
    const docs = Array.isArray(data?.documents) ? data.documents : [];
    counters.documentReads += docs.length;
    backedUp += docs.length;

    await insertDocumentPage(targets, snapshotId, dbId, collectionId, docs);

    if (docs.length < limit) break;
    const next = docs.at(-1)?.$id;
    if (!next || next === cursor) {
      throw new Error(`Cursor did not advance for ${dbId}/${collectionId}`);
    }
    cursor = next;
  }

  await Promise.all(targets.map((target) => target.pool.query(
    `update msh_backup.collections
        set backed_up_documents=$4
      where snapshot_id=$1 and database_id=$2 and collection_id=$3`,
    [snapshotId, dbId, collectionId, backedUp],
  )));
  return backedUp;
}

export function computeBackupPlan(collectionPlans, maxReads) {
  const lowerBoundReads = collectionPlans.reduce(
    (sum, row) => sum + Number(row.total || 0),
    0,
  );
  const probeReads = collectionPlans.reduce(
    (sum, row) => sum + Number(row.probeReads || 0),
    0,
  );
  const cappedCollections = collectionPlans
    .filter((row) => row.totalIsCapped === true || Number(row.total || 0) >= OBSERVED_TOTAL_CAP)
    .map((row) => ({
      database_id: row.item?.database?.$id || row.database_id || null,
      collection_id: row.item?.collection?.$id || row.collection_id || null,
      reported_total: Number(row.total || 0),
    }));
  const hasCappedTotals = cappedCollections.length > 0;
  const lowerBoundTotalReads = lowerBoundReads + probeReads;
  return {
    plannedReads: hasCappedTotals ? null : lowerBoundReads,
    lowerBoundReads,
    probeReads,
    estimatedTotalReads: hasCappedTotals ? null : lowerBoundTotalReads,
    lowerBoundTotalReads,
    hasCappedTotals,
    cappedCollections,
    withinBudget:
      lowerBoundTotalReads > maxReads
        ? false
        : hasCappedTotals
          ? null
          : true,
  };
}

async function openTargets(options) {
  if (options.plan) return [];
  const configs = configuredTargets();
  if (!configs.length) {
    throw new Error(
      "Configure BACKUP_DATABASE_URL, SUPABASE_BACKUP_DATABASE_URL, or NEON_BACKUP_DATABASE_URL unless --plan is used.",
    );
  }

  const targets = [];
  try {
    for (const config of configs) {
      const pool = new Pool({
        connectionString: config.url,
        max: 2,
        ssl: /localhost|127\.0\.0\.1/.test(config.url)
          ? undefined
          : { rejectUnauthorized: true },
      });
      await pool.query(SCHEMA_SQL);
      const previous = await latestCompletedSnapshot(pool);
      targets.push({ label: config.label, pool, previous });
    }
    return targets;
  } catch (error) {
    await Promise.all(targets.map((target) => target.pool.end().catch(() => {})));
    throw error;
  }
}

function incrementalWatermark(targets, options) {
  if (!options.incremental) return null;
  if (!targets.length) return null;

  const missing = targets.filter((target) => !target.previous?.started_at);
  if (missing.length) {
    throw new Error(
      `Incremental backup requires a previous complete snapshot in every target. Missing: ${missing
        .map((target) => target.label)
        .join(", ")}. Run a full snapshot first.`,
    );
  }

  // Use the earliest prior target start so every destination receives all changes
  // it could possibly be missing. Duplicate upserts within a snapshot are harmless.
  return targets
    .map((target) => new Date(target.previous.started_at).getTime())
    .reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY);
}

async function main() {
  const options = parseBackupOptions();
  if (!API_KEY) throw new Error("APPWRITE_API_KEY is required.");

  let targets = [];
  try {
    targets = await openTargets(options);
    const watermarkMs = incrementalWatermark(targets, options);
    const since = Number.isFinite(watermarkMs)
      ? new Date(watermarkMs).toISOString()
      : null;

    if (options.plan && options.incremental) {
      console.warn(
        "[appwrite-backup] --plan is source-only and does not inspect target history; incremental planning is reported as a full-source lower bound.",
      );
    }

    const selected = await discoverCollections(options);
    const plans = [];
    for (const item of selected) {
      const probe = await preflightCollection(
        item.database.$id,
        item.collection.$id,
        since,
      );
      plans.push({ ...probe, item });
    }

    const plan = computeBackupPlan(plans, options.maxReads);
    const mode = options.incremental && since ? "incremental" : "full";

    console.log(
      JSON.stringify(
        {
          targets: targets.map((target) => target.label),
          mode,
          since,
          databases: [...new Set(selected.map((x) => x.database.$id))].length,
          collections: selected.length,
          planned_document_reads: plan.plannedReads,
          lower_bound_document_reads: plan.lowerBoundReads,
          preflight_probe_reads: plan.probeReads,
          estimated_total_reads: plan.estimatedTotalReads,
          lower_bound_total_reads: plan.lowerBoundTotalReads,
          capped_total_detected: plan.hasCappedTotals,
          capped_collections: plan.cappedCollections,
          max_reads: options.maxReads,
          within_budget: plan.withinBudget,
          deletion_blind: mode === "incremental",
          restore_requirement:
            mode === "incremental"
              ? "Replay on top of a previous full snapshot; deletions since that full snapshot are not represented."
              : "Standalone current-state snapshot.",
          collections_detail: plans.map((p) => ({
            database_id: p.item.database.$id,
            collection_id: p.item.collection.$id,
            documents_lower_bound: p.total,
            total_is_capped: p.totalIsCapped,
          })),
        },
        null,
        2,
      ),
    );

    if (options.plan) return;
    if (plan.hasCappedTotals && !options.allowCappedTotals) {
      throw new Error(
        "Appwrite reported capped collection totals (>=5000), so full read cost is unknown. " +
        "Re-run with --allow-capped-totals AND a deliberate --max-reads value; the runtime guard will hard-stop at that ceiling.",
      );
    }
    if (plan.withinBudget === false) {
      throw new Error(
        `Known Appwrite read lower bound (${plan.lowerBoundTotalReads}) exceeds budget (${options.maxReads}).`,
      );
    }

    const snapshotId = randomUUID();
    const snapshotBase = {
      id: snapshotId,
      mode,
      since,
      plannedReads: plan.plannedReads ?? plan.lowerBoundReads,
      databaseCount: new Set(selected.map((x) => x.database.$id)).size,
      collectionCount: selected.length,
      metadata: {
        preflight_probe_reads: plan.probeReads,
        capped_total_detected: plan.hasCappedTotals,
        capped_collections: plan.cappedCollections,
        deletion_blind: mode === "incremental",
        base_full_snapshot_required: mode === "incremental",
      },
    };

    await Promise.all(
      targets.map((target) =>
        insertSnapshot(target, {
          ...snapshotBase,
          metadata: {
            ...snapshotBase.metadata,
            previous_snapshot_id: target.previous?.snapshot_id || null,
          },
        }),
      ),
    );

    let actualDocuments = 0;
    const counters = { documentReads: plan.probeReads };
    try {
      for (let i = 0; i < plans.length; i++) {
        const p = plans[i];
        const label = `${p.item.database.$id}/${p.item.collection.$id}`;
        console.log(
          `[${i + 1}/${plans.length}] backing up ${label} (reported lower bound ${p.total}${p.totalIsCapped ? "+" : ""})`,
        );
        const metadata = await loadCollectionMetadata(p.item);
        await writeCollectionMetadata(
          targets,
          snapshotId,
          p.item,
          p,
          metadata,
        );
        actualDocuments += await backupDocuments(
          targets,
          snapshotId,
          p.item,
          since,
          options.maxReads,
          counters,
        );
      }

      await Promise.all(
        targets.map((target) =>
          completeSnapshot(target, snapshotId, actualDocuments),
        ),
      );
      console.log(
        JSON.stringify(
          {
            success: true,
            snapshot_id: snapshotId,
            targets: targets.map((target) => target.label),
            mode,
            backed_up_documents: actualDocuments,
            appwrite_document_reads_including_preflight:
              counters.documentReads,
          },
          null,
          2,
        ),
      );
    } catch (error) {
      await Promise.all(
        targets.map((target) => failSnapshot(target, snapshotId, error)),
      );
      throw error;
    }
  } finally {
    await Promise.all(
      targets.map((target) => target.pool.end().catch(() => {})),
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error("[appwrite-backup]", error?.stack || error);
    process.exitCode = 1;
  });
}
