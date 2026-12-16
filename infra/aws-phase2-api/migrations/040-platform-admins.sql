-- Platform administrators manageable from the admin screen instead of by hand in the database.
-- Two sources of authority, both checked by app.is_admin() / app.is_b2b_admin():
--   1. the existing app.user_access label 'platform_admin' (the original source of truth);
--   2. an active row in app.platform_admin_grants, matched on the caller's verified email claim
--      (msh.email, set per request by the API from the token, never from the request body).
BEGIN;
SET LOCAL ROLE app_owner;

CREATE TABLE app.platform_admin_grants (
  email text PRIMARY KEY CHECK (length(email) BETWEEN 3 AND 320 AND email = lower(email)),
  granted_by text,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by text
);

CREATE OR REPLACE FUNCTION app.caller_email() RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NULLIF(lower(btrim(current_setting('msh.email', true))), '')
$$;

CREATE OR REPLACE FUNCTION app.is_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.user_access a WHERE a.user_id = app.actor() AND 'platform_admin' = ANY(a.labels))
      OR EXISTS (SELECT 1 FROM app.platform_admin_grants g WHERE g.email = app.caller_email() AND g.revoked_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION app.is_b2b_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.user_access a WHERE a.user_id = app.actor() AND 'platform_admin' = ANY(a.labels))
      OR EXISTS (SELECT 1 FROM app.platform_admin_grants g WHERE g.email = app.caller_email() AND g.revoked_at IS NULL)
$$;

-- Who can administer the platform right now, and whether the caller may remove each one.
CREATE OR REPLACE FUNCTION app.platform_admin_list() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE me text := app.caller_email(); result jsonb;
BEGIN
  IF NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Platform administrator required' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_agg(row ORDER BY row->>'email') INTO result FROM (
    SELECT jsonb_build_object(
      'email', lower(a.email), 'source', 'account', 'granted_at', a.updated_at,
      'self', lower(a.email) = me, 'removable', lower(a.email) IS DISTINCT FROM me) AS row
      FROM app.user_access a
     WHERE 'platform_admin' = ANY(a.labels) AND a.email IS NOT NULL AND btrim(a.email) <> ''
    UNION ALL
    SELECT jsonb_build_object(
      'email', g.email, 'source', 'grant', 'granted_at', g.granted_at,
      'self', g.email = me, 'removable', g.email IS DISTINCT FROM me)
      FROM app.platform_admin_grants g
     WHERE g.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM app.user_access a2
                        WHERE lower(a2.email) = g.email AND 'platform_admin' = ANY(a2.labels))
  ) s;
  RETURN COALESCE(result, '[]'::jsonb);
END $$;

-- Grant or remove platform administrator access for one email. Returns the refreshed list.
CREATE OR REPLACE FUNCTION app.platform_admin_set(p_email text, p_active boolean) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  me text := app.caller_email();
  addr text := lower(btrim(COALESCE(p_email, '')));
  uid app.doc_id;
BEGIN
  IF NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Platform administrator required' USING ERRCODE = '42501';
  END IF;
  IF addr !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE = '22023';
  END IF;
  SELECT a.user_id INTO uid FROM app.user_access a WHERE lower(a.email) = addr LIMIT 1;

  IF p_active THEN
    INSERT INTO app.platform_admin_grants AS g (email, granted_by, granted_at, revoked_at, revoked_by)
      VALUES (addr, app.actor(), now(), NULL, NULL)
      ON CONFLICT (email) DO UPDATE
        SET granted_at = now(), granted_by = app.actor(), revoked_at = NULL, revoked_by = NULL;
    IF uid IS NOT NULL THEN
      UPDATE app.user_access
         SET labels = ARRAY(SELECT DISTINCT unnest(labels || ARRAY['platform_admin'])), updated_at = now()
       WHERE user_id = uid;
    END IF;
  ELSE
    IF addr = me THEN
      RAISE EXCEPTION 'You cannot remove your own administrator access' USING ERRCODE = '22023';
    END IF;
    UPDATE app.platform_admin_grants g SET revoked_at = now(), revoked_by = app.actor()
     WHERE g.email = addr AND g.revoked_at IS NULL;
    IF NOT FOUND AND (uid IS NULL OR NOT EXISTS (
         SELECT 1 FROM app.user_access a WHERE a.user_id = uid AND 'platform_admin' = ANY(a.labels))) THEN
      RAISE EXCEPTION 'That email is not a platform administrator' USING ERRCODE = '22023';
    END IF;
    IF uid IS NOT NULL THEN
      UPDATE app.user_access SET labels = array_remove(labels, 'platform_admin'), updated_at = now()
       WHERE user_id = uid;
    END IF;
  END IF;
  RETURN app.platform_admin_list();
END $$;

REVOKE ALL ON FUNCTION app.caller_email(), app.platform_admin_list(), app.platform_admin_set(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.caller_email(), app.platform_admin_list(), app.platform_admin_set(text, boolean) TO app_api;

RESET ROLE;
COMMIT;
