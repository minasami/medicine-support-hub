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
 *   2. This database is shared with other stacks (the catalogue loader, aws-core, aws-pharmalink). Their schemas,
 *      roles and the few tables our migrations read are provisioned below, because the live database has them and
 *      without them a migration that grants on them, or runs a statement as their owner, cannot be replayed.
 *      053-055 are the reason the jobs side has to be here: they create core.erase_user and
 *      pharmalink.scrub_applicant_identity and the policies the erase needs, so a database without the core and
 *      pharmalink schemas cannot apply them at all.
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

/**
 * Schemas, roles and tables owned by the other stacks that share this database.
 *
 * Two things have to be true for the migrations that run in those schemas to replay: the role has to exist, and the
 * tables a migration writes to have to be owned by it, because SET LOCAL ROLE <owner> followed by CREATE POLICY or
 * CREATE FUNCTION on a table it does not own is refused. Both are copied from the owning stack's own migration:
 * aws-core/000-core.sql for core, aws-pharmalink/001-pharmalink.sql and 004-applicant-contact.sql for pharmalink.
 * Only the columns our migrations read are here; the real tables, their constraints and their row-level security
 * belong to those stacks and are tested there.
 */
const OTHER_STACKS = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'core_owner') THEN CREATE ROLE core_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pharmalink_owner') THEN CREATE ROLE pharmalink_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pharmalink_api') THEN CREATE ROLE pharmalink_api NOLOGIN; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS pharmalink;
ALTER SCHEMA core OWNER TO core_owner;
ALTER SCHEMA pharmalink OWNER TO pharmalink_owner;
-- 053 records what production grants the app role: USAGE on core, no CREATE there, no USAGE on pharmalink. The USAGE
-- is what lets app.delete_my_data resolve core.erase_user at all (to_regprocedure needs it), so it belongs here.
GRANT USAGE ON SCHEMA core TO app_owner;
-- Only the columns our migrations read; the real tables belong to the catalogue loader, to aws-core and to
-- aws-pharmalink.
CREATE TABLE IF NOT EXISTS catalog.medicines (id text PRIMARY KEY, doc jsonb, name text, barcode text);
CREATE TABLE IF NOT EXISTS core.companies (id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS core.users (id uuid PRIMARY KEY, auth_subject text, email text, display_name text,
  is_active boolean DEFAULT true, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS core.memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, company_id uuid, status text, revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS core.module_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), membership_id uuid, module text, role text, granted_at timestamptz DEFAULT now(), revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS core.external_ids (provider text, kind text, external_id text, core_id uuid,
  PRIMARY KEY (provider, kind, external_id));
CREATE TABLE IF NOT EXISTS core.platform_roles (user_id uuid, module text, role text, PRIMARY KEY (user_id, module, role));
-- pharmalink.applications as 001-pharmalink.sql and 004-applicant-contact.sql define it: the job and company links are
-- not read by our migrations, the applicant's identity on the row is (053 scrubs it).
CREATE TABLE IF NOT EXISTS pharmalink.applications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid, company_id uuid, applicant_id uuid NOT NULL,
  applicant_name text, applicant_email text, updated_at timestamptz DEFAULT now());
ALTER TABLE core.companies OWNER TO core_owner;
ALTER TABLE core.users OWNER TO core_owner;
ALTER TABLE core.memberships OWNER TO core_owner;
ALTER TABLE core.module_roles OWNER TO core_owner;
ALTER TABLE core.external_ids OWNER TO core_owner;
ALTER TABLE core.platform_roles OWNER TO core_owner;
ALTER TABLE pharmalink.applications OWNER TO pharmalink_owner;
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
