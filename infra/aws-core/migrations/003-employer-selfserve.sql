-- Self-serve employer start, and the administrator click that makes it real.
--
-- Two new paths, both narrow, and one new primitive they need:
--
--  1. core.employer_self_start(name): a signed-in active person creates their own employer company in
--     status 'pending' with their own confirmed membership and the pharmalink recruiter role. Nobody
--     approves it and nothing becomes public: 'pending' is not 'verified', so core.has_module_role()
--     still refuses the company everywhere (that is what keeps a self-started company powerless until
--     it is verified). One pending company per person, three employer companies at most.
--
--  2. core.verify_employer(company, reference): an active platform employer_admin moves a pending
--     employer company to 'verified' and publishes that company's drafts in the same transaction, so
--     the employer's postings go live at the moment of the click.
--
--  The primitive: core.can_manage_employer(company) answers "does the caller hold the pharmalink
--  recruiter role here" WITHOUT requiring the company to be verified. It exists so a pending employer
--  can draft postings. It grants nothing on its own: every publish path still calls
--  core.has_module_role(), which requires 'verified'.
--
-- Depends on infra/aws-pharmalink/migrations/002-employer-drafts.sql, which creates
-- pharmalink.publish_company_drafts(uuid). The assertion below fails here, loudly, rather than at the
-- administrator's first click if that module migration has not run.
BEGIN;
DO $$ BEGIN
  IF to_regprocedure('pharmalink.publish_company_drafts(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Apply infra/aws-pharmalink/migrations/002-employer-drafts.sql first';
  END IF;
END $$;

-- A new privileged identity, execute-only: it can create one pending employer company per person and
-- nothing else. Refuse to reuse an existing role whose grants may be broader than this contract.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'core_employer_selfserve_owner') THEN
    CREATE ROLE core_employer_selfserve_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'core_employer_selfserve_owner'
             AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolcanlogin)) THEN
    RAISE EXCEPTION 'Unsafe existing core_employer_selfserve_owner role';
  END IF;
END $$;

SET LOCAL ROLE core_owner;

-- ---------------------------------------------------------------------------------------------------
-- 1. The draft-capable recruiter check. Same membership + module role as core.has_module_role, minus the
--    'verified' requirement on the company. Deliberately NOT named has_module_role: a reader must not
--    mistake it for the authorization primitive.
CREATE FUNCTION core.can_manage_employer(company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.memberships m ON m.user_id = u.id AND m.status = 'confirmed' AND m.revoked_at IS NULL
    JOIN core.module_roles r ON r.membership_id = m.id AND r.module = 'pharmalink' AND r.role = 'recruiter' AND r.revoked_at IS NULL
    WHERE u.id = core.current_user_id() AND u.is_active AND m.company_id = company)
$$;

-- ---------------------------------------------------------------------------------------------------
-- 2. The employer's own companies, whatever their status. A pending company is not readable through the
--    self_read policy on core.companies (that one only exposes verified rows), so the desk asks here.
CREATE FUNCTION core.my_employer_companies() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status, 'created_at', c.created_at)
    ORDER BY c.created_at DESC), '[]'::jsonb)
  FROM core.companies c
  WHERE c.kind = 'employer' AND core.can_manage_employer(c.id)
