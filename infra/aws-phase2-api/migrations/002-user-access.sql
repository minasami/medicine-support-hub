-- MedS Hub Phase 2 API: per-user access labels and prefs (replaces Appwrite Auth labels/prefs). NOT APPLIED.
-- Run once as the migration administrator, after 001-app-schema.sql.
--
-- Why: staff role and company access (platform_admin, company:<slug>, company_rep, prefs.role, prefs.company_slug) are stored
-- as Appwrite Auth labels and prefs and read by apps/web/src/lib/map-appwrite-user-access.ts. Cognito does not carry them, so
-- they move here. Loaded from the Appwrite users export (labels, prefs); rows keep the Appwrite $id as user_id, the same id
-- the Cognito custom:appwrite_id claim maps to. The web app uses this for navigation only. Server-side authorization keeps
-- being decided in the database per request (pharmacy_members, RLS), never from labels the client holds.
-- The API role can only read its own row. Nothing in the API writes this table; only the loader (app_owner) does.
BEGIN;
SET LOCAL ROLE app_owner;
CREATE TABLE app.user_access (
  user_id app.doc_id PRIMARY KEY,
  email text CHECK (email IS NULL OR length(email) <= 320),
  labels text[] NOT NULL DEFAULT '{}' CHECK (cardinality(labels) <= 50),
  prefs jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(prefs) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER user_access_touch BEFORE UPDATE ON app.user_access FOR EACH ROW EXECUTE FUNCTION app.touch();
ALTER TABLE app.user_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.user_access FORCE ROW LEVEL SECURITY;
CREATE POLICY loader_rw ON app.user_access FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY self_read ON app.user_access FOR SELECT TO app_api USING (user_id = app.actor());
REVOKE ALL ON app.user_access FROM PUBLIC;
GRANT SELECT ON app.user_access TO app_api;
COMMIT;
