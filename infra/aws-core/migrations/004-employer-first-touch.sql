-- First touch: a signed-in person who has never been seen before can still start a company.
--
-- The phase 2 API identifies app rows by the IdP subject directly, but the shared core (and so the
-- employer module) needs a core.users row to hang a membership and a recruiter role on. Until now those
-- rows only existed for people an administrator had onboarded, which made "start your own company"
-- impossible for a new account: core.resolve_user() answered NULL and the route refused.
--
-- This adds exactly one provisioning step, inside the employer start itself, from the identity the API
-- has already verified against the token. It creates no role, no company and no membership: those still
-- come from core.employer_self_start()'s own rules. An unknown provider or an empty subject is refused.
BEGIN;
-- The function from 003 is owned by the self-serve role; replace it as the migration administrator and
-- hand it back afterwards, the same way 001-003 move ownership.
DROP FUNCTION core.employer_self_start_api(text, text, text);

SET LOCAL ROLE core_owner;
GRANT INSERT ON core.users TO core_employer_selfserve_owner;
CREATE POLICY selfserve_provision ON core.users FOR INSERT TO core_employer_selfserve_owner
  WITH CHECK (auth_provider IN ('appwrite', 'cognito') AND length(auth_subject) BETWEEN 1 AND 256 AND is_active);

CREATE FUNCTION core.employer_self_start_api(provider text, subject text, company_name text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE uid uuid;
BEGIN
  uid := core.resolve_user(provider, subject);
  IF uid IS NULL THEN
    IF provider IS NULL OR provider NOT IN ('appwrite', 'cognito') OR subject IS NULL OR length(subject) NOT BETWEEN 1 AND 256 THEN
      RAISE EXCEPTION 'A verified identity is required' USING ERRCODE = '42501';
    END IF;
    INSERT INTO core.users(auth_provider, auth_subject) VALUES (provider, subject)
      ON CONFLICT (auth_provider, auth_subject) DO NOTHING;
    uid := core.resolve_user(provider, subject);
  END IF;
  IF uid IS NULL THEN
    RAISE EXCEPTION 'An active signed-in user is required' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('msh.user_id', uid::text, true);
  RETURN core.employer_self_start(company_name);
END $$;

REVOKE ALL ON FUNCTION core.employer_self_start_api(text, text, text) FROM PUBLIC;
RESET ROLE;

ALTER FUNCTION core.employer_self_start_api(text, text, text) OWNER TO core_employer_selfserve_owner;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_api') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION core.employer_self_start_api(text,text,text) TO app_api';
  END IF;
END $$;
COMMIT;
