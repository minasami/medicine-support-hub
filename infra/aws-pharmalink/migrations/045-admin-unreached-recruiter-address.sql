-- 045: admin queue for applications that reached no recruiter.
-- Root cause of "every verified employer is flagged": pharmalink.admin_unreached() tested
-- core.memberships/module_roles/users as pharmalink_owner, which has no read policy on those
-- tables, so the EXISTS subquery always saw zero rows.
-- Fix without widening any policy: a core-owned, admin-gated SECURITY DEFINER predicate that
-- returns only a boolean, and the pharmalink queue function rebuilt on top of it.

CREATE OR REPLACE FUNCTION core.company_has_recruiter_address(p_company uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF NOT core.is_employer_admin() THEN
    RAISE EXCEPTION 'Active platform employer administrator required' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1
      FROM core.memberships m
      JOIN core.users u ON u.id = m.user_id
      JOIN core.module_roles r ON r.membership_id = m.id
     WHERE m.company_id = p_company
       AND m.status = 'confirmed' AND m.revoked_at IS NULL
       AND r.module = 'pharmalink' AND r.role = 'recruiter' AND r.revoked_at IS NULL
       AND u.is_active AND u.email IS NOT NULL AND u.email <> '');
END $function$;

ALTER FUNCTION core.company_has_recruiter_address(uuid) OWNER TO core_owner;
REVOKE ALL ON FUNCTION core.company_has_recruiter_address(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.company_has_recruiter_address(uuid) TO pharmalink_owner;

CREATE OR REPLACE FUNCTION pharmalink.admin_unreached()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE result jsonb;
BEGIN
  IF NOT core.is_employer_admin() THEN
    RAISE EXCEPTION 'Active platform employer administrator required' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status) ORDER BY c.name), '[]'::jsonb)
    INTO result
    FROM core.companies c
   WHERE c.kind = 'employer'
     AND NOT core.company_has_recruiter_address(c.id);

  RETURN jsonb_build_object(
    'companies_without_address', result,
    'applications', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'application_id', a.id, 'created_at', a.created_at,
        'applicant_name', a.applicant_name, 'applicant_email', a.applicant_email,
        'job_id', a.job_id, 'job_title', j.title,
        'company_id', a.company_id, 'company_name', c.name) ORDER BY a.created_at DESC)
      FROM pharmalink.applications a
      JOIN pharmalink.jobs j ON j.id = a.job_id
      LEFT JOIN core.companies c ON c.id = a.company_id
      WHERE a.notify_state = 'no_recipient'), '[]'::jsonb));
END $function$;
