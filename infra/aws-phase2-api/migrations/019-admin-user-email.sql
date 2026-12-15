-- The delegation screen has to show who each delegate is, and app.user_access is self-read only for the API role.
-- One narrow definer function answers that question for a platform admin and nobody else.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE FUNCTION app.admin_user_email(p_user text)
  RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.email FROM app.user_access u
   WHERE app.is_b2b_admin() AND u.user_id = p_user
$$;

REVOKE ALL ON FUNCTION app.admin_user_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_user_email(text) TO app_api;

RESET ROLE;
COMMIT;
