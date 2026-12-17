// The migration runner: one dedicated Lambda, invoked with a build that has the SQL embedded in it.
//
// Nothing is accepted at invoke time. The files are baked in by build.mjs from the names on its command
// line, so what runs is exactly what was reviewed in the pull request that produced the zip.
//
// It signs its own IAM token for DB_USER (rds-db:connect), applies each file in order, and reports on the
// objects those files actually name - see lib/readback.mjs. It never writes anything except the migrations.
import pg from 'pg';
import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';
import { parseObjects, readback } from '../lib/readback.mjs';

// Embedded at build time: [{name, sql}, ...] in the order given to build.mjs.
const MIGRATIONS = __MIGRATION_SQL__;

const ca = readFileSync(new URL('./rds-ca.pem', import.meta.url), 'utf8');

export const handler = async (event = {}) => {
  const out = {
    ok: false,
    migrations: MIGRATIONS.map((m) => m.name),
    steps: [],
    readback: {},
    missing: [],
    error: null,
  };
  if (event?.dryRun) {
    out.steps.push('dry run: nothing applied');
    out.readback = { planned: parseObjects(MIGRATIONS) };
    out.ok = true;
    return out;
  }

  const signer = new Signer({
    hostname: process.env.DB_HOST,
    port: 5432,
    username: process.env.DB_USER,
    region: process.env.AWS_REGION,
  });
  const client = new pg.Client({
    host: process.env.DB_HOST,
    port: 5432,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: () => signer.getAuthToken(),
    ssl: { rejectUnauthorized: true, ca },
    connectionTimeoutMillis: 8000,
    statement_timeout: 60000,
  });

  let failed = false;
  try {
    await client.connect();
    out.steps.push(`connected as ${process.env.DB_USER} to ${process.env.DB_NAME}`);
    for (const m of MIGRATIONS) {
      try {
        await client.query(m.sql);
        out.steps.push(`applied ${m.name}`);
      } catch (e) {
        failed = true;
        out.steps.push(`FAILED ${m.name}: ${String(e.message).slice(0, 300)}`);
      }
    }
    // Report on the objects this set names, whether or not every file applied: a partial run is exactly
    // when the readback matters most.
    out.readback = await readback(client, parseObjects(MIGRATIONS));
    out.missing = out.readback.missing;
    out.ok = !failed && out.missing.length === 0;
  } catch (e) {
    out.error = String(e.message).slice(0, 300);
  } finally {
    await client.end().catch(() => {});
  }
  return out;
};
