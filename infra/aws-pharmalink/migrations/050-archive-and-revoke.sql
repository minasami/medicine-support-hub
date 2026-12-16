-- 050: retire an employer company, revoke a membership. Both admin-only, both audited, nothing deleted.
--
-- Before this migration the only UPDATE policy on core.companies allowed pending -> verified, and nothing anywhere
-- had UPDATE or DELETE on core.memberships or core.module_roles. So a company that had been verified could not be
-- archived by any role, and a membership could not be revoked after it was written: the rows were append-only with
-- no way to end them. This adds the ending, and keeps the append: revocation sets revoked_at, it never deletes.
--
-- Every employer surface already reads these columns (core.my_employer_companies, core.can_manage_employer, the
-- employer desk and the publish path all require c.status='verified' and m.status='confirmed'), so an archived
-- company with revoked memberships stops posting and stops reaching the desk with no application code change.
--
-- Replayable from zero: this migration was first applied to a database where 003-employer-selfserve had already
-- created policy verify_append on core.audit, so a bare CREATE POLICY failed on any fresh database - a replica
-- built from the chain stopped here. Every policy below is now dropped first if it exists, which is a no-op on an
-- empty database and the correct replacement on one that already carries the earlier version. Functions are
-- CREATE OR REPLACE, grants are idempotent, and no column is added, so the file applies the same way to both.
-- The one order dependency left is deliberate: GRANT EXECUTE ... TO app_api needs the app role, created by
-- infra/aws-phase2-api/migrations/001-app-schema.sql. It stays a hard failure rather than a silent skip.

BEGIN;

-- Archive: pending or verified -> archived. The administrator who verified a company can retire it.
SET LOCAL ROLE core_owner;
DROP POLICY IF EXISTS archive_update ON core.companies;
CREATE POLICY archive_update ON core.companies FOR UPDATE TO core_owner
  USING (kind = 'employer' AND status IN ('pending','verified'))
  WITH CHECK (kind = 'employer' AND status = 'archived');
DROP POLICY IF EXISTS revoke_update ON core.memberships;
CREATE POLICY revoke_update ON core.memberships FOR UPDATE TO core_owner
  USING (status = 'confirmed')
  WITH CHECK (status = 'revoked' AND revoked_at IS NOT NULL);
DROP POLICY IF EXISTS revoke_update ON core.module_roles;
CREATE POLICY revoke_update ON core.module_roles FOR UPDATE TO core_owner
  USING (revoked_at IS NULL)
  WITH CHECK (revoked_at IS NOT NULL);
-- The audit row for an archive is written by core_owner, so it needs its own insert policy. The verify path keeps
-- its own: core_onboarding_owner still writes 'employer.verify'. Dropping verify_append without recreating it
-- breaks verification - the admin screen answers "Active platform employer administrator required" on a valid
-- admin, because the audit insert is refused. Both policies exist here for that reason.
DROP POLICY IF EXISTS archive_append ON core.audit;
CREATE POLICY archive_append ON core.audit FOR INSERT TO core_owner
  WITH CHECK (action IN ('employer.verify','employer.archive'));
DROP POLICY IF EXISTS verify_append ON core.audit;
CREATE POLICY verify_append ON core.audit FOR INSERT TO core_onboarding_owner
  WITH CHECK (action IN ('employer.verify','employer.archive'));

-- Closing a company's postings belongs to the pharmalink schema, so it lives there and is called from here.
-- pharmalink_owner needs its own row policy on pharmalink.jobs as well as the function: without it the UPDATE
-- inside the function matches nothing and the posting stays published while the company is archived. That is a
-- silent zero, not an error, so the policy is part of the migration and not a separate follow-up.
SET LOCAL ROLE pharmalink_owner;
DROP POLICY IF EXISTS owner_close ON pharmalink.jobs;
CREATE POLICY owner_close ON pharmalink.jobs FOR UPDATE TO pharmalink_owner
  USING (status = 'published') WITH CHECK (status = 'closed');
