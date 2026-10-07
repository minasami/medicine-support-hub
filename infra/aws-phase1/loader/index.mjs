// One-shot loader: S3 export/<table>.json.gz -> catalog.<table> (jsonb document store). Run with {"tables":[...]} or {"sql":"..."} for read-only checks.
import pg from 'pg'; import zlib from 'node:zlib';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
const sm = new SecretsManagerClient({});
const SEARCH_ATTRS = ['name_en','name_ar','scientific_name','manufacturer','barcode','display_name','name','label'];
async function client() {
  const s = JSON.parse((await sm.send(new GetSecretValueCommand({ SecretId: process.env.SECRET_ARN }))).SecretString);
  const c = new pg.Client({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: s.username, password: s.password, ssl: { rejectUnauthorized: false } });
  await c.connect(); return c;
}
export const handler = async (ev) => {
  const c = await client(); const out = {};
  try {
    if (ev.sql) { const r = await c.query(ev.sql); return r.rows; }
    if (ev.op === 'init') {
      await c.query(`CREATE SCHEMA IF NOT EXISTS catalog; CREATE EXTENSION IF NOT EXISTS pg_trgm;`);
      await c.query(`DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catalog_api') THEN CREATE ROLE catalog_api LOGIN; END IF; END$$; GRANT rds_iam TO catalog_api; GRANT USAGE ON SCHEMA catalog TO catalog_api; ALTER ROLE catalog_api SET default_transaction_read_only = on; ALTER ROLE catalog_api SET statement_timeout = '10s';`);
      return { ok: true };
    }
    const t = ev.table; if (!/^[a-z_]+$/.test(t)) throw new Error('bad table');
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
