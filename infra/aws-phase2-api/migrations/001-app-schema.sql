-- MedS Hub Phase 2 API schema `app` (Rx, profiles, contributions). NOT APPLIED. Run once as the migration administrator
-- on the phase 1 RDS instance (meds-hub-catalog-pg, database medshub), after the phase 1 catalog schema exists.
--
-- Shapes are derived from repo code only (Appwrite reads are exhausted until 2026-12-27):
--   functions/ocr-prescription-parser/src/main.js   prescriptions, prescription_items (createDocument payloads)
--   functions/rx-order-service/src/main.js           orders, order_messages
--   functions/pharmacy-update-quote/src/main.js      order_quotes, orders quote fields
--   functions/rx-order-service/src/rx-access.js      ownership model (owner = user_id; pharmacy = team pharmacy_<id>)
--   apps/web/src/components/rx/rx-types.ts           PrescriptionDoc, OrderDoc, QuoteDoc, OrderMessageDoc, PharmacyDoc
--   apps/web/src/lib/appwrite-members-profiles.ts, patient-auth.tsx, functions/submit-annotation/src/main.js   user_profiles
--   apps/web/src/lib/drug-contributions.ts, functions/processContribution/src/main.js                       drug_contributions, user_trust
-- Attributes that exist in Appwrite but are not referenced in code are kept by the loader in `extra` (jsonb), so nothing
-- is lost when the real collection list becomes readable. Re-check against the schema extractor output (item 2) before applying.
--
-- Ownership: rows are owned by the Appwrite user $id (text). That is the id every existing document already stores
-- (user_id / contributor_id / sender_id), so the Dec 27 copy needs no id rewrite. A future Cognito login maps to the same id
-- through the `custom:appwrite_id` claim (see README "Auth plan").
-- The request subject is set per transaction by the API Lambda ONLY after the authorizer validated the token:
--   SELECT set_config('msh.subject', <subject>, true)
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='app_owner') THEN
    CREATE ROLE app_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='app_api') THEN
    CREATE ROLE app_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('app_owner','app_api') AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole))
     OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname IN ('app_api','app_owner')
       AND m.roleid <> COALESCE((SELECT oid FROM pg_roles WHERE rolname='rds_iam'),0)) THEN
    RAISE EXCEPTION 'Unsafe existing app roles';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_owner' AND rolcanlogin) THEN
    RAISE EXCEPTION 'app_owner must be NOLOGIN';
  END IF;
  -- RDS IAM database authentication (phase 1 enables it on the instance). Absent in local test databases.
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='rds_iam') THEN GRANT rds_iam TO app_api; END IF;
END $$;
CREATE SCHEMA app AUTHORIZATION app_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO app_api;
SET LOCAL ROLE app_owner;

