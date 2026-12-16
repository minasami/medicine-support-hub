-- The employer notification needs the recruiters' addresses for a company. pharmalink_api
-- cannot read other users' rows (core.users self_read), so this definer function answers exactly
-- that question and nothing else.
BEGIN;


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
