import pg from 'pg';
import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';
const ca = readFileSync(new URL('./rds-ca.pem', import.meta.url), 'utf8');
// Embedded at build time from the checked-in files named on the command line. No SQL is accepted at invoke time.
const MIGRATIONS = __MIGRATION_SQL__;
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
export const handler = async () => {
  const out = { steps: [], readback: {} };
  const c = new pg.Client({ host: process.env.DB_HOST, port: 5432, database: process.env.DB_NAME, user: process.env.DB_USER,
    password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: true, ca }, connectionTimeoutMillis: 8000, statement_timeout: 60000 });
  try {
    await c.connect(); out.steps.push('connected as ' + process.env.DB_USER);
    for (const m of MIGRATIONS) {
      try { await c.query(m.sql); out.steps.push('applied ' + m.name); }
      catch (e) { out.steps.push('FAILED ' + m.name + ': ' + String(e.message).slice(0, 160)); }
    }
    const t = await c.query("SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced FROM pg_class c WHERE c.oid = to_regclass('app.company_claims')");
    out.readback.table = t.rows[0] || null;
    out.readback.policies = (await c.query("SELECT polname, polcmd, pg_get_userbyid(unnest(polroles)) AS role FROM pg_policy WHERE polrelid = 'app.company_claims'::regclass")).rows;
    out.readback.app_api = (await c.query("SELECT has_table_privilege('app_api','app.company_claims','SELECT') AS sel, has_table_privilege('app_api','app.company_claims','INSERT') AS ins, has_table_privilege('app_api','app.company_claims','DELETE') AS del, has_function_privilege('app_api','app.is_admin()','EXECUTE') AS is_admin")).rows[0];
    out.readback.user_access = (await c.query("SELECT to_regclass('app.user_access')::text AS t")).rows[0];
    out.readback.columns = (await c.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='app' AND table_name='company_claims'")).rows[0];
  } catch (e) { out.error = String(e.message).slice(0, 300); }
  finally { await c.end().catch(()=>{}); }
  return out;
};
