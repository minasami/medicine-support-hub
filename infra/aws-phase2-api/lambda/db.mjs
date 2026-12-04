import pg from 'pg';
import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';
// Same connection model as infra/aws-pharmalink: IAM auth token as password (user app_api), TLS verified against the bundled
// us-east-1 RDS CA (never rejectUnauthorized:false), small pool for db.t3.micro.
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
export const pool = new pg.Pool({
  host: process.env.DB_HOST, port: 5432, database: process.env.DB_NAME, user: process.env.DB_USER,
  password: () => signer.getAuthToken(),
  ssl: { rejectUnauthorized: true, ca: readFileSync(new URL('./rds-ca.pem', import.meta.url), 'utf8') },
  max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000, statement_timeout: 10000,
});
pool.on('error', () => console.error('phase2 api database connection error'));
