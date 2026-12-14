-- Employer onboarding over the Phase 2 API.
-- The API runtime (app_api) gets EXECUTE on two wrapper functions and nothing else: each wrapper
-- resolves the caller from the verified token identity, sets the actor, and then calls the function
-- that already owns the rules (core.admin_onboard_employer) or reads the admin overview.
-- No new write surface: no INSERT/UPDATE/DELETE grant on any core table is added here.
BEGIN;
SET LOCAL ROLE core_owner;

GRANT USAGE ON SCHEMA core TO app_api;
-- The definer wrapper below runs as core_onboarding_owner and needs to resolve the token subject.
GRANT EXECUTE ON FUNCTION core.resolve_user(text,text) TO core_onboarding_owner;

-- What the admin screen reads: employer companies with their current recruiters, plus the active
-- accounts an administrator can pick as a recruiter. Only an active platform employer_admin gets it.
CREATE FUNCTION core.admin_employer_overview() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
      FROM core.companies c WHERE c.kind = 'employer'), '[]'::jsonb),
    'candidates', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', u.id, 'email', u.email, 'display_name', u.display_name, 'created_at', u.created_at,
        'employer_companies', COALESCE((
          SELECT jsonb_agg(c3.name ORDER BY c3.name)
          FROM core.memberships m3
          JOIN core.companies c3 ON c3.id = m3.company_id AND c3.kind = 'employer'
          JOIN core.module_roles r3 ON r3.membership_id = m3.id AND r3.module = 'pharmalink' AND r3.role = 'recruiter' AND r3.revoked_at IS NULL
          WHERE m3.user_id = u.id AND m3.status = 'confirmed' AND m3.revoked_at IS NULL), '[]'::jsonb))
        ORDER BY u.created_at DESC)
      FROM (SELECT * FROM core.users WHERE is_active ORDER BY created_at DESC LIMIT 100) u), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

CREATE FUNCTION core.admin_employer_overview_api(provider text, subject text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('msh.user_id', COALESCE(core.resolve_user(provider, subject)::text, ''), true);
  RETURN core.admin_employer_overview();
END $$;

CREATE FUNCTION core.admin_onboard_employer_api(provider text, subject text, company uuid, recruiter uuid, company_name text, approval_reference text)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('msh.user_id', COALESCE(core.resolve_user(provider, subject)::text, ''), true);
  RETURN core.admin_onboard_employer(company, recruiter, company_name, approval_reference);
END $$;

REVOKE ALL ON FUNCTION core.admin_employer_overview() FROM PUBLIC;
REVOKE ALL ON FUNCTION core.admin_employer_overview_api(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.admin_onboard_employer_api(text,text,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.admin_employer_overview_api(text,text) TO app_api;
GRANT EXECUTE ON FUNCTION core.admin_onboard_employer_api(text,text,uuid,uuid,text,text) TO app_api;

RESET ROLE;
-- Ownership goes to the dedicated definer role from 001, done as the migration role (same step 001 takes).
ALTER FUNCTION core.admin_employer_overview() OWNER TO core_onboarding_owner;
ALTER FUNCTION core.admin_employer_overview_api(text,text) OWNER TO core_onboarding_owner;
ALTER FUNCTION core.admin_onboard_employer_api(text,text,uuid,uuid,text,text) OWNER TO core_onboarding_owner;
COMMIT;
