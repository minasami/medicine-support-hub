// Load step: S3 chunks -> appwrite_stage.<c> (verified against manifest sha256 + counts) -> merge into appwrite_raw.<c>.
// appwrite_raw is a jsonb landing zone with the same row shape as phase-1 catalog.<t>; the typed phase-2 tables
// (aws/phase2-api) are filled from it. No Appwrite calls happen here, so the date guard does not apply.
import { decodeChunk, sha256 } from './export.mjs';
import { getJson, putJson, runPrefix } from './store.mjs';
import { ID_RE } from './collections.mjs';

export const RAW = 'appwrite_raw'; export const STAGE = 'appwrite_stage';
const ident = (s) => { if (!ID_RE.test(s)) throw new Error(`bad identifier ${s}`); return `"${s}"`; };
const BATCH = 500;

export const INIT_SQL = `
CREATE SCHEMA IF NOT EXISTS ${RAW};
CREATE SCHEMA IF NOT EXISTS ${STAGE};
CREATE TABLE IF NOT EXISTS ${RAW}._import_runs (
  run_id text NOT NULL, collection text NOT NULL, mode text NOT NULL, expected bigint, exported bigint,
  staged bigint, merged bigint, verified boolean NOT NULL, detail jsonb, loaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, collection));`;

const tableSql = (schema, c, unlogged = false) => `CREATE ${unlogged ? 'UNLOGGED ' : ''}TABLE IF NOT EXISTS ${schema}.${ident(c)} (
  id text PRIMARY KEY, seq bigint, created_at timestamptz, updated_at timestamptz,
  perms jsonb NOT NULL DEFAULT '[]', doc jsonb NOT NULL, import_run text, imported_at timestamptz NOT NULL DEFAULT now())`;

const insertStageSql = (c) => `INSERT INTO ${STAGE}.${ident(c)} (id, seq, created_at, updated_at, perms, doc, import_run)
  SELECT x->>'$id', NULLIF(x->>'$sequence','')::bigint, (x->>'$createdAt')::timestamptz, (x->>'$updatedAt')::timestamptz,
         COALESCE(x->'$permissions', '[]'::jsonb), x, $2
  FROM jsonb_array_elements($1::jsonb) x
  ON CONFLICT (id) DO NOTHING`;

// Newer-or-equal wins, so re-running a load (or loading an older run after a newer one) never regresses rows.
const mergeSql = (c) => `INSERT INTO ${RAW}.${ident(c)} AS r (id, seq, created_at, updated_at, perms, doc, import_run)
  SELECT id, seq, created_at, updated_at, perms, doc, import_run FROM ${STAGE}.${ident(c)}
  ON CONFLICT (id) DO UPDATE SET seq = EXCLUDED.seq, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at,
    perms = EXCLUDED.perms, doc = EXCLUDED.doc, import_run = EXCLUDED.import_run, imported_at = now()
  WHERE r.updated_at IS NULL OR EXCLUDED.updated_at >= r.updated_at`;

const count = async (db, sql, params) => Number((await db.query(sql, params)).rows[0].n);

// A collection fails unless staged == exported AND (plan expected == exported, or acceptCountDrift is set: documents
// created/deleted between phase 0 and the export legitimately move the count).
export async function loadRun({ store, db, runId, only = null, mirror = false, acceptCountDrift = false, log = () => {} }) {
  const prefix = runPrefix(runId);
  const manifest = await getJson(store, `${prefix}/manifest.json`);
  if (!manifest) throw new Error(`no manifest.json for run ${runId}`);
  await db.query(INIT_SQL);
  const results = {}; let failures = 0;
  for (const [id, m] of Object.entries(manifest.collections)) {
    if (only && !only.includes(id)) continue;
    const r = { mode: m.mode };
    try {
      if (m.mode === 'skip') { r.skipped = true; }
      else if (m.mode === 'aws') Object.assign(r, await copyFromCatalog({ db, id, runId }));
      else Object.assign(r, await loadCollection({ store, db, id, m, runId, mirror, prefix, acceptCountDrift, log }));
    } catch (e) { r.error = String(e.message || e).slice(0, 500); r.verified = false; failures++; }
    if (m.mode !== 'skip') {
      await db.query(`INSERT INTO ${RAW}._import_runs (run_id, collection, mode, expected, exported, staged, merged, verified, detail)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (run_id, collection) DO UPDATE SET mode=EXCLUDED.mode, expected=EXCLUDED.expected,
        exported=EXCLUDED.exported, staged=EXCLUDED.staged, merged=EXCLUDED.merged, verified=EXCLUDED.verified, detail=EXCLUDED.detail, loaded_at=now()`,
      [runId, id, m.mode, m.expected ?? null, m.exported ?? null, r.staged ?? null, r.merged ?? null, !!r.verified, JSON.stringify(r)]);
    }
    results[id] = r; log({ msg: 'load', id, ...r });
  }
  const out = { runId, loadedAt: new Date().toISOString(), failures, results };
  await putJson(store, `${prefix}/load-result.json`, out);
  return out;
}

