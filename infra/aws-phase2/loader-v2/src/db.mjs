// RDS connection for the load step (runs inside the phase-1 VPC, which already has a free S3 gateway endpoint).
// Default: IAM auth as role appwrite_import (no secret, no Secrets Manager endpoint). DATABASE_URL is for local tests.
export async function connectDb(env = process.env) {
  const { default: pg } = await import('pg');
  let cfg;
  if (env.DATABASE_URL) cfg = { connectionString: env.DATABASE_URL };
  else {
    const { Signer } = await import('@aws-sdk/rds-signer');
    const user = env.IMPORT_DB_USER || 'appwrite_import';
    const signer = new Signer({ hostname: env.DB_HOST, port: 5432, username: user, region: env.AWS_REGION || 'us-east-1' });
    cfg = { host: env.DB_HOST, database: env.DB_NAME || 'medshub', user, password: await signer.getAuthToken(),
      // Same TLS setting as the phase-1 loader; set RDS_CA_BUNDLE to the AWS RDS CA bundle file to verify the server certificate.
      ssl: env.RDS_CA_BUNDLE ? { ca: (await import('node:fs')).readFileSync(env.RDS_CA_BUNDLE, 'utf8') } : { rejectUnauthorized: false } };
  }
  const c = new pg.Client(cfg); await c.connect(); return c;
}

// One-time, run by an admin session (e.g. the phase-1 loader's {"sql": ...} admin op): creates the IAM-auth role.
export const IMPORT_ROLE_SQL = `DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='appwrite_import') THEN CREATE ROLE appwrite_import LOGIN; END IF; END$$;
GRANT rds_iam TO appwrite_import;
GRANT CREATE ON DATABASE medshub TO appwrite_import;
GRANT USAGE ON SCHEMA catalog TO appwrite_import;
GRANT SELECT ON ALL TABLES IN SCHEMA catalog TO appwrite_import;
ALTER ROLE appwrite_import SET statement_timeout = '300s';`;
