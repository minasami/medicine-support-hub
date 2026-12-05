-- Prescription consent records on AWS (PDPL 151/2020). One row per user, written only by that user through
-- PUT/DELETE /v2/rx/consents; POST /v2/rx/prescriptions and POST /v2/rx/orders refuse without a row. Replaces the Appwrite account prefs.
BEGIN;
SET LOCAL ROLE app_owner;
CREATE TABLE app.rx_consents (
  user_id app.doc_id PRIMARY KEY,
  records jsonb NOT NULL DEFAULT '[]' CHECK (pg_column_size(records) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER rx_consents_touch BEFORE UPDATE ON app.rx_consents FOR EACH ROW EXECUTE FUNCTION app.touch();
ALTER TABLE app.rx_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.rx_consents FORCE ROW LEVEL SECURITY;
CREATE POLICY loader_rw ON app.rx_consents FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY self_rw ON app.rx_consents FOR ALL TO app_api USING (user_id = app.actor()) WITH CHECK (user_id = app.actor());
REVOKE ALL ON app.rx_consents FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.rx_consents TO app_api;
COMMIT;
