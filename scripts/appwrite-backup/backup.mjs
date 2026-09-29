import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { createGunzip } from "node:zlib";
import { fileURLToPath } from "node:url";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function encrypt(bytes, key, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decrypt(bytes, key, aad) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 29) {
    throw new Error("Invalid encrypted backup payload");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  decipher.setAAD(Buffer.from(aad));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

export async function* pages(
  get,
  endpoint,
  field,
  { metadata = false, maxRows = 1_000_000 } = {},
) {
  let cursor = null;
  let count = 0;
  let total = null;
  const seen = new Set();

  while (true) {
    const queries = [{ method: "limit", values: [100] }];
    if (metadata) {
      queries.push({ method: "offset", values: [count] });
    } else {
      queries.push({ method: "orderAsc", attribute: "$id" });
      if (cursor) queries.push({ method: "cursorAfter", values: [cursor] });
    }

    const body = await get(endpoint, queries);
    const rows = body[field];
    if (!Array.isArray(rows) || !Number.isSafeInteger(body.total)) {
      throw new Error(`Invalid export page for ${endpoint}`);
    }

    total ??= body.total;
    if (body.total !== total) {
      throw new Error(
        `Source count changed during export for ${endpoint}; use a write-quiescent window`,
      );
    }

    for (const row of rows) {
      const id = metadata ? row.key ?? row.$id : row.$id;
      if (!id || seen.has(id)) {
        throw new Error(`Duplicate/missing source ID for ${endpoint}`);
      }
      seen.add(id);
    }

    count += rows.length;
    if (count > maxRows) throw new Error("Export row ceiling exceeded");
    if (rows.length) yield rows;
    if (count === total) break;
    if (!rows.length || count > total) throw new Error("Incomplete export");

    if (!metadata) {
      const next = rows.at(-1).$id;
      if (next === cursor) throw new Error("Cursor did not advance");
      cursor = next;
    }
  }
}

export async function* medicineArchivePages(
  archivePath,
  manifestPath,
  { maxRows = 1_000_000, pageSize = 100 } = {},
) {
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  if (
    manifest?.format !== 1 ||
    manifest?.database_id !== "medicine_support_hub" ||
    manifest?.collection_id !== "medicines" ||
    !Number.isSafeInteger(manifest?.document_count) ||
    manifest.document_count < 1 ||
    !/^[a-f0-9]{64}$/i.test(manifest?.ndjson_sha256 || "")
  ) {
    throw new Error("Invalid medicine raw manifest");
  }

  const input = createReadStream(archivePath).pipe(createGunzip());
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const digest = createHash("sha256");
  const seen = new Set();
  let count = 0;
  let batch = [];

  for await (const line of lines) {
    if (!line.trim()) continue;
    const canonical = line + "\n";
    digest.update(canonical);
    const row = JSON.parse(line);
    if (!row?.$id || seen.has(row.$id)) {
      throw new Error("Duplicate/missing medicine ID in reused raw archive");
    }
    seen.add(row.$id);
    count += 1;
    if (count > maxRows) throw new Error("Medicine raw archive row ceiling exceeded");
    batch.push(row);
    if (batch.length >= pageSize) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;

  if (count !== manifest.document_count) {
    throw new Error(
      `Medicine raw archive count mismatch: manifest=${manifest.document_count}, actual=${count}`,
    );
  }
  if (digest.digest("hex") !== manifest.ndjson_sha256) {
    throw new Error("Medicine raw archive checksum mismatch");
  }
}

export async function exportBackup(
  dir,
  {
    get,
    key,
    project,
    medicineArchive = null,
    excludeDatabases = [],
    maxRows = 1_000_000,
  },
) {
  await fs.mkdir(dir, { recursive: false, mode: 0o700 });

  const excluded = new Set(excludeDatabases);
  const manifest = {
    format: 2,
    id: randomUUID(),
    project,
    startedAt: new Date().toISOString(),
    consistency:
      "nontransactional API export; weekly medicine rows may come from the immediately preceding catalog snapshot; use a write-quiescent window for strict cross-collection consistency",
    excludedDatabases: [...excluded],
    reusedSources: [],
    chunks: [],
  };
  let sequence = 0;

  async function save(kind, database, collection, rows, extra = {}) {
    const name = `chunk-${String(sequence++).padStart(6, "0")}.bin`;
    const plaintext = Buffer.from(
      JSON.stringify({ kind, database, collection, rows, ...extra }),
    );
    const encrypted = encrypt(
      plaintext,
      key,
      `${manifest.id}:${name}`,
    );
    await fs.writeFile(path.join(dir, name), encrypted, {
      mode: 0o600,
      flag: "wx",
    });
    manifest.chunks.push({
      name,
      sha256: hash(encrypted),
      count: rows.length,
      kind,
      database,
      collection,
      source: extra.source || "appwrite_live",
    });
  }

  for await (const databasePage of pages(
    get,
    "/databases",
    "databases",
    { maxRows },
  )) {
    const includedDatabases = databasePage.filter(
      (database) => !excluded.has(database.$id),
    );
    if (includedDatabases.length) {
      await save("databases", null, null, includedDatabases);
    }

    for (const database of includedDatabases) {
      if (!["legacy", "tablesdb"].includes(database.type)) {
        throw new Error(`Unsupported Appwrite database type: ${database.type}`);
      }

      const isTables = database.type === "tablesdb";
      const prefix = isTables ? "/tablesdb" : "/databases";
      const container = isTables ? "tables" : "collections";
      const dataField = isTables ? "rows" : "documents";
      const metadataFields = [isTables ? "columns" : "attributes", "indexes"];
      const databasePath =
        `${prefix}/${encodeURIComponent(database.$id)}/${container}`;

      for await (const collectionPage of pages(
        get,
        databasePath,
        container,
        { maxRows },
      )) {
        await save(container, database.$id, null, collectionPage);

        for (const collection of collectionPage) {
          const base =
            `${databasePath}/${encodeURIComponent(collection.$id)}`;

          for (const metadataField of metadataFields) {
            for await (const rows of pages(
              get,
              `${base}/${metadataField}`,
              metadataField,
              { metadata: true, maxRows },
            )) {
              await save(
                metadataField,
                database.$id,
                collection.$id,
                rows,
              );
            }
          }

          const reuseMedicine =
            !isTables &&
            database.$id === "medicine_support_hub" &&
            collection.$id === "medicines" &&
            medicineArchive?.archivePath &&
            medicineArchive?.manifestPath;

          if (reuseMedicine) {
            let reusedCount = 0;
            for await (const rows of medicineArchivePages(
              medicineArchive.archivePath,
              medicineArchive.manifestPath,
              { maxRows },
            )) {
              reusedCount += rows.length;
              await save(
                dataField,
                database.$id,
                collection.$id,
                rows,
                { source: "weekly_catalog_raw_archive" },
              );
            }
            manifest.reusedSources.push({
              database: database.$id,
              collection: collection.$id,
              source: "weekly_catalog_raw_archive",
              count: reusedCount,
            });
          } else {
            for await (const rows of pages(
              get,
              `${base}/${dataField}`,
              dataField,
              { maxRows },
            )) {
              await save(
                dataField,
                database.$id,
                collection.$id,
                rows,
              );
            }
          }
        }
      }
    }
  }

  manifest.completedAt = new Date().toISOString();
  const encryptedManifest = encrypt(
    Buffer.from(JSON.stringify(manifest)),
    key,
    "msh-backup-manifest-v2",
  );
  await fs.writeFile(path.join(dir, "manifest.bin"), encryptedManifest, {
    mode: 0o600,
    flag: "wx",
  });
  return manifest;
}

export async function verifyBackup(dir, key) {
  const encryptedManifest = await fs.readFile(
    path.join(dir, "manifest.bin"),
  );
  let manifest;
  try {
    manifest = JSON.parse(
      decrypt(
        encryptedManifest,
        key,
        "msh-backup-manifest-v2",
      ).toString("utf8"),
    );
  } catch (error) {
    // Backward-compatible verification for draft v1 archives.
    manifest = JSON.parse(
      decrypt(
        encryptedManifest,
        key,
        "msh-backup-manifest-v1",
      ).toString("utf8"),
    );
  }

  if (
    ![1, 2].includes(manifest.format) ||
    !manifest.completedAt ||
    !Array.isArray(manifest.chunks)
  ) {
    throw new Error("Incomplete backup");
  }

  const names = new Set();
  for (const chunk of manifest.chunks) {
    if (
      !/^chunk-\d{6}\.bin$/.test(chunk.name) ||
      names.has(chunk.name)
    ) {
      throw new Error("Invalid chunk name");
    }
    names.add(chunk.name);

    const bytes = await fs.readFile(path.join(dir, chunk.name));
    if (hash(bytes) !== chunk.sha256) {
      throw new Error("Backup checksum mismatch");
    }
    const payload = JSON.parse(
      decrypt(
        bytes,
        key,
        `${manifest.id}:${chunk.name}`,
      ).toString("utf8"),
    );
    if (
      payload.rows?.length !== chunk.count ||
      payload.kind !== chunk.kind
    ) {
      throw new Error("Backup count mismatch");
    }
    if (
      chunk.database !== undefined &&
      payload.database !== chunk.database
    ) {
      throw new Error("Backup database metadata mismatch");
    }
    if (
      chunk.collection !== undefined &&
      payload.collection !== chunk.collection
    ) {
      throw new Error("Backup collection metadata mismatch");
    }
  }
  return manifest;
}

export const SCHEMA_SQL = `
create schema if not exists msh_appwrite_backup;
revoke all on schema msh_appwrite_backup from public;

create table if not exists msh_appwrite_backup.runs(
  id uuid primary key,
  project text not null,
  manifest bytea not null,
  completed_at timestamptz not null,
  verified_at timestamptz
);

create table if not exists msh_appwrite_backup.chunks(
  run_id uuid references msh_appwrite_backup.runs(id) on delete cascade,
  name text,
  sha256 text not null,
  payload bytea not null,
  primary key(run_id,name)
);

alter table msh_appwrite_backup.runs enable row level security;
alter table msh_appwrite_backup.chunks enable row level security;
revoke all on all tables in schema msh_appwrite_backup from public;

do $block$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format(
        'revoke all on schema msh_appwrite_backup from %I',
        role_name
      );
      execute format(
        'revoke all on all tables in schema msh_appwrite_backup from %I',
        role_name
      );
    end if;
  end loop;
end
$block$;
`;

export async function importBackup(dir, key, client) {
  const manifest = await verifyBackup(dir, key);
  const manifestBytes = await fs.readFile(path.join(dir, "manifest.bin"));

  await client.query("begin");
  try {
    await client.query(SCHEMA_SQL);
    const existing = await client.query(
      "select id from msh_appwrite_backup.runs where id=$1",
      [manifest.id],
    );

    if (!existing.rows.length) {
      await client.query(
        "insert into msh_appwrite_backup.runs(id,project,manifest,completed_at) values($1,$2,$3,$4)",
        [manifest.id, manifest.project, manifestBytes, manifest.completedAt],
      );
      for (const chunk of manifest.chunks) {
        await client.query(
          "insert into msh_appwrite_backup.chunks(run_id,name,sha256,payload) values($1,$2,$3,$4)",
          [
            manifest.id,
            chunk.name,
            chunk.sha256,
            await fs.readFile(path.join(dir, chunk.name)),
          ],
        );
      }
    }

    const stored = await client.query(
      "select name,payload from msh_appwrite_backup.chunks where run_id=$1 order by name",
      [manifest.id],
    );
    if (stored.rows.length !== manifest.chunks.length) {
      throw new Error("Destination count mismatch");
    }
    for (const row of stored.rows) {
      const chunk = manifest.chunks.find(
        (candidate) => candidate.name === row.name,
      );
      if (!chunk || hash(row.payload) !== chunk.sha256) {
        throw new Error("Destination checksum mismatch");
      }
    }

    const saved = await client.query(
      "select manifest from msh_appwrite_backup.runs where id=$1",
      [manifest.id],
    );
    if (
      saved.rows.length !== 1 ||
      !Buffer.from(saved.rows[0].manifest).equals(manifestBytes)
    ) {
      throw new Error("Destination manifest mismatch");
    }

    await client.query(
      "update msh_appwrite_backup.runs set verified_at=now() where id=$1",
      [manifest.id],
    );
    await client.query("commit");
    return { id: manifest.id, chunks: manifest.chunks.length };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function main() {
  const [command, dir] = process.argv.slice(2);
  if (!dir) {
    throw new Error(
      "Usage: node backup.mjs export|verify|import|recover DIRECTORY",
    );
  }

  const key = Buffer.from(
    process.env.APPWRITE_BACKUP_KEY_BASE64 || "",
    "base64",
  );
  if (key.length !== 32) {
    throw new Error(
      "Securely retained 32-byte APPWRITE_BACKUP_KEY_BASE64 required",
    );
  }

  if (command === "export") {
    const project = process.env.APPWRITE_PROJECT_ID;
    const token = process.env.APPWRITE_BACKUP_API_KEY;
    const base =
      process.env.APPWRITE_ENDPOINT ||
      "https://fra.cloud.appwrite.io/v1";
    if (!project || !token || new URL(base).protocol !== "https:") {
      throw new Error(
        "Read-only Appwrite source credentials and HTTPS required",
      );
    }

    const get = async (endpoint, queries) => {
      const url = new URL(base + endpoint);
      for (const query of queries) {
        url.searchParams.append("queries[]", JSON.stringify(query));
      }
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30000),
        headers: {
          "X-Appwrite-Project": project,
          "X-Appwrite-Key": token,
          "X-SDK-Name": "msh-backup",
          "X-SDK-Version": "2",
          "X-SDK-Platform": "server",
          "X-SDK-Language": "javascript",
        },
      });
      if (!response.ok) {
        throw new Error(
          `Export stopped at HTTP ${response.status}; no automatic quota retry`,
        );
      }
      return response.json();
    };

    const excludeDatabases = String(
      process.env.APPWRITE_BACKUP_EXCLUDE_DATABASES || "",
    )
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);

    const medicineArchivePath =
      process.env.APPWRITE_MEDICINE_RAW_ARCHIVE || "";
    const medicineManifestPath =
      process.env.APPWRITE_MEDICINE_RAW_MANIFEST || "";
    const medicineArchive =
      medicineArchivePath && medicineManifestPath
        ? {
            archivePath: medicineArchivePath,
            manifestPath: medicineManifestPath,
          }
        : null;

    const manifest = await exportBackup(dir, {
      get,
      key,
      project,
      medicineArchive,
      excludeDatabases,
    });
    console.log(
      JSON.stringify({
        id: manifest.id,
        chunks: manifest.chunks.length,
        reused_sources: manifest.reusedSources || [],
      }),
    );
  } else if (command === "verify") {
    const manifest = await verifyBackup(dir, key);
    console.log(
      JSON.stringify({
        id: manifest.id,
        verified: true,
        chunks: manifest.chunks.length,
      }),
    );
  } else if (command === "import") {
    const { Client } = await import("pg");
    let failed = false;

    for (const name of [
      "SUPABASE_BACKUP_DATABASE_URL",
      "NEON_BACKUP_DATABASE_URL",
    ]) {
      if (!process.env[name]) {
        failed = true;
        console.error(`${name}: missing`);
        continue;
      }
      const url = new URL(process.env[name]);
      if (url.searchParams.get("sslmode") !== "verify-full") {
        throw new Error(
          `${name} requires sslmode=verify-full`,
        );
      }
      const client = new Client({
        connectionString: url.href,
        connectionTimeoutMillis: 15000,
      });
      try {
        await client.connect();
        console.log(
          JSON.stringify({
            target: name,
            ...(await importBackup(dir, key, client)),
          }),
        );
      } catch (error) {
        failed = true;
        console.error(
          `${name}: import failed; retry the same encrypted archive after resolving access`,
        );
      } finally {
        await client.end();
      }
    }
    if (failed) process.exitCode = 1;
  } else if (command === "recover") {
    const { Client } = await import("pg");
    const url = new URL(
      process.env.BACKUP_RECOVERY_DATABASE_URL || "",
    );
    if (url.searchParams.get("sslmode") !== "verify-full") {
      throw new Error("Recovery requires sslmode=verify-full");
    }
    const id = process.env.BACKUP_RUN_ID;
    if (!id) throw new Error("BACKUP_RUN_ID required");

    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      await fs.mkdir(dir, { mode: 0o700 });
      const run = await client.query(
        "select manifest from msh_appwrite_backup.runs where id=$1 and verified_at is not null",
        [id],
      );
      if (run.rows.length !== 1) {
        throw new Error("Verified run not found");
      }
      await fs.writeFile(
        path.join(dir, "manifest.bin"),
        run.rows[0].manifest,
        { mode: 0o600, flag: "wx" },
      );
      const chunks = await client.query(
        "select name,payload from msh_appwrite_backup.chunks where run_id=$1",
        [id],
      );
      for (const row of chunks.rows) {
        if (!/^chunk-\d{6}\.bin$/.test(row.name)) {
          throw new Error("Invalid stored filename");
        }
        await fs.writeFile(
          path.join(dir, row.name),
          row.payload,
          { mode: 0o600, flag: "wx" },
        );
      }
      const manifest = await verifyBackup(dir, key);
      console.log(
        JSON.stringify({ recovered: manifest.id, verified: true }),
      );
    } finally {
      await client.end();
    }
  } else {
    throw new Error("Unknown command");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
