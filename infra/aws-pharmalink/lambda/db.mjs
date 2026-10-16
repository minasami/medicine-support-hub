// RDS PostgreSQL pool with IAM auth as pharmalink_api (non-owner, NOBYPASSRLS). Same pattern as aws-search-aliases.
import pg from 'pg'; import { Signer } from '@aws-sdk/rds-signer';
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
let tok = null, tokAt = 0;
const token = async () => { if (!tok || Date.now() - tokAt > 600000) { tok = await signer.getAuthToken(); tokAt = Date.now(); } return tok; };
export const pool = new pg.Pool({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER, password: token,
  ssl: { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 0, keepAlive: true });
pool.on('error', e => console.error('pg pool error', e.message));

/** Run fn inside a transaction with app.user_id set (transaction-local) so RLS sees the verified caller. */
export async function tx(userId, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.user_id', $1, true)`, [userId || '']);
    const out = await fn((sql, params) => c.query(sql, params));
    await c.query('COMMIT');
    return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
