// Read-only catalog count for /catalog/ping; same IAM-auth pattern as phase 1 api/index.mjs.
// Appwrite's listDocuments total is capped at 5000 on Cloud, so the ping reports min(count, 5000) like the original.
import pg from "pg"; import { Signer } from "@aws-sdk/rds-signer";
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
const pool = new pg.Pool({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER,
  password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: false }, max: 1 });
export async function catalogCount() {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM (SELECT 1 FROM catalog.medicines LIMIT 5000) s");
  return rows[0].n;
}