$$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Self-serve start.
CREATE FUNCTION core.employer_self_start(company_name text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid := core.current_user_id(); employer core.companies%ROWTYPE; membership core.memberships%ROWTYPE;
  pending_id uuid; total int;
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT FROM core.users WHERE id = actor AND is_active) THEN
    RAISE EXCEPTION 'An active signed-in user is required' USING ERRCODE = '42501';
  END IF;
  IF company_name IS NULL OR length(btrim(company_name)) NOT BETWEEN 2 AND 200 THEN
    RAISE EXCEPTION 'Company name must be 2-200 characters' USING ERRCODE = '22023';
  END IF;
  -- Serialize this person's starts so a double-click cannot create two companies.
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text || ':employer-self-start', 0));
  -- Already waiting for verification: hand back the same company instead of creating another one.
  SELECT c.id INTO pending_id FROM core.companies c
    JOIN core.memberships m ON m.company_id = c.id AND m.user_id = actor AND m.status = 'confirmed' AND m.revoked_at IS NULL
    JOIN core.module_roles r ON r.membership_id = m.id AND r.module = 'pharmalink' AND r.role = 'recruiter' AND r.revoked_at IS NULL
    WHERE c.kind = 'employer' AND c.status = 'pending'
    ORDER BY c.created_at LIMIT 1;
  IF pending_id IS NOT NULL THEN
    RETURN jsonb_build_object('company_id', pending_id, 'status', 'pending', 'created', false);
  END IF;
  SELECT count(*) INTO total FROM core.companies c
    JOIN core.memberships m ON m.company_id = c.id AND m.user_id = actor AND m.status = 'confirmed' AND m.revoked_at IS NULL
    WHERE c.kind = 'employer';
  IF total >= 3 THEN
    RAISE EXCEPTION 'This account already represents three employer companies' USING ERRCODE = '22023';
  END IF;
  INSERT INTO core.companies(kind, name, status) VALUES ('employer', btrim(company_name), 'pending') RETURNING * INTO employer;
  INSERT INTO core.memberships(user_id, company_id, status, confirmed_at) VALUES (actor, employer.id, 'confirmed', now())
    RETURNING * INTO membership;
  INSERT INTO core.module_roles(membership_id, module, role, granted_by) VALUES (membership.id, 'pharmalink', 'recruiter', actor);
  -- The company triggers already audited the three inserts; this records the decision that produced them.
  INSERT INTO core.audit(actor_id, company_id, action, entity_id, details)
    VALUES (actor, employer.id, 'employer.self_start', membership.id,
      jsonb_build_object('module', 'pharmalink', 'role', 'recruiter', 'status', 'pending', 'database_principal', session_user));
  RETURN jsonb_build_object('company_id', employer.id, 'membership_id', membership.id, 'status', 'pending', 'created', true);
END $$;

