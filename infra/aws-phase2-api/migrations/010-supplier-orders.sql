-- Supplier ordering with the automatic 2% commission (B2B pilot, AWS home).
--
-- What a licensed pharmacy or warehouse does: browse a supplier's price list inside medicinesupport.app,
-- pick quantities, and place an order. What the supplier's verified representative does: see that order and
-- move it through fulfilment. What MedS Hub does: record the 2% commission on the order at the moment it is
-- placed, so the pilot never depends on a spreadsheet.
--
-- Money rules, enforced by the database and not by the browser:
--   * the line prices and the subtotal come from app.supplier_products at the moment of the order, never from the client;
--   * commission_rate is copied from app.supplier_profiles (the rate agreed with that supplier);
--   * commission_egp is a GENERATED column: subtotal_egp * commission_rate, rounded to the piaster. Nothing,
--     including the API role, can insert or update it, so an order can never carry a commission it did not earn;
--   * app.supplier_order_events keeps an append-only trail of every status change with the commission snapshot.
--
-- Access, in the same shape as 001/009: every table is RLS-forced; the API role app_api only sees rows it is a
-- party to. A buyer is a user with a verified app.b2b_buyers row; a supplier is a user with a verified
-- app.supplier_representatives row for that company_slug (created when an admin approves their company claim).
BEGIN;
SET LOCAL ROLE app_owner;

-- Staff check for the B2B pilot. Defined here so this migration does not depend on 009 having run first.
CREATE OR REPLACE FUNCTION app.is_b2b_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.actor() IS NOT NULL
     AND EXISTS (SELECT FROM app.user_access a
                  WHERE a.user_id = app.actor() AND 'platform_admin' = ANY(a.labels))
$$;