async function loadCollection({ store, db, id, m, runId, mirror, prefix, acceptCountDrift }) {
  // Gate BEFORE touching appwrite_raw: nothing is merged (or mirror-deleted) for a collection whose counts disagree.
  if (m.expected != null && m.expected !== m.exported && !acceptCountDrift) {
    throw new Error(`plan expected ${m.expected} but exported ${m.exported}; re-export, or load with acceptCountDrift`);
  }
  await db.query(`DROP TABLE IF EXISTS ${STAGE}.${ident(id)}`);
  await db.query(tableSql(STAGE, id, true));
  await db.query(tableSql(RAW, id));
  let rows = 0;
  for (const ch of m.chunks) {
    if (!ch.key.startsWith(`${prefix}/${id}/`) || ch.key.includes('..')) throw new Error(`chunk key outside the run prefix: ${ch.key}`);
    const gz = await store.get(ch.key);
    if (!gz) throw new Error(`missing chunk ${ch.key}`);
    if (sha256(gz) !== ch.sha256) throw new Error(`sha256 mismatch ${ch.key}`);
    const docs = decodeChunk(gz);
    if (docs.length !== ch.count) throw new Error(`${ch.key}: ${docs.length} rows != manifest ${ch.count}`);
    for (let i = 0; i < docs.length; i += BATCH) await db.query(insertStageSql(id), [JSON.stringify(docs.slice(i, i + BATCH)), runId]);
    rows += docs.length;
  }
  const staged = await count(db, `SELECT count(*) AS n FROM ${STAGE}.${ident(id)}`);
  if (rows !== m.exported) throw new Error(`chunk rows ${rows} != manifest exported ${m.exported}`);
  if (staged !== m.exported) throw new Error(`staged ${staged} distinct ids != exported ${m.exported} (duplicate $id across pages?)`);
  await db.query('BEGIN');
  try {
    const merged = (await db.query(mergeSql(id))).rowCount;
    let deleted = 0;
    if (mirror && !m.capped) {
      deleted = (await db.query(`DELETE FROM ${RAW}.${ident(id)} r WHERE NOT EXISTS (SELECT 1 FROM ${STAGE}.${ident(id)} s WHERE s.id = r.id)`)).rowCount;
    }
    const present = await count(db, `SELECT count(*) AS n FROM ${RAW}.${ident(id)} r JOIN ${STAGE}.${ident(id)} s USING (id)`);
    if (present !== staged) throw new Error(`after merge ${present} of ${staged} staged ids are in ${RAW}.${id}`);
    await db.query('COMMIT');
    const rawCount = await count(db, `SELECT count(*) AS n FROM ${RAW}.${ident(id)}`);
    await db.query(`DROP TABLE IF EXISTS ${STAGE}.${ident(id)}`);
    return { expected: m.expected ?? null, exported: m.exported, staged, merged, deleted, rawCount, verified: true, countMatch: m.expected == null ? null : m.expected === staged };
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}

// Catalog tables already mirrored by phase 1 (catalog.<t>): copy them in RDS with zero Appwrite reads.
async function copyFromCatalog({ db, id, runId }) {
  await db.query(tableSql(RAW, id));
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ'); // one snapshot for count, copy and check
  try {
    const src = await count(db, `SELECT count(*) AS n FROM catalog.${ident(id)}`);
    const merged = (await db.query(`INSERT INTO ${RAW}.${ident(id)} AS r (id, seq, created_at, updated_at, perms, doc, import_run)
      SELECT id, seq, created_at, updated_at, perms, doc, $1 FROM catalog.${ident(id)}
      ON CONFLICT (id) DO UPDATE SET seq=EXCLUDED.seq, created_at=EXCLUDED.created_at, updated_at=EXCLUDED.updated_at, perms=EXCLUDED.perms,
        doc=EXCLUDED.doc, import_run=EXCLUDED.import_run, imported_at=now()
      WHERE r.updated_at IS NULL OR EXCLUDED.updated_at >= r.updated_at`, [runId])).rowCount;
    const present = await count(db, `SELECT count(*) AS n FROM ${RAW}.${ident(id)} r JOIN catalog.${ident(id)} s USING (id)`);
    if (present !== src) throw new Error(`after copy ${present} of ${src} catalog ids are in ${RAW}.${id}`);
    await db.query('COMMIT');
    return { source: `catalog.${id}`, expected: src, staged: src, merged, verified: true };
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}
