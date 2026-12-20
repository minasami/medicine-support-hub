/**
 * One embedded database for the handler tests, built from the migrations that are actually in this folder.
 *
 * The suite used to name a pinned list of migration files, which is how it went quietly stale: the schema
 * moved on, the list did not, and the subtests kept failing while nothing ran them. This applies every
 * migration in filename order instead, with two deliberate exceptions:
 *
 *   1. 043 carries the platform-administrator grant for one real account and raises when that email is
 *      absent. That is right in production and wrong in a database of synthetic rows, so it is skipped;
 *      044 is the same file's permission half and is applied with the rest.
 *   2. This database is shared with other stacks (the catalogue loader, aws-core). Their schemas, roles and
 *      the few tables our migrations read are provisioned below, because the live database has them and
 *      without them a migration that grants on them cannot be replayed.
 */
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS = new URL('../migrations/', import.meta.url);
const SKIP = new Set([
  // Carries the platform-administrator grant for one real account and raises when that email is absent.
  '043-b2b-extra-grant-and-owner-admin.sql',
  // A one-off cleanup of a specific production row, not schema: it raises when that row is gone, which is
  // exactly what should happen in production and exactly what must not happen here.
  '045-cleanup-b2b-test-registrant.sql',
  '046-erase-b2b-buyer-and-cleanup-test-row.sql',
]);

/** Schemas, roles and tables owned by the other stacks that share this database. */
const OTHER_STACKS = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'core_owner') THEN CREATE ROLE core_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pharmalink_api') THEN CREATE ROLE pharmalink_api NOLOGIN; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS core;
GRANT USAGE, CREATE ON SCHEMA core TO core_owner;
-- Only the columns our migrations read; the real tables belong to the catalogue loader and to aws-core.
CREATE TABLE IF NOT EXISTS catalog.medicines (id text PRIMARY KEY, doc jsonb, name text, barcode text);
CREATE TABLE IF NOT EXISTS core.companies (id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS core.users (id uuid PRIMARY KEY, auth_subject text, email text, is_active boolean DEFAULT true);
CREATE TABLE IF NOT EXISTS core.memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, company_id uuid, status text, revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS core.module_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), membership_id uuid, module text, role text, granted_at timestamptz DEFAULT now(), revoked_at timestamptz);
`;

/**
 * A fresh database with every migration applied and the synthetic fixture loaded.
 * Returns the PGlite handle; the caller decides which role to run as.
 */
export async function openTestDatabase({ fixture = true } = {}) {
  const sql = new PGlite();
  const names = (await readdir(MIGRATIONS)).filter(f => f.endsWith('.sql')).sort().filter(f => !SKIP.has(f));
  const run = async file => sql.exec(await readFile(new URL(file, MIGRATIONS), 'utf8'));

  // The access tables exist after 002; the synthetic rows go in before the rest of the schema uses them.
  const cut = names.indexOf('002-user-access.sql');
  for (const f of names.slice(0, cut + 1)) await run(f);
  if (fixture) await sql.exec(await readFile(new URL('./fixture.sql', import.meta.url), 'utf8'));
  await sql.exec(OTHER_STACKS);
  for (const f of names.slice(cut + 1)) await run(f);
  return sql;
}