CREATE FUNCTION app.actor() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NULLIF(current_setting('msh.subject', true), '')
$$;
-- 20 hex chars, same alphabet and length as Appwrite ID.unique(); migrated rows keep their Appwrite $id.
CREATE FUNCTION app.new_id() RETURNS text LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)
$$;
CREATE FUNCTION app.touch() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- Appwrite document id rule (apps/web/src/lib/appwrite-members-profiles.ts APPWRITE_DOCUMENT_ID_RE).
CREATE DOMAIN app.doc_id AS text CHECK (VALUE ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$');

-- ---------------------------------------------------------------- profiles
CREATE TABLE app.user_profiles (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  user_id app.doc_id NOT NULL UNIQUE,
  display_name text CHECK (display_name IS NULL OR length(display_name) <= 200),
  role text,               -- self-asserted in Appwrite; never used for authorization (rx-access.js)
  trust_score double precision,  -- mirror written by reviewer flows (submit-annotation); read-only here
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.user_trust (
  user_id app.doc_id PRIMARY KEY,
  trust_score double precision,
  approved_count integer NOT NULL DEFAULT 0,
  rejected_count integer NOT NULL DEFAULT 0,
  is_pharmacist boolean NOT NULL DEFAULT false,
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- contributions
CREATE TABLE app.drug_contributions (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  contributor_id app.doc_id NOT NULL,
  barcode text NOT NULL CHECK (barcode ~ '^[0-9]{8,32}$'),
  kind text NOT NULL CHECK (kind IN ('link_barcode','create_product')),
  medicine_id text CHECK (medicine_id IS NULL OR length(medicine_id) <= 64),
  canonical_id bigint,
  payload text NOT NULL DEFAULT '{}' CHECK (length(payload) <= 20000),  -- JSON string, as in Appwrite
  name_en text CHECK (name_en IS NULL OR length(name_en) <= 256),
  name_ar text CHECK (name_ar IS NULL OR length(name_ar) <= 256),
  status text NOT NULL DEFAULT 'pending',
  trust_score_at_submit double precision,
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX drug_contributions_contributor ON app.drug_contributions (contributor_id, created_at DESC);

-- ---------------------------------------------------------------- Rx
CREATE TABLE app.pharmacies (
  id app.doc_id PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  lat double precision,
  lng double precision,
  address text,
  is_active boolean NOT NULL DEFAULT true,
  owner_user_id text,     -- user-writable in Appwrite; never used for access (rx-access.js)
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Replaces Appwrite team pharmacy_<pharmacy_id>. Filled by the Dec 27 export from confirmed team memberships; no API writes.
CREATE TABLE app.pharmacy_members (
  pharmacy_id app.doc_id NOT NULL REFERENCES app.pharmacies(id),
  user_id app.doc_id NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pharmacy_id, user_id)
);
CREATE INDEX pharmacy_members_user ON app.pharmacy_members (user_id) WHERE status = 'confirmed';
CREATE TABLE app.prescriptions (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  user_id app.doc_id NOT NULL,
  image_id text NOT NULL DEFAULT '',     -- storage object id; image_url is deliberately not carried over (data minimisation)
  status text NOT NULL DEFAULT 'parsed',
  pharmacy_id text NOT NULL DEFAULT '',
  ai_parsed_json text NOT NULL DEFAULT '',
  confidence_score double precision,
  final_order_json text NOT NULL DEFAULT '',
  parse_source text,
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX prescriptions_user ON app.prescriptions (user_id, created_at DESC);
CREATE TABLE app.prescription_items (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  prescription_id app.doc_id NOT NULL REFERENCES app.prescriptions(id) ON DELETE CASCADE,
  drug_name text NOT NULL CHECK (length(drug_name) BETWEEN 1 AND 256),
  suggested_dose text NOT NULL DEFAULT '' CHECK (length(suggested_dose) <= 128),
  frequency text NOT NULL DEFAULT '' CHECK (length(frequency) <= 128),
  duration text NOT NULL DEFAULT '' CHECK (length(duration) <= 128),
  confidence double precision NOT NULL DEFAULT 0,
  user_edited boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ai',
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX prescription_items_rx ON app.prescription_items (prescription_id);
CREATE TABLE app.orders (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  prescription_id app.doc_id NOT NULL REFERENCES app.prescriptions(id),
  user_id app.doc_id NOT NULL,
  pharmacy_id app.doc_id NOT NULL REFERENCES app.pharmacies(id),
  items_json text NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','pharmacy_reviewing','quoted','confirmed','preparing','ready','delivered','cancelled')),
  current_quote_id text NOT NULL DEFAULT '',
  quote_price double precision NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'EGP' CHECK (length(currency) <= 8),
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_user ON app.orders (user_id, created_at DESC);
CREATE INDEX orders_pharmacy ON app.orders (pharmacy_id, created_at DESC);
CREATE TABLE app.order_quotes (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  order_id app.doc_id NOT NULL REFERENCES app.orders(id),
  pharmacy_id app.doc_id NOT NULL,
  quoted_items_json text NOT NULL CHECK (length(quoted_items_json) <= 100000),
  total_price double precision NOT NULL CHECK (total_price >= 0),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','active','superseded','accepted','rejected')),
  version integer NOT NULL CHECK (version >= 1),
  currency text NOT NULL DEFAULT 'EGP' CHECK (length(currency) <= 8),
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, version)
);
CREATE TABLE app.order_messages (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  order_id app.doc_id NOT NULL REFERENCES app.orders(id),
  sender_id app.doc_id NOT NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('user','pharmacy','system')),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 4000),
  attachments text NOT NULL DEFAULT '[]',
  "timestamp" timestamptz NOT NULL DEFAULT now(),
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_messages_order ON app.order_messages (order_id, "timestamp");

CREATE TRIGGER touch BEFORE UPDATE ON app.user_profiles FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.drug_contributions FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.prescriptions FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.prescription_items FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.orders FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.order_quotes FOR EACH ROW EXECUTE FUNCTION app.touch();

-- ---------------------------------------------------------------- access helpers (definer = app_owner, read-only)
CREATE FUNCTION app.is_pharmacy_member(pharmacy text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.actor() IS NOT NULL AND EXISTS (SELECT FROM app.pharmacy_members m
    WHERE m.pharmacy_id = pharmacy AND m.user_id = app.actor() AND m.status = 'confirmed')
$$;
CREATE FUNCTION app.owns_prescription(rx text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.actor() IS NOT NULL AND EXISTS (SELECT FROM app.prescriptions p WHERE p.id = rx AND p.user_id = app.actor())
$$;
-- 'user' when the actor owns the order, 'pharmacy' when the actor is a confirmed member of the order's pharmacy, else NULL.
CREATE FUNCTION app.order_role(ord text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN o.user_id = app.actor() THEN 'user' WHEN app.is_pharmacy_member(o.pharmacy_id) THEN 'pharmacy' END
  FROM app.orders o WHERE o.id = ord AND app.actor() IS NOT NULL
$$;
CREATE FUNCTION app.order_pharmacy(ord text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.pharmacy_id FROM app.orders o WHERE o.id = ord
$$;

-- ---------------------------------------------------------------- RLS (forced; app_owner only reads inside the helpers)
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['user_profiles','user_trust','drug_contributions','pharmacies','pharmacy_members','prescriptions',
                           'prescription_items','orders','order_quotes','order_messages'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
CREATE POLICY owner_read ON app.pharmacy_members FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_read ON app.prescriptions FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_read ON app.orders FOR SELECT TO app_owner USING (true);

CREATE POLICY self_all ON app.user_profiles FOR ALL TO app_api USING (user_id = app.actor()) WITH CHECK (user_id = app.actor());
CREATE POLICY self_read ON app.user_trust FOR SELECT TO app_api USING (user_id = app.actor());
CREATE POLICY self_read ON app.drug_contributions FOR SELECT TO app_api USING (contributor_id = app.actor());
CREATE POLICY self_insert ON app.drug_contributions FOR INSERT TO app_api WITH CHECK (contributor_id = app.actor() AND status = 'pending');
CREATE POLICY active_read ON app.pharmacies FOR SELECT TO app_api USING (is_active AND app.actor() IS NOT NULL);
CREATE POLICY self_read ON app.pharmacy_members FOR SELECT TO app_api USING (user_id = app.actor());
CREATE POLICY owner_rw ON app.prescriptions FOR SELECT TO app_api USING (user_id = app.actor());
CREATE POLICY owner_update ON app.prescriptions FOR UPDATE TO app_api USING (user_id = app.actor()) WITH CHECK (user_id = app.actor());
CREATE POLICY owner_all ON app.prescription_items FOR ALL TO app_api
  USING (app.owns_prescription(prescription_id)) WITH CHECK (app.owns_prescription(prescription_id));
CREATE POLICY party_read ON app.orders FOR SELECT TO app_api USING (user_id = app.actor() OR app.is_pharmacy_member(pharmacy_id));
CREATE POLICY owner_insert ON app.orders FOR INSERT TO app_api
  WITH CHECK (user_id = app.actor() AND app.owns_prescription(prescription_id) AND status = 'sent');
CREATE POLICY party_update ON app.orders FOR UPDATE TO app_api
  USING (user_id = app.actor() OR app.is_pharmacy_member(pharmacy_id))
  WITH CHECK (user_id = app.actor() OR app.is_pharmacy_member(pharmacy_id));
CREATE POLICY party_read ON app.order_quotes FOR SELECT TO app_api USING (app.order_role(order_id) IS NOT NULL);
CREATE POLICY pharmacy_insert ON app.order_quotes FOR INSERT TO app_api
  WITH CHECK (pharmacy_id = app.order_pharmacy(order_id) AND app.is_pharmacy_member(pharmacy_id));
CREATE POLICY pharmacy_update ON app.order_quotes FOR UPDATE TO app_api
  USING (app.is_pharmacy_member(pharmacy_id)) WITH CHECK (app.is_pharmacy_member(pharmacy_id));
CREATE POLICY party_read ON app.order_messages FOR SELECT TO app_api USING (app.order_role(order_id) IS NOT NULL);
CREATE POLICY party_insert ON app.order_messages FOR INSERT TO app_api
  WITH CHECK (sender_id = app.actor() AND app.order_role(order_id) IS NOT NULL);

-- ---------------------------------------------------------------- privileges (column-level; no DELETE except own Rx items)
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor(), app.new_id(), app.is_pharmacy_member(text), app.owns_prescription(text),
  app.order_role(text), app.order_pharmacy(text) TO app_api;
GRANT SELECT ON app.user_profiles, app.user_trust, app.drug_contributions, app.pharmacies, app.pharmacy_members,
  app.prescriptions, app.prescription_items, app.orders, app.order_quotes, app.order_messages TO app_api;
GRANT INSERT (id, user_id, display_name) ON app.user_profiles TO app_api;
GRANT UPDATE (display_name) ON app.user_profiles TO app_api;
GRANT INSERT (contributor_id, barcode, kind, medicine_id, canonical_id, payload, name_en, name_ar, trust_score_at_submit)
  ON app.drug_contributions TO app_api;
GRANT UPDATE (pharmacy_id, status) ON app.prescriptions TO app_api;
GRANT INSERT (prescription_id, drug_name, suggested_dose, frequency, duration, confidence, user_edited, status)
  ON app.prescription_items TO app_api;
GRANT UPDATE (drug_name, suggested_dose, user_edited, status) ON app.prescription_items TO app_api;
GRANT DELETE ON app.prescription_items TO app_api;
GRANT INSERT (prescription_id, user_id, pharmacy_id, items_json, status, currency) ON app.orders TO app_api;
GRANT UPDATE (status, current_quote_id, quote_price, currency) ON app.orders TO app_api;
GRANT INSERT (order_id, pharmacy_id, quoted_items_json, total_price, notes, status, version, currency) ON app.order_quotes TO app_api;
GRANT UPDATE (status) ON app.order_quotes TO app_api;
GRANT INSERT (order_id, sender_id, sender_role, message, attachments) ON app.order_messages TO app_api;
RESET ROLE;
COMMIT;
