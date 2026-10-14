-- DRAFT (not applied anywhere). Rx schema for RDS PostgreSQL, Phase 2.
-- Health data under Egypt PDPL (Law 151/2020): private, encrypted (RDS storage KMS), least privilege.
-- Fixes vs out-dump/schema.sql: trailing "-- comment," swallowed column commas (file did not parse);
-- annotations had a duplicate created_at column (renamed client_created_at); orders/order_quotes only had owner policies.
BEGIN;
CREATE SCHEMA IF NOT EXISTS rx;
REVOKE ALL ON SCHEMA rx FROM PUBLIC;

-- Roles: owner of objects (migrations only) and the runtime role used by the Rx Lambda (IAM auth, no password).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='rx_owner') THEN CREATE ROLE rx_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='rx_app') THEN CREATE ROLE rx_app LOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA rx TO rx_app;

-- Teams (replace Appwrite Teams for pharmacy access).
CREATE TABLE rx.teams (id varchar(64) PRIMARY KEY, name text NOT NULL, kind varchar(32) NOT NULL);
CREATE TABLE rx.team_members (team_id varchar(64) REFERENCES rx.teams(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL, role varchar(32) NOT NULL DEFAULT 'member', PRIMARY KEY (team_id, user_id));
-- Pharmacy -> team that may act for it.
CREATE TABLE rx.pharmacy_teams (pharmacy_id varchar(64) PRIMARY KEY, team_id varchar(64) NOT NULL REFERENCES rx.teams(id));

-- Request context. Lambda runs per transaction: SET LOCAL app.user_id = '<verified JWT sub>'.
-- Team membership is looked up in the DB, never trusted from the client.
CREATE FUNCTION rx.uid() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;
CREATE FUNCTION rx.can_act_for_pharmacy(p varchar) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = rx, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM rx.pharmacy_teams pt JOIN rx.team_members m ON m.team_id = pt.team_id
                 WHERE pt.pharmacy_id = p AND m.user_id = rx.uid()) $$;

CREATE TABLE rx.prescriptions (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  owner_id varchar(64) NOT NULL, -- Appwrite user $id (legacy id kept through Cognito custom:legacy_id)
  image_key text,                -- S3 object key in the Rx bucket (opaque, no patient name)
  status varchar(32), pharmacy_id varchar(64),
  ai_parsed_json jsonb, confidence_score double precision, final_order_json jsonb, parse_source varchar(64));
CREATE INDEX ON rx.prescriptions (owner_id); CREATE INDEX ON rx.prescriptions (status); CREATE INDEX ON rx.prescriptions (pharmacy_id);

CREATE TABLE rx.prescription_items (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  owner_id varchar(64) NOT NULL,
  prescription_id varchar(36) NOT NULL REFERENCES rx.prescriptions(id) ON DELETE CASCADE,
  drug_name text NOT NULL, suggested_dose varchar(128), frequency varchar(128), duration varchar(128),
  confidence double precision, user_edited boolean, status varchar(32));
CREATE INDEX ON rx.prescription_items (prescription_id);

CREATE TABLE rx.annotations (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  owner_id varchar(64) NOT NULL,
  prescription_id varchar(36) REFERENCES rx.prescriptions(id) ON DELETE CASCADE,
  image_crop_id varchar(128), image_id varchar(128), label_json jsonb, votes text[], status varchar(32),
  client_created_at timestamptz, confidence double precision, drug_name text,
  ai_parsed_json jsonb, ground_truth_json jsonb, assigned_pharmacists jsonb);
CREATE INDEX ON rx.annotations (prescription_id);

CREATE TABLE rx.user_profiles (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  owner_id varchar(64) NOT NULL UNIQUE,
  role varchar(64), trust_score double precision, is_verified_pharmacist boolean, display_name text,
  annotation_points bigint, annotation_streak bigint);

CREATE TABLE rx.orders (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  owner_id varchar(64) NOT NULL,
  prescription_id varchar(36) NOT NULL REFERENCES rx.prescriptions(id),
  pharmacy_id varchar(64) NOT NULL,
  items_json jsonb, status varchar(32), current_quote_id varchar(36), quote_price double precision, currency varchar(8));
CREATE INDEX ON rx.orders (owner_id); CREATE INDEX ON rx.orders (pharmacy_id); CREATE INDEX ON rx.orders (status);

CREATE TABLE rx.order_quotes (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  order_id varchar(36) NOT NULL REFERENCES rx.orders(id) ON DELETE CASCADE,
  pharmacy_id varchar(64) NOT NULL,
  quoted_items_json jsonb NOT NULL, total_price double precision NOT NULL, notes text, status varchar(32),
  version bigint, currency varchar(8), UNIQUE (order_id, version));

