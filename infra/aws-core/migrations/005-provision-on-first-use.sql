-- A verified identity gets a core.users row on first use.
--
-- Modules identify rows by the IdP subject, but the shared core needs a core.users row to hang a
-- membership or a module role on. Without this, a brand-new account could not even read the employer desk:
-- every module call answered "Active shared user required" until an administrator had onboarded them.
--
-- One function, no authority of its own: it creates the identity row and nothing else. Membership, roles
-- and companies still come from their own rules (core.employer_self_start, core.admin_onboard_employer).
BEGIN;
-- The definer identity from 003. Guarded here too, so this migration also applies on a database that has
-- only the core schema, which is what the module tests do.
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
-- 003 grants these on a database that has the employer module; repeat them so this migration stands alone.
GRANT USAGE ON SCHEMA core TO core_employer_selfserve_owner;
GRANT SELECT ON core.users TO core_employer_selfserve_owner;
GRANT EXECUTE ON FUNCTION core.current_user_id(), core.resolve_user(text, text) TO core_employer_selfserve_owner;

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

-- The identity row may only be created through that function, and only for a verified provider/subject.
GRANT INSERT ON core.users TO core_employer_selfserve_owner;
-- The owner reads the row it just created, and PostgreSQL also checks SELECT policies against the new row
-- of an INSERT ... ON CONFLICT, so this read policy is required for the function to work at all.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'core' AND tablename = 'users' AND policyname = 'selfserve_read') THEN
    CREATE POLICY selfserve_read ON core.users FOR SELECT TO core_employer_selfserve_owner USING (true);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'core' AND tablename = 'users' AND policyname = 'selfserve_provision') THEN
    CREATE POLICY selfserve_provision ON core.users FOR INSERT TO core_employer_selfserve_owner
      WITH CHECK (auth_provider IN ('appwrite', 'cognito') AND length(auth_subject) BETWEEN 1 AND 256 AND is_active);
  END IF;
END $$;
RESET ROLE;

ALTER FUNCTION core.provision_user(text, text) OWNER TO core_employer_selfserve_owner;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['pharmalink_api','app_api','crm_api','core_employer_admin'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION core.provision_user(text,text) TO %I', r);
    END IF;
  END LOOP;
END $$;
COMMIT;
