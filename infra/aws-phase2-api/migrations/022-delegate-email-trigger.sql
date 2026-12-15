-- The delegation screen has to name the person, not their internal id. Two pieces make that true without the
-- handler knowing anything about it: the email is kept on the delegation when it is created, and the lookup the
-- screen already uses falls back to it.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.fill_delegate_email()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.email IS NULL OR btrim(NEW.email) = '' THEN
    SELECT u.email INTO NEW.email FROM app.user_access u WHERE u.user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS fill_email ON app.commission_delegates;
CREATE TRIGGER fill_email BEFORE INSERT OR UPDATE ON app.commission_delegates
  FOR EACH ROW EXECUTE FUNCTION app.fill_delegate_email();

CREATE OR REPLACE FUNCTION app.admin_user_email(p_user text)
  RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(
           (SELECT u.email FROM app.user_access u WHERE u.user_id = p_user),
           (SELECT d.email FROM app.commission_delegates d WHERE d.user_id = p_user)
         )
   WHERE app.is_b2b_admin()
$$;

REVOKE ALL ON FUNCTION app.admin_user_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_user_email(text) TO app_api;

RESET ROLE;
COMMIT;
