// Postgres pool for writer Lambdas. In AWS: IAM auth as DB_USER (catalog_writer, see migrations/011).
// Locally/tests: PG_URL. Never logs credentials or row contents.
import pg from "pg";
let pool;
export async function getPool() {
  if (pool) return pool;
  if (process.env.PG_URL) pool = new pg.Pool({ connectionString: process.env.PG_URL, max: 2 });
  else {
    const { Signer } = await import("@aws-sdk/rds-signer");
    const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
    pool = new pg.Pool({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER,
      password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: false }, max: 2 });
  }
  return pool;
}
export async function closePool() { if (pool) { await pool.end(); pool = undefined; } }