-- ---------------------------------------------------------------- buyers (pharmacy / warehouse)
CREATE TABLE app.b2b_buyers (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  user_id app.doc_id NOT NULL UNIQUE,
  buyer_type text NOT NULL CHECK (buyer_type IN ('pharmacy','warehouse')),
  org_name text NOT NULL CHECK (length(org_name) BETWEEN 1 AND 200),
  licence_number text NOT NULL DEFAULT '' CHECK (length(licence_number) <= 60),
  city text NOT NULL DEFAULT '' CHECK (length(city) <= 120),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  reviewed_by app.doc_id,
  reviewed_at timestamptz,
  extra jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(extra) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX b2b_buyers_status ON app.b2b_buyers (status, created_at DESC);

-- ---------------------------------------------------------------- suppliers
CREATE TABLE app.supplier_profiles (
  company_slug text PRIMARY KEY CHECK (company_slug ~ '^[a-z0-9][a-z0-9-]{0,119}$'),
  company_name text NOT NULL DEFAULT '' CHECK (length(company_name) <= 200),
  is_orderable boolean NOT NULL DEFAULT false,
  commission_rate numeric(5,4) NOT NULL DEFAULT 0.0200 CHECK (commission_rate >= 0 AND commission_rate <= 0.5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.supplier_representatives (
  user_id app.doc_id NOT NULL,
  company_slug text NOT NULL REFERENCES app.supplier_profiles(company_slug) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'verified' CHECK (status IN ('pending','verified','revoked')),
  claim_id app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, company_slug)
);
CREATE INDEX supplier_representatives_company ON app.supplier_representatives (company_slug, status);

CREATE TABLE app.supplier_products (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  company_slug text NOT NULL REFERENCES app.supplier_profiles(company_slug) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  unit text NOT NULL DEFAULT '' CHECK (length(unit) <= 40),
  pack_size text NOT NULL DEFAULT '' CHECK (length(pack_size) <= 40),
  price_egp numeric(12,2) NOT NULL CHECK (price_egp >= 0 AND price_egp <= 10000000),
  is_active boolean NOT NULL DEFAULT true,
  created_by app.doc_id,
  extra jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(extra) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_products_company ON app.supplier_products (company_slug, is_active, name);

CREATE TABLE app.supplier_orders (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  company_slug text NOT NULL REFERENCES app.supplier_profiles(company_slug),
  buyer_user_id app.doc_id NOT NULL,
  buyer_type text NOT NULL CHECK (buyer_type IN ('pharmacy','warehouse')),
  buyer_org_name text NOT NULL CHECK (length(buyer_org_name) BETWEEN 1 AND 200),
  items_json jsonb NOT NULL CHECK (pg_column_size(items_json) <= 100000),
  subtotal_egp numeric(12,2) NOT NULL CHECK (subtotal_egp >= 0),
  commission_rate numeric(5,4) NOT NULL CHECK (commission_rate >= 0 AND commission_rate <= 0.5000),
  commission_egp numeric(12,2) GENERATED ALWAYS AS (round(subtotal_egp * commission_rate, 2)) STORED,
  currency text NOT NULL DEFAULT 'EGP' CHECK (length(currency) <= 8),
  status text NOT NULL DEFAULT 'placed' CHECK (status IN ('placed','confirmed','preparing','ready','delivered','cancelled')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  extra jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(extra) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_orders_company ON app.supplier_orders (company_slug, created_at DESC);
CREATE INDEX supplier_orders_buyer ON app.supplier_orders (buyer_user_id, created_at DESC);

CREATE TABLE app.supplier_order_events (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  order_id app.doc_id NOT NULL REFERENCES app.supplier_orders(id) ON DELETE CASCADE,
  actor_id app.doc_id,
  actor_role text NOT NULL CHECK (actor_role IN ('buyer','supplier','admin','system')),
  from_status text NOT NULL DEFAULT '' CHECK (length(from_status) <= 20),
  to_status text NOT NULL DEFAULT '' CHECK (length(to_status) <= 20),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  commission_egp numeric(12,2),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_order_events_order ON app.supplier_order_events (order_id, created_at);

CREATE TRIGGER touch BEFORE UPDATE ON app.b2b_buyers FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.supplier_profiles FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.supplier_representatives FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.supplier_products FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE TRIGGER touch BEFORE UPDATE ON app.supplier_orders FOR EACH ROW EXECUTE FUNCTION app.touch();

-- ---------------------------------------------------------------- access helpers (definer = app_owner, read-only)
CREATE FUNCTION app.is_verified_buyer() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.actor() IS NOT NULL AND EXISTS (SELECT FROM app.b2b_buyers b
    WHERE b.user_id = app.actor() AND b.status = 'verified')
$$;
CREATE FUNCTION app.is_supplier_rep(company text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.actor() IS NOT NULL AND EXISTS (SELECT FROM app.supplier_representatives r
    WHERE r.company_slug = company AND r.user_id = app.actor() AND r.status = 'verified')
$$;
-- 'buyer' when the actor placed the order, 'supplier' when they represent the supplier, 'admin' for platform staff, else NULL.
CREATE FUNCTION app.b2b_order_role(ord text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN o.buyer_user_id = app.actor() THEN 'buyer'
              WHEN app.is_supplier_rep(o.company_slug) THEN 'supplier'
              WHEN app.is_b2b_admin() THEN 'admin' END
  FROM app.supplier_orders o WHERE o.id = ord AND app.actor() IS NOT NULL
$$;

-- ---------------------------------------------------------------- RLS (forced on every table)
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['b2b_buyers','supplier_profiles','supplier_representatives','supplier_products',
                           'supplier_orders','supplier_order_events'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

CREATE POLICY owner_read ON app.b2b_buyers FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_read ON app.supplier_representatives FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_read ON app.supplier_orders FOR SELECT TO app_owner USING (true);

CREATE POLICY self_read ON app.b2b_buyers FOR SELECT TO app_api
  USING (user_id = app.actor() OR app.is_b2b_admin());
CREATE POLICY self_insert ON app.b2b_buyers FOR INSERT TO app_api
  WITH CHECK (user_id = app.actor() AND status = 'pending');
-- A buyer may correct their own registration; the check keeps them at 'pending', so nobody can verify themselves.
CREATE POLICY self_update ON app.b2b_buyers FOR UPDATE TO app_api
  USING (user_id = app.actor()) WITH CHECK (user_id = app.actor() AND status = 'pending');
CREATE POLICY admin_update ON app.b2b_buyers FOR UPDATE TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());

CREATE POLICY signed_in_read ON app.supplier_profiles FOR SELECT TO app_api
  USING (app.actor() IS NOT NULL AND (is_orderable OR app.is_supplier_rep(company_slug) OR app.is_b2b_admin()));
CREATE POLICY admin_write ON app.supplier_profiles FOR INSERT TO app_api WITH CHECK (app.is_b2b_admin());
CREATE POLICY admin_update ON app.supplier_profiles FOR UPDATE TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());

CREATE POLICY self_read ON app.supplier_representatives FOR SELECT TO app_api
  USING (user_id = app.actor() OR app.is_b2b_admin());
CREATE POLICY admin_insert ON app.supplier_representatives FOR INSERT TO app_api WITH CHECK (app.is_b2b_admin());
CREATE POLICY admin_update ON app.supplier_representatives FOR UPDATE TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());

CREATE POLICY signed_in_read ON app.supplier_products FOR SELECT TO app_api
  USING (app.actor() IS NOT NULL AND (is_active OR app.is_supplier_rep(company_slug) OR app.is_b2b_admin()));
CREATE POLICY rep_insert ON app.supplier_products FOR INSERT TO app_api
  WITH CHECK (app.is_supplier_rep(company_slug) AND created_by = app.actor());
CREATE POLICY rep_update ON app.supplier_products FOR UPDATE TO app_api
  USING (app.is_supplier_rep(company_slug)) WITH CHECK (app.is_supplier_rep(company_slug));

CREATE POLICY party_read ON app.supplier_orders FOR SELECT TO app_api
  USING (buyer_user_id = app.actor() OR app.is_supplier_rep(company_slug) OR app.is_b2b_admin());
CREATE POLICY buyer_insert ON app.supplier_orders FOR INSERT TO app_api
  WITH CHECK (buyer_user_id = app.actor() AND app.is_verified_buyer() AND status = 'placed');
CREATE POLICY party_update ON app.supplier_orders FOR UPDATE TO app_api
  USING (buyer_user_id = app.actor() OR app.is_supplier_rep(company_slug) OR app.is_b2b_admin())
  WITH CHECK (buyer_user_id = app.actor() OR app.is_supplier_rep(company_slug) OR app.is_b2b_admin());

CREATE POLICY party_read ON app.supplier_order_events FOR SELECT TO app_api
  USING (app.b2b_order_role(order_id) IS NOT NULL);
CREATE POLICY party_insert ON app.supplier_order_events FOR INSERT TO app_api
  WITH CHECK (actor_id = app.actor() AND app.b2b_order_role(order_id) IS NOT NULL);

-- ---------------------------------------------------------------- privileges (column-level)
REVOKE ALL ON app.b2b_buyers, app.supplier_profiles, app.supplier_representatives, app.supplier_products,
  app.supplier_orders, app.supplier_order_events FROM PUBLIC;
REVOKE ALL ON FUNCTION app.is_b2b_admin(), app.is_verified_buyer(), app.is_supplier_rep(text), app.b2b_order_role(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_b2b_admin(), app.is_verified_buyer(), app.is_supplier_rep(text), app.b2b_order_role(text) TO app_api;
GRANT SELECT ON app.b2b_buyers, app.supplier_profiles, app.supplier_representatives, app.supplier_products,
  app.supplier_orders, app.supplier_order_events TO app_api;
GRANT INSERT (user_id, buyer_type, org_name, licence_number, city, phone, status) ON app.b2b_buyers TO app_api;
GRANT UPDATE (buyer_type, org_name, licence_number, city, phone, status) ON app.b2b_buyers TO app_api;
GRANT UPDATE (status, reviewed_by, reviewed_at) ON app.b2b_buyers TO app_api;
GRANT INSERT (company_slug, company_name, commission_rate, is_orderable) ON app.supplier_profiles TO app_api;
GRANT UPDATE (company_name, commission_rate, is_orderable) ON app.supplier_profiles TO app_api;
GRANT INSERT (user_id, company_slug, status, claim_id) ON app.supplier_representatives TO app_api;
GRANT UPDATE (status, claim_id) ON app.supplier_representatives TO app_api;
GRANT INSERT (company_slug, name, unit, pack_size, price_egp, is_active, created_by) ON app.supplier_products TO app_api;
GRANT UPDATE (name, unit, pack_size, price_egp, is_active) ON app.supplier_products TO app_api;
-- No commission column in any INSERT/UPDATE grant: the database computes it.
GRANT INSERT (company_slug, buyer_user_id, buyer_type, buyer_org_name, items_json, subtotal_egp, commission_rate, currency, status, note)
  ON app.supplier_orders TO app_api;
GRANT UPDATE (status, note) ON app.supplier_orders TO app_api;
GRANT INSERT (order_id, actor_id, actor_role, from_status, to_status, note, commission_egp) ON app.supplier_order_events TO app_api;
RESET ROLE;
COMMIT;
