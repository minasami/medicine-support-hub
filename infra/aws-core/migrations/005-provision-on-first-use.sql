-- A verified identity gets a core.users row on first use.
--
-- Modules identify rows by the IdP subject, but the shared core needs a core.users row to hang a
-- membership or a module role on. Without this, a brand-new account could not even read the employer desk:
-- every module call answered "Active shared user required" until an administrator had onboarded them.
--
-- One function, no authority of its own: it creates the identity row and nothing else. Membership, roles
-- and companies still come from their own rules (core.employer_self_start, core.admin_onboard_employer).
BEGIN;
SET LOCAL ROLE core_owner;

CREATE FUNCTION core.provision_user(provider text, subject text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE uid uuid;
BEGIN
  IF provider IS NULL OR provider NOT IN ('appwrite', 'cognito') OR subject IS NULL OR length(subject) NOT BETWEEN 1 AND 256 THEN
    RETURN NULL;
  END IF;
  uid := core.resolve_user(provider, subject);
  IF uid IS NOT NULL THEN RETURN uid; END IF;
  INSERT INTO core.users(auth_provider, auth_subject) VALUES (provider, subject)
    ON CONFLICT (auth_provider, auth_subject) DO NOTHING;
  RETURN core.resolve_user(provider, subject);
END $$;

REVOKE ALL ON FUNCTION core.provision_user(text, text) FROM PUBLIC;
RESET ROLE;

ALTER FUNCTION core.provision_user(text, text) OWNER TO core_employer_selfserve_owner;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['pharmalink_api','app_api'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION core.provision_user(text,text) TO %I', r);
    END IF;
  END LOOP;
END $$;
COMMIT;
