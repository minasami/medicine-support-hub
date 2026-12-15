-- What the employer sees on an application: the applicant's name, and their email when they have one.
--
-- The employer desk listed the raw internal user id because pharmalink.applications carried no identity of
-- its own and the module has no business reading another person's profile. The candidate shares these two
-- fields by applying: they are copied from the applicant's own row at insert time, so the employer reads
-- only what the applicant chose to send, and nothing here can read a profile for anyone else.
BEGIN;
ALTER TABLE pharmalink.applications
  ADD COLUMN applicant_name text CHECK (applicant_name IS NULL OR length(applicant_name) <= 200),
  ADD COLUMN applicant_email text CHECK (applicant_email IS NULL OR length(applicant_email) <= 320);
-- Column-level insert only, the same shape as the existing INSERT grant.
GRANT INSERT(applicant_name, applicant_email) ON pharmalink.applications TO pharmalink_api;
-- The applicant's own profile row. The table's policy is self-only (app.user_profiles: user_id = app.actor()),
-- so this grant lets the module read the caller's own display name and nobody else's.
DO $$ BEGIN
  IF to_regclass('app.user_profiles') IS NOT NULL AND EXISTS (SELECT FROM pg_roles WHERE rolname='pharmalink_api') THEN
    EXECUTE 'GRANT SELECT(user_id, display_name) ON app.user_profiles TO pharmalink_api';
  END IF;
END $$;
COMMIT;
