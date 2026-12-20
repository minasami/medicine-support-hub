-- 043: two things the AWS buyer move needs, and nothing else.
--
-- 1) The API writes the buyer's free-form `extra` column (street address, map pin, and now the consent
--    record). The column-level grants in 010 covered every other column but never `extra`, so every
--    registration was refused with a 42501 that the handler maps to a bare "Access denied". This widens
--    the API role to the one column it now owns. Nothing else on the table changes.
--
-- 2) Restore the platform administrator the AWS move left behind. Admin authority on this stack is either
--    the platform_admin label in app.user_access or an active row in app.platform_admin_grants (040).
--    The grant is matched on the owner's verified email and never on a hand-typed id, and the migration
--    raises rather than silently granting nobody when that email has no access row.
BEGIN;
SET LOCAL ROLE app_owner;

GRANT INSERT (extra), UPDATE (extra) ON app.b2b_buyers TO app_api;

DO $$
DECLARE
  owner_email constant text := 'minasamitawfiksaad@gmail.com';
  owner_user  text;
BEGIN
  SELECT a.user_id INTO owner_user FROM app.user_access a WHERE lower(a.email) = owner_email LIMIT 1;
  IF owner_user IS NULL THEN
    RAISE EXCEPTION 'no app.user_access row for %; refusing to guess an administrator id', owner_email;
  END IF;
  INSERT INTO app.platform_admin_grants AS g (email, granted_by, granted_at)
  VALUES (owner_email, 'migration-043', now())
  ON CONFLICT (email) DO UPDATE SET granted_at = now(), revoked_at = NULL, revoked_by = NULL;
  RAISE NOTICE 'platform admin restored for % (app.user_access.user_id=%)', owner_email, owner_user;
END $$;

RESET ROLE;
COMMIT;
