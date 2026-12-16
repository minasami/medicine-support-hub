-- 042: an application that reached nobody is recorded as such, and an administrator can find it.
--
-- Until now the apply route returned silently when a company had no recruiter address: the application row was
-- written, no email was queued, and nothing anywhere said so. The row now carries that outcome, and the admin
-- screen can list every application that reached nobody with its company and posting so it can be chased.
--
-- No fallback address: a candidate's details are never sent to an address the company did not choose.

ALTER TABLE pharmalink.applications
  ADD COLUMN IF NOT EXISTS notify_state text NOT NULL DEFAULT 'pending'
  CHECK (notify_state IN ('pending', 'sent', 'no_recipient'));

COMMENT ON COLUMN pharmalink.applications.notify_state IS
  'sent = the employer notification was queued; no_recipient = the company had no recruiter address, so nobody was told.';

-- The admin function reads every posting and application, which no applicant-facing policy allows. It runs as
-- pharmalink_owner, which is NOLOGIN and used only by definer functions; FORCE RLS is on, so it needs its own
-- read policy rather than an exemption.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='pharmalink' AND tablename='applications' AND policyname='owner_admin_read') THEN
    CREATE POLICY owner_admin_read ON pharmalink.applications FOR SELECT TO pharmalink_owner USING (true);
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='pharmalink' AND tablename='jobs' AND policyname='owner_admin_read') THEN
    CREATE POLICY owner_admin_read ON pharmalink.jobs FOR SELECT TO pharmalink_owner USING (true);
  END IF;
END $$;

-- Who may look: an active platform employer_admin, decided in the database, never by the API.
CREATE OR REPLACE FUNCTION core.is_employer_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.platform_roles p ON p.user_id = u.id
    WHERE u.id = core.current_user_id() AND u.is_active
      AND p.module = 'platform' AND p.role = 'employer_admin' AND p.revoked_at IS NULL)
$$;
REVOKE ALL ON FUNCTION core.is_employer_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.is_employer_admin() TO pharmalink_api;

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
