-- The affiliate module reads two facts from core: does this company exist, and is this person a member of it.
--
-- It cannot read the tables directly. Every core table is FORCE RLS with a self-read policy that only shows the
-- current actor's own rows, so a module reading core.memberships sees nothing useful and cannot be granted past
-- that without weakening core's own model. These two SECURITY DEFINER helpers answer the question without
-- exposing a row, and they are the only core access the affiliate module is given.
BEGIN;
SET LOCAL ROLE core_owner;

CREATE FUNCTION core.company_exists(p_company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT FROM core.companies c WHERE c.id = p_company)
$$;

-- True when the given IdP subject (today the Appwrite $id) is an active user with a confirmed, unrevoked
-- membership of that company. Deliberately takes the subject as an argument: the affiliate module asks about the
-- affiliate, not about whoever is calling.
CREATE FUNCTION core.subject_is_member(p_auth_subject text, p_company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.memberships m ON m.user_id = u.id
    WHERE u.auth_subject = p_auth_subject
      AND u.is_active
      AND m.company_id = p_company
      AND m.status = 'confirmed'
      AND m.revoked_at IS NULL)
$$;

REVOKE ALL ON FUNCTION core.company_exists(uuid), core.subject_is_member(text, uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA core TO app_owner, app_api;
-- Only the owner needs these: 018's SECURITY DEFINER functions call them. app_api never asks core who belongs to
-- what, and a grant here would answer membership questions about any subject on the API role's behalf.
GRANT EXECUTE ON FUNCTION core.company_exists(uuid), core.subject_is_member(text, uuid) TO app_owner;
REVOKE ALL ON FUNCTION core.company_exists(uuid), core.subject_is_member(text, uuid) FROM app_api;

RESET ROLE;
COMMIT;