-- Token identity in, rules out: the API runtime never needs to write msh.user_id itself.
CREATE FUNCTION core.employer_self_start_api(provider text, subject text, company_name text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('msh.user_id', COALESCE(core.resolve_user(provider, subject)::text, ''), true);
  RETURN core.employer_self_start(company_name);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Administrator verification. Same administrator rule as 001: an explicit, non-revoked
--    platform/employer_admin grant on an active user, never self-enrolment, never a runtime.
CREATE FUNCTION core.verify_employer(company uuid, approval_reference text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid := core.current_user_id(); employer core.companies%ROWTYPE; published int := 0;
BEGIN
  IF actor IS NULL OR NOT EXISTS (
      SELECT FROM core.users u JOIN core.platform_roles p ON p.user_id = u.id
      WHERE u.id = actor AND u.is_active AND p.module = 'platform' AND p.role = 'employer_admin' AND p.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'Active platform employer administrator required' USING ERRCODE = '42501';
  END IF;
  IF company IS NULL OR approval_reference IS NULL OR approval_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{2,119}$' THEN
    RAISE EXCEPTION 'Company ID and approval reference required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(company::text, 0));
  SELECT * INTO employer FROM core.companies WHERE id = company;
  IF NOT FOUND OR employer.kind <> 'employer' THEN
    RAISE EXCEPTION 'Employer company not found' USING ERRCODE = '22023';
  END IF;
  IF employer.status = 'pending' THEN
    UPDATE core.companies SET status = 'verified', updated_at = now() WHERE id = company AND status = 'pending';
  ELSIF employer.status <> 'verified' THEN
    RAISE EXCEPTION 'Only a pending or verified employer company can be verified' USING ERRCODE = '22023';
  END IF;
  -- Publishing is idempotent: a retried verification publishes whatever is still a draft.
  published := pharmalink.publish_company_drafts(company);
  INSERT INTO core.audit(actor_id, company_id, action, entity_id, details)
    VALUES (actor, company, 'employer.verify', company, jsonb_build_object(
      'approval_reference', approval_reference, 'published_drafts', published, 'database_principal', session_user));
  RETURN jsonb_build_object('company_id', company, 'status', 'verified', 'published_drafts', published,
    'already_verified', employer.status = 'verified');
END $$;

CREATE FUNCTION core.verify_employer_api(provider text, subject text, company uuid, approval_reference text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('msh.user_id', COALESCE(core.resolve_user(provider, subject)::text, ''), true);
  RETURN core.verify_employer(company, approval_reference);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- Grants and RLS for the self-serve identity: reads to check what exists, and exactly four inserts.
GRANT USAGE ON SCHEMA core TO core_employer_selfserve_owner;
GRANT EXECUTE ON FUNCTION core.current_user_id(), core.resolve_user(text,text) TO core_employer_selfserve_owner;
GRANT SELECT ON core.users, core.companies, core.memberships, core.module_roles TO core_employer_selfserve_owner;
GRANT INSERT ON core.companies, core.memberships, core.module_roles, core.audit TO core_employer_selfserve_owner;
CREATE POLICY selfserve_read ON core.users FOR SELECT TO core_employer_selfserve_owner USING (true);
CREATE POLICY selfserve_read ON core.companies FOR SELECT TO core_employer_selfserve_owner USING (true);
CREATE POLICY selfserve_read ON core.memberships FOR SELECT TO core_employer_selfserve_owner USING (true);
CREATE POLICY selfserve_read ON core.module_roles FOR SELECT TO core_employer_selfserve_owner USING (true);
CREATE POLICY selfserve_insert ON core.companies FOR INSERT TO core_employer_selfserve_owner
  WITH CHECK (kind = 'employer' AND status = 'pending');
CREATE POLICY selfserve_insert ON core.memberships FOR INSERT TO core_employer_selfserve_owner
  WITH CHECK (user_id = core.current_user_id() AND status = 'confirmed' AND confirmed_at IS NOT NULL AND revoked_at IS NULL);
CREATE POLICY selfserve_insert ON core.module_roles FOR INSERT TO core_employer_selfserve_owner
  WITH CHECK (module = 'pharmalink' AND role = 'recruiter' AND granted_by = core.current_user_id() AND revoked_at IS NULL);
CREATE POLICY selfserve_append ON core.audit FOR INSERT TO core_employer_selfserve_owner
  WITH CHECK (action = 'employer.self_start');

-- The verifier needs the one transition pending -> verified, and its own audit action. Nothing else.
GRANT UPDATE ON core.companies TO core_onboarding_owner;
-- Its API wrapper resolves the token subject itself (002-core grants this on the live database; repeat it here
-- so this migration stands on its own).
GRANT EXECUTE ON FUNCTION core.resolve_user(text,text) TO core_onboarding_owner;
CREATE POLICY verify_update ON core.companies FOR UPDATE TO core_onboarding_owner
  USING (kind = 'employer' AND status = 'pending') WITH CHECK (kind = 'employer' AND status = 'verified');
CREATE POLICY verify_append ON core.audit FOR INSERT TO core_onboarding_owner
  WITH CHECK (action = 'employer.verify');

REVOKE ALL ON FUNCTION core.can_manage_employer(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.my_employer_companies() FROM PUBLIC;
REVOKE ALL ON FUNCTION core.employer_self_start(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.employer_self_start_api(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.verify_employer(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.verify_employer_api(text,text,uuid,text) FROM PUBLIC;
RESET ROLE;

-- Ownership goes to the dedicated definer roles (as the migration role, the same step 001/002 take).
ALTER FUNCTION core.can_manage_employer(uuid) OWNER TO core_owner;
ALTER FUNCTION core.my_employer_companies() OWNER TO core_owner;
ALTER FUNCTION core.employer_self_start(text) OWNER TO core_employer_selfserve_owner;
ALTER FUNCTION core.employer_self_start_api(text,text,text) OWNER TO core_employer_selfserve_owner;
ALTER FUNCTION core.verify_employer(uuid,text) OWNER TO core_onboarding_owner;
ALTER FUNCTION core.verify_employer_api(text,text,uuid,text) OWNER TO core_onboarding_owner;

-- Module runtimes get the read helper the desk needs; the API gets the two wrappers and nothing else. Each
-- grant is guarded so this migration also applies on a database where a module is not installed yet.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'pharmalink_api') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION core.my_employer_companies() TO pharmalink_api';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_api') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION core.my_employer_companies() TO app_api';
    EXECUTE 'GRANT EXECUTE ON FUNCTION core.employer_self_start_api(text,text,text) TO app_api';
    EXECUTE 'GRANT EXECUTE ON FUNCTION core.verify_employer_api(text,text,uuid,text) TO app_api';
  END IF;
END $$;
COMMIT;
