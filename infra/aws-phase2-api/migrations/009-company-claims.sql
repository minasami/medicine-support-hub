-- Company representative claims: the AWS home for what the web app writes to the Appwrite
-- company_profile_claims collection today. One row per claim a signed-in person submits about a company
-- they say they represent. Reading your own claim and submitting one are the only things a normal account
-- can do; listing and deciding claims is limited to accounts whose user_access labels carry platform_admin.
--
-- The claim is a request, never an authority: nothing here grants company access. Approval is recorded on the
-- row and the company workspace is provisioned separately, exactly as the Appwrite function did.
BEGIN;
SET LOCAL ROLE app_owner;

-- Same predicate the app uses for staff tools. SECURITY DEFINER so it can read user_access, which the API role
-- may only read for itself.
CREATE FUNCTION app.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.actor() IS NOT NULL
     AND EXISTS (SELECT FROM app.user_access a
                  WHERE a.user_id = app.actor() AND 'platform_admin' = ANY(a.labels))
$$;

CREATE TABLE app.company_claims (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  user_id app.doc_id NOT NULL,
  company_slug text NOT NULL DEFAULT '' CHECK (length(company_slug) <= 120),
  company_name text NOT NULL DEFAULT '' CHECK (length(company_name) <= 200),
  proposed_company_name text NOT NULL DEFAULT '' CHECK (length(proposed_company_name) <= 200),
  company_type text NOT NULL DEFAULT '' CHECK (length(company_type) <= 60),
  work_email text NOT NULL DEFAULT '' CHECK (length(work_email) <= 320),
  user_email text NOT NULL DEFAULT '' CHECK (length(user_email) <= 320),
  mobile_phone text NOT NULL DEFAULT '' CHECK (length(mobile_phone) <= 40),
  role_title text NOT NULL DEFAULT '' CHECK (length(role_title) <= 120),
  website text NOT NULL DEFAULT '' CHECK (length(website) <= 300),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  is_approved boolean NOT NULL DEFAULT false,
  verification_score integer NOT NULL DEFAULT 50 CHECK (verification_score BETWEEN 0 AND 100),
  requested_by text NOT NULL DEFAULT '' CHECK (length(requested_by) <= 320),
  reviewer_notes text CHECK (reviewer_notes IS NULL OR length(reviewer_notes) <= 4000),
  reviewed_at timestamptz,
  automated_recommendation text NOT NULL DEFAULT '' CHECK (length(automated_recommendation) <= 2000),
  proof_file_key text NOT NULL DEFAULT '' CHECK (length(proof_file_key) <= 400),
  proof_file_name text NOT NULL DEFAULT '' CHECK (length(proof_file_name) <= 300),
  extra jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(extra) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_claims_user ON app.company_claims (user_id);
CREATE INDEX company_claims_pending ON app.company_claims (created_at DESC) WHERE status = 'pending';
CREATE TRIGGER company_claims_touch BEFORE UPDATE ON app.company_claims FOR EACH ROW EXECUTE FUNCTION app.touch();

ALTER TABLE app.company_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.company_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY loader_rw ON app.company_claims FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY self_insert ON app.company_claims FOR INSERT TO app_api WITH CHECK (user_id = app.actor());
CREATE POLICY self_read ON app.company_claims FOR SELECT TO app_api
  USING (user_id = app.actor() OR app.is_admin());
CREATE POLICY admin_update ON app.company_claims FOR UPDATE TO app_api
  USING (app.is_admin()) WITH CHECK (app.is_admin());
REVOKE ALL ON app.company_claims FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON app.company_claims TO app_api;
GRANT EXECUTE ON FUNCTION app.is_admin() TO app_api;
COMMIT;
