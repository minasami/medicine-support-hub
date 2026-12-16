-- 044: admin_unreached() built its answer with a bare SELECT, so plpgsql raised 42601 "query has no destination
-- for result data" and the queue answered 500 for the administrator it is meant for. The result now goes INTO result.

CREATE OR REPLACE FUNCTION pharmalink.admin_unreached() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE result jsonb;
BEGIN
  IF NOT core.is_employer_admin() THEN
    RAISE EXCEPTION 'Active platform employer administrator required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status) ORDER BY c.name), '[]'::jsonb)
    INTO result
    FROM core.companies c
   WHERE c.kind = 'employer'
     AND NOT EXISTS (
       SELECT 1 FROM core.memberships m
       JOIN core.users u ON u.id = m.user_id
       JOIN core.module_roles r ON r.membership_id = m.id
       WHERE m.company_id = c.id AND m.status = 'confirmed' AND m.revoked_at IS NULL
         AND r.module = 'pharmalink' AND r.role = 'recruiter' AND r.revoked_at IS NULL
         AND u.is_active AND u.email IS NOT NULL AND u.email <> '');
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
      JOIN core.companies c ON c.id = a.company_id
      WHERE a.notify_state = 'no_recipient'), '[]'::jsonb));
END $fn$;

ALTER FUNCTION pharmalink.admin_unreached() OWNER TO pharmalink_owner;
REVOKE ALL ON FUNCTION pharmalink.admin_unreached() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.admin_unreached() TO pharmalink_api;
