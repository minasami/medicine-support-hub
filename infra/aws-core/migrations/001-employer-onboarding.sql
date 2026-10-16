-- P3: trusted administrator command only. NOT APPLIED.
-- Apply after 000-core.sql. No module runtime or payment worker receives these permissions.
BEGIN;
-- This is a new privileged service identity. Refuse to reuse an existing role whose
-- grants/ownership may be broader than this migration's execute-only contract.
CREATE ROLE core_employer_admin LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='rds_iam') THEN GRANT rds_iam TO core_employer_admin; END IF;
END $$;
GRANT USAGE ON SCHEMA core TO core_employer_admin;
GRANT EXECUTE ON FUNCTION core.resolve_user(text,text), core.current_user_id() TO core_employer_admin;
SET LOCAL ROLE core_owner;
-- The definer remains subject to FORCE RLS. Only this NOLOGIN owner may perform
-- the narrow inserts below; no UPDATE/DELETE policy or direct admin table grants.
CREATE POLICY employer_admin_insert ON core.companies FOR INSERT TO core_owner
  WITH CHECK(kind='employer' AND status='verified');
CREATE POLICY employer_admin_insert ON core.memberships FOR INSERT TO core_owner
  WITH CHECK(status='confirmed' AND revoked_at IS NULL AND confirmed_at IS NOT NULL);
CREATE POLICY employer_admin_insert ON core.module_roles FOR INSERT TO core_owner
  WITH CHECK(module='pharmalink' AND role='recruiter' AND revoked_at IS NULL AND granted_by=core.current_user_id());

CREATE FUNCTION core.admin_onboard_employer(company uuid, recruiter uuid, company_name text, approval_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := core.current_user_id(); employer core.companies%ROWTYPE;
  membership core.memberships%ROWTYPE; existing_role core.module_roles%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT FROM core.users WHERE id=actor AND is_active) THEN
    RAISE EXCEPTION 'Active administrator identity required' USING ERRCODE='42501';
  END IF;
  IF recruiter IS NULL OR recruiter=actor THEN
    RAISE EXCEPTION 'Self-enrolment is not allowed' USING ERRCODE='42501';
  END IF;
  IF company IS NULL OR approval_reference IS NULL OR approval_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{2,119}$' THEN
    RAISE EXCEPTION 'Company ID and approval reference required' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT FROM core.users WHERE id=recruiter AND is_active) THEN
    RAISE EXCEPTION 'Recruiter must be an existing active shared user' USING ERRCODE='22023';
  END IF;
  -- Serialize retries for a company without granting UPDATE access to shared tables.
  PERFORM pg_advisory_xact_lock(hashtextextended(company::text,0));
  SELECT * INTO employer FROM core.companies WHERE id=company;
  IF NOT FOUND THEN
    IF company_name IS NULL OR length(btrim(company_name)) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'New employer requires a company name' USING ERRCODE='22023';
    END IF;
    INSERT INTO core.companies(id,kind,name,status) VALUES(company,'employer',btrim(company_name),'verified')
      RETURNING * INTO employer;
  ELSE
    IF employer.status <> 'verified' THEN
      RAISE EXCEPTION 'Existing company must already be verified; cannot reactivate it here' USING ERRCODE='22023';
    END IF;
    IF company_name IS NOT NULL AND btrim(company_name) <> employer.name THEN
      RAISE EXCEPTION 'Existing company name mismatch' USING ERRCODE='22023';
    END IF;
  END IF;
  SELECT * INTO membership FROM core.memberships WHERE user_id=recruiter AND company_id=company;
  IF FOUND THEN
    IF membership.status <> 'confirmed' OR membership.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Revoked membership requires separate admin reauthorization' USING ERRCODE='42501';
    END IF;
  ELSE
    INSERT INTO core.memberships(user_id,company_id,status,confirmed_at)
      VALUES(recruiter,company,'confirmed',now()) RETURNING * INTO membership;
  END IF;
  SELECT * INTO existing_role FROM core.module_roles
    WHERE membership_id=membership.id AND module='pharmalink' AND role='recruiter';
  IF FOUND THEN
    IF existing_role.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Revoked role requires separate admin reauthorization' USING ERRCODE='42501';
    END IF;
  ELSE
    INSERT INTO core.module_roles(membership_id,module,role,granted_by)
      VALUES(membership.id,'pharmalink','recruiter',actor);
  END IF;
  -- Existing core triggers audit each mutation; this records the administrator's approval,
  -- including successful retries. Never put employer names, tokens or payment data here.
  INSERT INTO core.audit(actor_id,company_id,action,entity_id,details)
    VALUES(actor,company,'employer.onboard',membership.id,jsonb_build_object(
      'module','pharmalink','role','recruiter','approval_reference',approval_reference,'database_principal',session_user));
  RETURN jsonb_build_object('company_id',company,'membership_id',membership.id,'module','pharmalink','role','recruiter');
END $$;
REVOKE ALL ON FUNCTION core.admin_onboard_employer(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.admin_onboard_employer(uuid,uuid,text,text) TO core_employer_admin;
RESET ROLE;
COMMIT;
