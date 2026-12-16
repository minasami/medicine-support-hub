-- The employer notification needs the recruiters' addresses for a company. pharmalink_api
-- cannot read other users' rows (core.users self_read), so this definer function answers exactly
-- that question and nothing else.
BEGIN;

-- The definer identity matters: this function reads other users' rows, and every core table has RLS
-- forced, so it only works as a role the owner_read policies cover. Created without a role it belongs
-- to whoever applied the migration - on the live database that made medshub_admin the owner, which is
-- why a replay showed a different owner for the same object. Pin it to core_owner, which owns the
-- tables and carries the owner_read policies.
SET LOCAL ROLE core_owner;

CREATE OR REPLACE FUNCTION core.pharmalink_recipients(p_company uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT u.email) FILTER (WHERE u.email IS NOT NULL), '{}'::text[])
    FROM core.memberships ms
    JOIN core.module_roles mr ON mr.membership_id = ms.id
    JOIN core.users u ON u.id = ms.user_id
   WHERE ms.company_id = p_company
     AND mr.module = 'pharmalink'
     AND mr.role = 'recruiter'
     AND mr.revoked_at IS NULL
     AND u.is_active
$$;

REVOKE ALL ON FUNCTION core.pharmalink_recipients(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.pharmalink_recipients(uuid) TO pharmalink_api;


COMMIT;