CREATE TABLE rx.order_messages (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  order_id varchar(36) NOT NULL REFERENCES rx.orders(id) ON DELETE CASCADE,
  sender_id varchar(64) NOT NULL, sender_role varchar(32) NOT NULL CHECK (sender_role IN ('patient','pharmacy','system')),
  message text, attachments jsonb, "timestamp" timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON rx.order_messages (order_id, "timestamp");


-- Server-managed reference tables (Appwrite perms tightened 2026-10-05, PR #272: read("any") only, writes by API-key functions).
-- Clients must not change pharmacy owner/notify ids or self-flag is_pharmacist / trust.
CREATE TABLE rx.pharmacies (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  name varchar(256) NOT NULL, lat double precision, lng double precision, address varchar(512), is_active boolean,
  owner_user_id varchar(64), user_id varchar(64), notify_user_id varchar(64), phone varchar(64));
CREATE TABLE rx.user_trust (
  id varchar(36) PRIMARY KEY, appwrite_seq bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  user_id varchar(64) NOT NULL UNIQUE, approved_count bigint, rejected_count bigint, account_created_at timestamptz,
  is_verified_rep boolean, is_pharmacist boolean, trust_score double precision, client_updated_at timestamptz);

-- Order visibility helper: patient owner OR a member of the assigned pharmacy's team.
CREATE FUNCTION rx.can_see_order(o varchar) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = rx, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM rx.orders WHERE id = o AND (owner_id = rx.uid() OR rx.can_act_for_pharmacy(pharmacy_id))) $$;

-- RLS: on and forced everywhere.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['prescriptions','prescription_items','annotations','user_profiles','orders','order_quotes','order_messages','teams','team_members','pharmacy_teams','pharmacies','user_trust'] LOOP
    EXECUTE format('ALTER TABLE rx.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE rx.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP; END $$;

-- Owner-only (PR #266 model).
CREATE POLICY owner_only ON rx.prescriptions      USING (owner_id = rx.uid()) WITH CHECK (owner_id = rx.uid());
CREATE POLICY owner_only ON rx.prescription_items USING (owner_id = rx.uid()) WITH CHECK (owner_id = rx.uid());
CREATE POLICY owner_only ON rx.annotations        USING (owner_id = rx.uid()) WITH CHECK (owner_id = rx.uid());
CREATE POLICY owner_only ON rx.user_profiles      USING (owner_id = rx.uid()) WITH CHECK (owner_id = rx.uid());
-- Orders: patient creates/reads own; assigned pharmacy team reads and updates (status/quote).
CREATE POLICY order_read   ON rx.orders FOR SELECT USING (owner_id = rx.uid() OR rx.can_act_for_pharmacy(pharmacy_id));
CREATE POLICY order_create ON rx.orders FOR INSERT WITH CHECK (owner_id = rx.uid());
CREATE POLICY order_update ON rx.orders FOR UPDATE USING (owner_id = rx.uid() OR rx.can_act_for_pharmacy(pharmacy_id))
  WITH CHECK (owner_id = rx.uid() OR rx.can_act_for_pharmacy(pharmacy_id));
-- Quotes: written only by the assigned pharmacy team; readable by order participants.
CREATE POLICY quote_read  ON rx.order_quotes FOR SELECT USING (rx.can_see_order(order_id));
CREATE POLICY quote_write ON rx.order_quotes FOR INSERT WITH CHECK (rx.can_act_for_pharmacy(pharmacy_id) AND rx.can_see_order(order_id));
-- Messages: participants read; senders write as themselves.
CREATE POLICY msg_read  ON rx.order_messages FOR SELECT USING (rx.can_see_order(order_id));
CREATE POLICY msg_write ON rx.order_messages FOR INSERT WITH CHECK (sender_id = rx.uid() AND rx.can_see_order(order_id));
-- Team tables: members can see their own memberships; management is done by the migration/admin role only.
CREATE POLICY public_read ON rx.pharmacies FOR SELECT USING (true);
CREATE POLICY public_read ON rx.user_trust FOR SELECT USING (true);
CREATE POLICY own_membership ON rx.team_members FOR SELECT USING (user_id = rx.uid());

-- Least privilege: no DELETE for the app role except via delete-account flow (separate role, later); no TRUNCATE.
GRANT SELECT, INSERT, UPDATE ON rx.prescriptions, rx.prescription_items, rx.annotations, rx.user_profiles, rx.orders TO rx_app;
GRANT SELECT, INSERT ON rx.order_quotes, rx.order_messages TO rx_app;
GRANT SELECT ON rx.team_members TO rx_app;
GRANT SELECT ON rx.pharmacies, rx.user_trust TO rx_app; -- read-only, matches Appwrite read("any")
COMMIT;