CREATE OR REPLACE FUNCTION pharmalink.close_company_jobs(company uuid) RETURNS int
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE n int;
BEGIN
  UPDATE pharmalink.jobs SET status = 'closed' WHERE company_id = company AND status <> 'closed';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION pharmalink.close_company_jobs(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA pharmalink TO core_owner;
GRANT EXECUTE ON FUNCTION pharmalink.close_company_jobs(uuid) TO core_owner;

SET LOCAL ROLE core_owner;
CREATE OR REPLACE FUNCTION core.archive_employer_company(company uuid, reason text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE actor uuid := core.current_user_id(); c core.companies%ROWTYPE; jobs_closed int := 0; members_revoked int := 0; roles_revoked int := 0; was text;
BEGIN
  IF actor IS NULL OR NOT EXISTS (
      SELECT FROM core.users u JOIN core.platform_roles p ON p.user_id = u.id
      WHERE u.id = actor AND u.is_active AND p.module = 'platform' AND p.role = 'employer_admin' AND p.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'Active platform employer administrator required' USING ERRCODE = '42501';
  END IF;
  IF company IS NULL OR reason IS NULL OR length(btrim(reason)) < 3 THEN
    RAISE EXCEPTION 'Company and a reason of at least 3 characters are required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(company::text, 0));
  SELECT * INTO c FROM core.companies WHERE id = company;
  IF NOT FOUND OR c.kind <> 'employer' THEN
    RAISE EXCEPTION 'Employer company not found' USING ERRCODE = '22023';
  END IF;
  was := c.status;
  -- Complete on every call, including a repeat: an already-archived company still gets its open postings closed
  -- and its memberships revoked, because the earlier archive may have left live members behind.
  UPDATE core.companies SET status = 'archived', updated_at = now() WHERE id = company AND status <> 'archived';
  jobs_closed := pharmalink.close_company_jobs(company);
  UPDATE core.module_roles r SET revoked_at = now()
    FROM core.memberships m WHERE m.id = r.membership_id AND m.company_id = company AND r.revoked_at IS NULL;
  GET DIAGNOSTICS roles_revoked = ROW_COUNT;
  UPDATE core.memberships m SET status = 'revoked', revoked_at = now()
    WHERE m.company_id = company AND m.status = 'confirmed';
  GET DIAGNOSTICS members_revoked = ROW_COUNT;
  INSERT INTO core.audit(actor_id, company_id, action, entity_id, details)
    VALUES (actor, company, 'employer.archive', company,
      jsonb_build_object('reason', reason, 'previous_status', was, 'jobs_closed', jobs_closed,
                         'members_revoked', members_revoked, 'roles_revoked', roles_revoked,
                         'database_principal', session_user));
  RETURN jsonb_build_object('company_id', company, 'status', 'archived', 'already_archived', was = 'archived',
                            'jobs_closed', jobs_closed, 'members_revoked', members_revoked, 'roles_revoked', roles_revoked);
END $fn$;
REVOKE ALL ON FUNCTION core.archive_employer_company(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.archive_employer_company(uuid,text) TO app_api;
COMMIT;

-- A retired company must not count against the cap of three, so employer_self_start ignores archived companies.
-- It stays owned by core_employer_selfserve_owner: CREATE on the schema is granted for the replace and revoked after.
BEGIN;
SET LOCAL ROLE core_owner;
GRANT CREATE ON SCHEMA core TO core_employer_selfserve_owner;
RESET ROLE;
SET LOCAL ROLE core_employer_selfserve_owner;
CREATE OR REPLACE FUNCTION core.employer_self_start(company_name text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE actor uuid := core.current_user_id(); employer core.companies%ROWTYPE; membership core.memberships%ROWTYPE;
  pending_id uuid; total int;
BEGIN
  IF actor IS NULL OR NOT EXISTS (SELECT FROM core.users WHERE id = actor AND is_active) THEN
    RAISE EXCEPTION 'An active signed-in user is required' USING ERRCODE = '42501';
  END IF;
  IF company_name IS NULL OR length(btrim(company_name)) NOT BETWEEN 2 AND 200 THEN
    RAISE EXCEPTION 'Company name must be 2-200 characters' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text || ':employer-self-start', 0));
  SELECT c.id INTO pending_id FROM core.companies c
    JOIN core.memberships m ON m.company_id = c.id AND m.user_id = actor AND m.status = 'confirmed' AND m.revoked_at IS NULL
    JOIN core.module_roles r ON r.membership_id = m.id AND r.module = 'pharmalink' AND r.role = 'recruiter' AND r.revoked_at IS NULL
    WHERE c.kind = 'employer' AND c.status = 'pending'
    ORDER BY c.created_at LIMIT 1;
  IF pending_id IS NOT NULL THEN
    RETURN jsonb_build_object('company_id', pending_id, 'status', 'pending', 'created', false);
  END IF;
  -- Archived companies are retired: they do not hold a slot.
  SELECT count(*) INTO total FROM core.companies c
    JOIN core.memberships m ON m.company_id = c.id AND m.user_id = actor AND m.status = 'confirmed' AND m.revoked_at IS NULL
    WHERE c.kind = 'employer' AND c.status <> 'archived';
  IF total >= 3 THEN
    RAISE EXCEPTION 'This account already represents three employer companies' USING ERRCODE = '22023';
  END IF;
  INSERT INTO core.companies(kind, name, status) VALUES ('employer', btrim(company_name), 'pending') RETURNING * INTO employer;
  INSERT INTO core.memberships(user_id, company_id, status, confirmed_at) VALUES (actor, employer.id, 'confirmed', now())
    RETURNING * INTO membership;
  INSERT INTO core.module_roles(membership_id, module, role, granted_by) VALUES (membership.id, 'pharmalink', 'recruiter', actor);
  INSERT INTO core.audit(actor_id, company_id, action, entity_id, details)
    VALUES (actor, employer.id, 'employer.self_start', membership.id,
      jsonb_build_object('module', 'pharmalink', 'role', 'recruiter', 'status', 'pending', 'database_principal', session_user));
  RETURN jsonb_build_object('company_id', employer.id, 'membership_id', membership.id, 'status', 'pending', 'created', true);
END $fn$;
RESET ROLE;
SET LOCAL ROLE core_owner;
REVOKE CREATE ON SCHEMA core FROM core_employer_selfserve_owner;
COMMIT;
