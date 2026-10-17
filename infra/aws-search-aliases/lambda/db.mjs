// RDS PostgreSQL pool with IAM auth (same pattern as infra/aws-phase1/api), role search_api.
import pg from 'pg'; import { Signer } from '@aws-sdk/rds-signer';
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
let tok = null, tokAt = 0;
const token = async () => { if (!tok || Date.now() - tokAt > 600000) { tok = await signer.getAuthToken(); tokAt = Date.now(); } return tok; };
export const pool = new pg.Pool({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER, password: token,
  ssl: { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 0, keepAlive: true });
pool.on('error', e => console.error('pg pool error', e.message));
