// Loader (in VPC): one-shot load + incremental upsert/reconcile for the Appwrite->RDS sync. S3 export/<table>.json.gz -> catalog.<table> (jsonb document store). Run with {"tables":[...]} or {"sql":"..."} for read-only checks.
import pg from 'pg'; import zlib from 'node:zlib'; import { Signer } from '@aws-sdk/rds-signer';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
const sm = new SecretsManagerClient({});
const SEARCH_ATTRS = ['name_en','name_ar','scientific_name','manufacturer','barcode','display_name','name','label'];
// ev.admin (init/one-shot load) uses the master secret and needs the temporary Secrets Manager VPC endpoint.
// Everything else (sync upsert/reconcile/state) connects as catalog_sync with an IAM token: no secret, no endpoint.
async function client(admin) {
  let user, password;
  if (admin || !process.env.SYNC_DB_USER) {
    const s = JSON.parse((await sm.send(new GetSecretValueCommand({ SecretId: process.env.SECRET_ARN }))).SecretString);
    user = s.username; password = s.password;
  } else {
    user = process.env.SYNC_DB_USER;
    const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: user, region: process.env.AWS_REGION });
    password = await signer.getAuthToken();
  }
  const c = new pg.Client({ host: process.env.DB_HOST, database: process.env.DB_NAME, user, password, ssl: { rejectUnauthorized: false } });
  await c.connect(); return c;
}
export const handler = async (ev) => {
  const c = await client(ev.admin || ev.op === 'init' || ev.op === 'init_sync' || ev.op === 'chunk' || ev.op === 'finalize'); const out = {};
  try {
    if (ev.sql) { const r = await c.query(ev.sql); return r.rows; }
    if (ev.op === 'init') {
      await c.query(`CREATE SCHEMA IF NOT EXISTS catalog; CREATE EXTENSION IF NOT EXISTS pg_trgm;`);
      await c.query(`DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catalog_api') THEN CREATE ROLE catalog_api LOGIN; END IF; END$$; GRANT rds_iam TO catalog_api; GRANT USAGE ON SCHEMA catalog TO catalog_api; ALTER ROLE catalog_api SET default_transaction_read_only = on; ALTER ROLE catalog_api SET statement_timeout = '10s';`);
      return { ok: true };
    }
    if (ev.op === 'init_sync') {
      // One-time: IAM-auth writer role for the sync (DML on catalog tables only; no DDL beyond its own state table).
      await c.query(`DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catalog_sync') THEN CREATE ROLE catalog_sync LOGIN; END IF; END$$;
        GRANT rds_iam TO catalog_sync; GRANT USAGE ON SCHEMA catalog TO catalog_sync;
        CREATE TABLE IF NOT EXISTS catalog._sync_state (tbl text PRIMARY KEY, watermark timestamptz, last_run timestamptz, last_result jsonb);
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA catalog TO catalog_sync;
        ALTER DEFAULT PRIVILEGES IN SCHEMA catalog GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO catalog_sync;
        ALTER ROLE catalog_sync SET statement_timeout = '120s';`);
      return { ok: true };
    }
    if (ev.op === 'state_get') {
      return (await c.query(`SELECT tbl, watermark, last_run FROM catalog._sync_state`)).rows;
    }
    if (ev.op === 'state_set') {
      await c.query(`INSERT INTO catalog._sync_state (tbl, watermark, last_run, last_result) VALUES ($1, $2, now(), $3)
        ON CONFLICT (tbl) DO UPDATE SET watermark = GREATEST(catalog._sync_state.watermark, EXCLUDED.watermark), last_run = now(), last_result = EXCLUDED.last_result`, [ev.table, ev.watermark, JSON.stringify(ev.result || {})]);
      return { ok: true };
    }
    const t = ev.table; if (!/^[a-z_]+$/.test(t)) throw new Error('bad table');
    if (ev.op === 'upsert') {
      // Idempotent: a row is only replaced when the incoming $updatedAt is >= the stored one.
      const rows = JSON.parse(zlib.gunzipSync(Buffer.from(ev.data, 'base64')).toString());
      let changed = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const r = await c.query(`INSERT INTO catalog."${t}" AS d (id,seq,created_at,updated_at,perms,doc)
          SELECT x->>'$id',(x->>'$sequence')::bigint,(x->>'$createdAt')::timestamptz,(x->>'$updatedAt')::timestamptz,COALESCE(x->'$permissions','[]'),x FROM jsonb_array_elements($1::jsonb) x
          ON CONFLICT (id) DO UPDATE SET seq=EXCLUDED.seq, updated_at=EXCLUDED.updated_at, perms=EXCLUDED.perms, doc=EXCLUDED.doc
          WHERE EXCLUDED.updated_at >= d.updated_at AND d.doc IS DISTINCT FROM EXCLUDED.doc`, [JSON.stringify(rows.slice(i, i + 500))]);
        changed += r.rowCount;
      }
      return { table: t, received: rows.length, changed };
    }
    if (ev.op === 'reconcile') {
      // Deletions: remove rows whose id is no longer in Appwrite. Refuses to act on a suspiciously small id list.
      const ids = JSON.parse(zlib.gunzipSync(Buffer.from(ev.data, 'base64')).toString());
      const n = Number((await c.query(`SELECT count(*) FROM catalog."${t}"`)).rows[0].count);
      if (ids.length < n * 0.9) return { table: t, skipped: true, reason: `id list ${ids.length} < 90% of ${n}` };
      const r = await c.query(`DELETE FROM catalog."${t}" WHERE NOT (id = ANY($1::text[]))`, [ids]);
      return { table: t, deleted: r.rowCount, remaining: n - r.rowCount };
    }
    if (ev.op === 'chunk') {
      // payload: base64(gzip(JSON array of Appwrite documents)), sent by invoke (box cannot write to S3 in us-east-1)
      const rows = JSON.parse(zlib.gunzipSync(Buffer.from(ev.data, 'base64')).toString());
      if (ev.reset) await c.query(`DROP TABLE IF EXISTS catalog."${t}"; CREATE TABLE catalog."${t}" (id text PRIMARY KEY, seq bigint NOT NULL, created_at timestamptz, updated_at timestamptz, perms jsonb NOT NULL DEFAULT '[]', doc jsonb NOT NULL);`);
      for (let i = 0; i < rows.length; i += 1000) {
        const b = rows.slice(i, i + 1000);
        await c.query(`INSERT INTO catalog."${t}" (id,seq,created_at,updated_at,perms,doc) SELECT x->>'$id',(x->>'$sequence')::bigint,(x->>'$createdAt')::timestamptz,(x->>'$updatedAt')::timestamptz,COALESCE(x->'$permissions','[]'),x FROM jsonb_array_elements($1::jsonb) x`, [JSON.stringify(b)]);
      }
      return { table: t, inserted: rows.length };
    }
    if (ev.op === 'finalize') {
      await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${t}_seq_uq ON catalog."${t}" (seq)`);
      const keys = Object.keys((await c.query(`SELECT doc FROM catalog."${t}" LIMIT 1`)).rows[0]?.doc || {});
      for (const a of SEARCH_ATTRS) if (keys.includes(a)) await c.query(`CREATE INDEX IF NOT EXISTS ${t}_${a}_trgm ON catalog."${t}" USING gin ((doc->>'${a}') gin_trgm_ops)`);
      if (t === 'medicines') {
        for (const a of ['search_score','completeness_score','search_count_30d']) await c.query(`CREATE INDEX IF NOT EXISTS ${t}_${a}_j ON catalog."${t}" ((doc->'${a}'))`);
        for (const a of ['canonical_id','company_slug','manufacturer','lifecycle_status']) await c.query(`CREATE INDEX IF NOT EXISTS ${t}_${a}_t ON catalog."${t}" ((doc->>'${a}'))`);
      }
      await c.query(`GRANT SELECT ON catalog."${t}" TO catalog_api`); await c.query(`ANALYZE catalog."${t}"`);
      out[t] = Number((await c.query(`SELECT count(*) FROM catalog."${t}"`)).rows[0].count);
    }
    return out;
  } finally { await c.end(); }
};
