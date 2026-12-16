-- 046: hide retired test companies without touching the audit trail.
-- Deleting them would require deleting their pharmalink.audit rows (FK is NO ACTION), and an audit trail that
-- can be pruned to tidy a list is not an audit trail. So they get a status of their own: archived. Archived
-- companies keep every row (memberships, jobs, applications, audit) and disappear from the admin list; the
-- public board only ever shows verified companies, so nothing public changes.
-- The recruiter picker now also offers only active accounts that have an email: an account with no address is
-- an assignment to nobody, which is the failure this page exists to catch.

ALTER TABLE core.companies DROP CONSTRAINT companies_status_check;
ALTER TABLE core.companies ADD CONSTRAINT companies_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'verified'::text, 'suspended'::text, 'closed'::text, 'archived'::text]));

CREATE OR REPLACE FUNCTION core.admin_employer_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE actor uuid := core.current_user_id(); result jsonb;
BEGIN
  IF actor IS NULL OR NOT EXISTS (
      SELECT FROM core.users u JOIN core.platform_roles p ON p.user_id = u.id
      WHERE u.id = actor AND u.is_active AND p.module = 'platform' AND p.role = 'employer_admin' AND p.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'Active platform employer administrator required' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'companies', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'status', c.status, 'created_at', c.created_at,
        'recruiters', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('user_id', u2.id, 'email', u2.email, 'display_name', u2.display_name) ORDER BY u2.email)
          FROM core.memberships m2
          JOIN core.users u2 ON u2.id = m2.user_id
          JOIN core.module_roles r2 ON r2.membership_id = m2.id AND r2.module = 'pharmalink' AND r2.role = 'recruiter' AND r2.revoked_at IS NULL
          WHERE m2.company_id = c.id AND m2.status = 'confirmed' AND m2.revoked_at IS NULL), '[]'::jsonb))
        ORDER BY c.name)
      FROM core.companies c WHERE c.kind = 'employer' AND c.status <> 'archived'), '[]'::jsonb),
    'candidates', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', u.id, 'email', u.email, 'display_name', u.display_name, 'created_at', u.created_at,
        'employer_companies', COALESCE((
          SELECT jsonb_agg(c3.name ORDER BY c3.name)
          FROM core.memberships m3
          JOIN core.companies c3 ON c3.id = m3.company_id AND c3.kind = 'employer' AND c3.status <> 'archived'
          JOIN core.module_roles r3 ON r3.membership_id = m3.id AND r3.module = 'pharmalink' AND r3.role = 'recruiter' AND r3.revoked_at IS NULL
          WHERE m3.user_id = u.id AND m3.status = 'confirmed' AND m3.revoked_at IS NULL), '[]'::jsonb))
        ORDER BY u.created_at DESC)
      FROM (SELECT * FROM core.users WHERE is_active AND email IS NOT NULL AND email <> '' ORDER BY created_at DESC LIMIT 100) u), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $function$;
