#!/usr/bin/env node
/**
 * Export all non-test Appwrite databases into a portable PostgreSQL archive.
 *
 * The output is a gzip-compressed SQL stream that can be applied unchanged to
 * Supabase Postgres and Neon Postgres. It stores immutable backup runs in the
 * private `msh_appwrite_backup` schema.
 *
 * The primary medicine collection is sourced from the raw archive emitted by
 * export-appwrite-medicines.mjs, so the weekly backup reuses the catalog scan
 * instead of rereading ~86k medicine documents.
 *
 * Required env:
 *   APPWRITE_API_KEY
 *
 * Optional env:
 *   APPWRITE_ENDPOINT
 *   APPWRITE_PROJECT_ID
 *   APPWRITE_BACKUP_MAX_DOCS              max docs per collection, default 500000
 *   APPWRITE_BACKUP_EXCLUDE_DATABASES     comma-separated DB IDs; defaults to Test DB
 *   APPWRITE_BACKUP_EXCLUDE_COLLECTIONS   comma-separated collection IDs
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { createHash, randomUUID } from "node:crypto";
import { createGunzip, createGzip } from "node:zlib";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function argValue(flag, fallback = "") {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const ENDPOINT = String(
  process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1",
).replace(/\/$/, "");
const PROJECT = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const API_KEY = String(process.env.APPWRITE_API_KEY || "").trim();
const MAX_DOCS = Math.max(
  1,
  Number(process.env.APPWRITE_BACKUP_MAX_DOCS || "500000"),
);
const EXCLUDE_DATABASES = new Set(
  String(
    process.env.APPWRITE_BACKUP_EXCLUDE_DATABASES ||
      "6a6b3a780027d54e9b36",
  )
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const EXCLUDE_COLLECTIONS = new Set(
  String(process.env.APPWRITE_BACKUP_EXCLUDE_COLLECTIONS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

const MEDICINE_DB = "medicine_support_hub";
const MEDICINE_COLLECTION = "medicines";
const MEDICINE_RAW = path.resolve(
  root,
  argValue(
    "--medicine-raw",
    "scripts/reports/appwrite-medicines-raw.ndjson.gz",
  ),
);
const OUTPUT = path.resolve(
  root,
  argValue("--output", "artifacts/appwrite-backup.sql.gz"),
);

function query(method, attribute, values) {
  return JSON.stringify(
    attribute == null ? { method, values } : { method, attribute, values },
  );
}

function appwriteHeaders() {
  return {
    "X-Appwrite-Project": PROJECT,
    "X-Appwrite-Key": API_KEY,
    "X-SDK-Name": "msh-backup",
    "X-SDK-Version": "1",
    "X-SDK-Platform": "server",
    "X-SDK-Language": "javascript",
    Accept: "application/json",
  };
}

async function appwriteGet(resource, queries = []) {
  const qs = queries
    .map((value) => `queries[]=${encodeURIComponent(value)}`)
    .join("&");
  const response = await fetch(
    `${ENDPOINT}${resource}${qs ? `?${qs}` : ""}`,
    {
      headers: appwriteHeaders(),
      signal: AbortSignal.timeout(30000),
    },
  );
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }
  if (!response.ok) {
    throw new Error(
      `Appwrite ${response.status} ${resource}: ${String(
        data?.message || text,
      ).slice(0, 300)}`,
    );
  }
  return data;
}

async function listPaged(resource, property) {
  const rows = [];
  let offset = 0;
  for (;;) {
    const page = await appwriteGet(resource, [
      query("limit", null, [100]),
      query("offset", null, [offset]),
    ]);
    const chunk = page[property] || [];
    rows.push(...chunk);
    if (chunk.length < 100) break;
    offset += chunk.length;
  }
  return rows;
}

async function listDatabases() {
  return listPaged("/databases", "databases");
}

async function listCollections(databaseId) {
  return listPaged(
    `/databases/${encodeURIComponent(databaseId)}/collections`,
    "collections",
  );
}

async function collectionMetadata(databaseId, collection) {
  const base = `/databases/${encodeURIComponent(
    databaseId,
  )}/collections/${encodeURIComponent(collection.$id)}`;
  const [attributes, indexes] = await Promise.all([
    listPaged(`${base}/attributes`, "attributes"),
    listPaged(`${base}/indexes`, "indexes"),
  ]);
  return {
    collection: {
      $id: collection.$id,
      name: collection.name,
      permissions: collection.$permissions || [],
      documentSecurity: Boolean(collection.documentSecurity),
      enabled: collection.enabled !== false,
    },
    attributes,
    indexes,
  };
}

async function* listDocuments(databaseId, collectionId) {
  let cursor = null;
  let seen = 0;
  for (;;) {
    const queries = [
      query("limit", null, [100]),
      query("orderAsc", "$id"),
      ...(cursor ? [query("cursorAfter", null, [cursor])] : []),
    ];
    const page = await appwriteGet(
      `/databases/${encodeURIComponent(
        databaseId,
      )}/collections/${encodeURIComponent(collectionId)}/documents`,
      queries,
    );
    const docs = page.documents || [];
    for (const doc of docs) {
      seen += 1;
      if (seen > MAX_DOCS) {
        throw new Error(
          `Collection ${databaseId}/${collectionId} exceeded APPWRITE_BACKUP_MAX_DOCS=${MAX_DOCS}`,
        );
      }
      yield doc;
    }
    if (docs.length < 100) break;
    const next = docs.at(-1)?.$id;
    if (!next || next === cursor) {
      throw new Error(
        `Cursor did not advance for ${databaseId}/${collectionId}`,
      );
    }
    cursor = next;
  }
}

async function* medicineDocuments() {
  if (!fs.existsSync(MEDICINE_RAW)) {
    throw new Error(
      `Missing medicine raw archive: ${MEDICINE_RAW}. Run export-appwrite-medicines.mjs first.`,
    );
  }
  const input = fs.createReadStream(MEDICINE_RAW).pipe(createGunzip());
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let seen = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    seen += 1;
    if (seen > MAX_DOCS) {
      throw new Error(
        `Medicines archive exceeded APPWRITE_BACKUP_MAX_DOCS=${MAX_DOCS}`,
      );
    }
    yield JSON.parse(line);
  }
}

export function sqlString(value) {
  if (value == null) return "NULL";
  return `'${String(value)
    .replaceAll("\u0000", "")
    .replaceAll("'", "''")}'`;
}

export function jsonSql(value) {
  return `${sqlString(JSON.stringify(value ?? null))}::jsonb`;
}

export function normalizeTimestamp(value) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function documentValue(runId, databaseId, collectionId, doc) {
  return `(${sqlString(runId)}::uuid,${sqlString(
    databaseId,
  )},${sqlString(collectionId)},${sqlString(doc.$id)},${sqlString(
    normalizeTimestamp(doc.$createdAt),
  )}::timestamptz,${sqlString(
    normalizeTimestamp(doc.$updatedAt),
  )}::timestamptz,${jsonSql(doc.$permissions || [])},${jsonSql(doc)})`;
}

export const SCHEMA_SQL = `
create schema if not exists msh_appwrite_backup;

create table if not exists msh_appwrite_backup.backup_runs(
  run_id uuid primary key,
  source_project_id text not null,
  started_at timestamptz not null,
  completed_at timestamptz,
  status text not null check(status in ('running','complete','failed')),
  database_count integer not null default 0,
  collection_count integer not null default 0,
  document_count bigint not null default 0,
  notes text
);

create table if not exists msh_appwrite_backup.backup_databases(
  run_id uuid not null references msh_appwrite_backup.backup_runs(run_id) on delete cascade,
  database_id text not null,
  database_name text not null,
  enabled boolean not null,
  collection_count integer not null default 0,
  document_count bigint not null default 0,
  metadata jsonb not null,
  primary key(run_id, database_id)
);

create table if not exists msh_appwrite_backup.backup_collections(
  run_id uuid not null,
  database_id text not null,
  collection_id text not null,
  collection_name text not null,
  source_mode text not null,
  document_count bigint not null default 0,
  content_sha256 text not null default '',
  metadata jsonb not null,
  primary key(run_id, database_id, collection_id),
  foreign key(run_id, database_id)
    references msh_appwrite_backup.backup_databases(run_id, database_id)
    on delete cascade
);

create table if not exists msh_appwrite_backup.backup_documents(
  run_id uuid not null,
  database_id text not null,
  collection_id text not null,
  document_id text not null,
  created_at timestamptz,
  updated_at timestamptz,
  permissions jsonb not null default '[]'::jsonb,
  document jsonb not null,
  primary key(run_id, database_id, collection_id, document_id),
  foreign key(run_id, database_id, collection_id)
    references msh_appwrite_backup.backup_collections(run_id, database_id, collection_id)
    on delete cascade
);

create index if not exists backup_documents_lookup_idx
  on msh_appwrite_backup.backup_documents(
    database_id, collection_id, document_id, run_id
  );
create index if not exists backup_documents_updated_idx
  on msh_appwrite_backup.backup_documents(
    database_id, collection_id, updated_at desc
  );

revoke all on schema msh_appwrite_backup from public;
revoke all on all tables in schema msh_appwrite_backup from public;

do $block$
begin
  if exists(select 1 from pg_roles where rolname='anon') then
    execute 'revoke all on schema msh_appwrite_backup from anon';
    execute 'revoke all on all tables in schema msh_appwrite_backup from anon';
  end if;
  if exists(select 1 from pg_roles where rolname='authenticated') then
    execute 'revoke all on schema msh_appwrite_backup from authenticated';
    execute 'revoke all on all tables in schema msh_appwrite_backup from authenticated';
  end if;
end
$block$;
`;

async function main() {
  if (!API_KEY) {
    throw new Error(
      "APPWRITE_API_KEY is required; use a dedicated read-only backup key.",
    );
  }

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });

  const file = fs.createWriteStream(OUTPUT);
  const gzip = createGzip({ level: 9 });
  gzip.pipe(file);

  const write = async (text) => {
    if (!gzip.write(text)) {
      await new Promise((resolve) => gzip.once("drain", resolve));
    }
  };

  await write("-- Medicine Support Hub Appwrite disaster-recovery archive\n");
  await write("set client_min_messages = warning;\n");
  await write("begin;\n");
  await write(SCHEMA_SQL);
  await write(
    `insert into msh_appwrite_backup.backup_runs(run_id,source_project_id,started_at,status,notes) values (${sqlString(
      runId,
    )}::uuid,${sqlString(PROJECT)},${sqlString(
      startedAt,
    )}::timestamptz,'running','generated by msh-backup');\n`,
  );

  const databases = (await listDatabases()).filter(
    (database) => !EXCLUDE_DATABASES.has(database.$id),
  );

  let totalCollections = 0;
  let totalDocuments = 0;
  const manifestDatabases = [];

  for (const database of databases) {
    const databaseId = database.$id;
    const collections = (await listCollections(databaseId)).filter(
      (collection) => !EXCLUDE_COLLECTIONS.has(collection.$id),
    );

    await write(
      `insert into msh_appwrite_backup.backup_databases(run_id,database_id,database_name,enabled,metadata) values (${sqlString(
        runId,
      )}::uuid,${sqlString(databaseId)},${sqlString(
        database.name || databaseId,
      )},${database.enabled === false ? "false" : "true"},${jsonSql(
        database,
      )});\n`,
    );

    let databaseDocuments = 0;
    let databaseCollections = 0;

    for (const collection of collections) {
      const metadata = await collectionMetadata(databaseId, collection);
      const useWeeklyMedicineArchive =
        databaseId === MEDICINE_DB &&
        collection.$id === MEDICINE_COLLECTION;
      const sourceMode = useWeeklyMedicineArchive
        ? "weekly_catalog_raw_archive"
        : "appwrite_live";
      const hash = createHash("sha256");
      let count = 0;
      let batch = [];

      await write(
        `insert into msh_appwrite_backup.backup_collections(run_id,database_id,collection_id,collection_name,source_mode,metadata) values (${sqlString(
          runId,
        )}::uuid,${sqlString(databaseId)},${sqlString(
          collection.$id,
        )},${sqlString(
          collection.name || collection.$id,
        )},${sqlString(sourceMode)},${jsonSql(metadata)});\n`,
      );

      const source = useWeeklyMedicineArchive
        ? medicineDocuments()
        : listDocuments(databaseId, collection.$id);

      for await (const doc of source) {
        const canonical = JSON.stringify(doc);
        hash.update(canonical);
        hash.update("\n");
        count += 1;
        databaseDocuments += 1;
        totalDocuments += 1;
        batch.push(
          documentValue(runId, databaseId, collection.$id, doc),
        );

        if (batch.length >= 250) {
          await write(
            `insert into msh_appwrite_backup.backup_documents(run_id,database_id,collection_id,document_id,created_at,updated_at,permissions,document) values\n${batch.join(
              ",\n",
            )}\n;\n`,
          );
          batch = [];
        }
      }

      if (batch.length) {
        await write(
          `insert into msh_appwrite_backup.backup_documents(run_id,database_id,collection_id,document_id,created_at,updated_at,permissions,document) values\n${batch.join(
            ",\n",
          )}\n;\n`,
        );
      }

      await write(
        `update msh_appwrite_backup.backup_collections set document_count=${count},content_sha256=${sqlString(
          hash.digest("hex"),
        )} where run_id=${sqlString(
          runId,
        )}::uuid and database_id=${sqlString(
          databaseId,
        )} and collection_id=${sqlString(collection.$id)};\n`,
      );

      databaseCollections += 1;
      totalCollections += 1;
      console.log(
        `[backup] ${databaseId}/${collection.$id}: ${count} documents (${sourceMode})`,
      );
    }

    await write(
      `update msh_appwrite_backup.backup_databases set collection_count=${databaseCollections},document_count=${databaseDocuments} where run_id=${sqlString(
        runId,
      )}::uuid and database_id=${sqlString(databaseId)};\n`,
    );

    manifestDatabases.push({
      database_id: databaseId,
      database_name: database.name || databaseId,
      collection_count: databaseCollections,
      document_count: databaseDocuments,
    });
  }

  await write(
    `update msh_appwrite_backup.backup_runs set completed_at=now(),status='complete',database_count=${databases.length},collection_count=${totalCollections},document_count=${totalDocuments} where run_id=${sqlString(
      runId,
    )}::uuid;\n`,
  );
  await write("commit;\n");
  await write(
    `select run_id,status,database_count,collection_count,document_count from msh_appwrite_backup.backup_runs where run_id=${sqlString(
      runId,
    )}::uuid;\n`,
  );

  gzip.end();
  await finished(file);

  const archiveSha256 = createHash("sha256")
    .update(fs.readFileSync(OUTPUT))
    .digest("hex");
  const manifest = {
    run_id: runId,
    source_project_id: PROJECT,
    started_at: startedAt,
    completed_at: new Date().toISOString(),
    database_count: databases.length,
    collection_count: totalCollections,
    document_count: totalDocuments,
    databases: manifestDatabases,
    excluded_databases: [...EXCLUDE_DATABASES],
    archive: path.relative(root, OUTPUT).replaceAll("\\", "/"),
    archive_sha256: archiveSha256,
    medicine_source: path
      .relative(root, MEDICINE_RAW)
      .replaceAll("\\", "/"),
  };
  fs.writeFileSync(
    `${OUTPUT}.manifest.json`,
    JSON.stringify(manifest, null, 2) + "\n",
  );
  console.log(
    `[backup] wrote ${manifest.archive} (${databases.length} databases, ${totalCollections} collections, ${totalDocuments} documents)`,
  );
  console.log(`[backup] sha256=${archiveSha256}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error("[backup] failed:", error?.message || error);
    process.exit(1);
  });
}
