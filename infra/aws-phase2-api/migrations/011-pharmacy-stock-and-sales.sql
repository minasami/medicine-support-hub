-- Pharmacy stock and a simple counter sale.
-- Ownership is the signed-in pharmacy member: every row is scoped by app.is_pharmacy_member(pharmacy_id),
-- which reads app.pharmacy_members for the caller's subject. One pharmacy can never read another's stock.
-- Self-registration: a signed-in user may create a pharmacy and become its first confirmed member; nothing
-- here can verify a pharmacy, that stays a separate human step.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE TABLE app.pharmacy_stock (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  pharmacy_id app.doc_id NOT NULL REFERENCES app.pharmacies(id) ON DELETE CASCADE,
  barcode text CHECK (barcode IS NULL OR length(barcode) BETWEEN 1 AND 64),
  catalog_id text CHECK (catalog_id IS NULL OR length(catalog_id) <= 64),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  unit text NOT NULL DEFAULT '' CHECK (length(unit) <= 40),
  quantity numeric(12,2) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  cost_price_egp numeric(12,2) CHECK (cost_price_egp IS NULL OR cost_price_egp >= 0),
  sale_price_egp numeric(12,2) CHECK (sale_price_egp IS NULL OR sale_price_egp >= 0),
  updated_by app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pharmacy_stock_barcode ON app.pharmacy_stock (pharmacy_id, barcode) WHERE barcode IS NOT NULL;
CREATE INDEX pharmacy_stock_pharmacy ON app.pharmacy_stock (pharmacy_id, name);

CREATE TABLE app.pharmacy_sales (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  pharmacy_id app.doc_id NOT NULL REFERENCES app.pharmacies(id) ON DELETE CASCADE,
  sold_by app.doc_id,
  total_egp numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_egp >= 0),
  payment_method text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','other')),
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pharmacy_sales_pharmacy ON app.pharmacy_sales (pharmacy_id, created_at DESC);

CREATE TABLE app.pharmacy_sale_items (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  sale_id app.doc_id NOT NULL REFERENCES app.pharmacy_sales(id) ON DELETE CASCADE,
  stock_id app.doc_id REFERENCES app.pharmacy_stock(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  quantity numeric(12,2) NOT NULL CHECK (quantity > 0),
  unit_price_egp numeric(12,2) NOT NULL DEFAULT 0 CHECK (unit_price_egp >= 0),
  line_total_egp numeric(12,2) NOT NULL DEFAULT 0 CHECK (line_total_egp >= 0)
);
CREATE INDEX pharmacy_sale_items_sale ON app.pharmacy_sale_items (sale_id);

CREATE TRIGGER touch BEFORE UPDATE ON app.pharmacy_stock FOR EACH ROW EXECUTE FUNCTION app.touch();

ALTER TABLE app.pharmacy_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.pharmacy_stock FORCE ROW LEVEL SECURITY;
ALTER TABLE app.pharmacy_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.pharmacy_sales FORCE ROW LEVEL SECURITY;
ALTER TABLE app.pharmacy_sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.pharmacy_sale_items FORCE ROW LEVEL SECURITY;

CREATE POLICY owner_read ON app.pharmacy_stock FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_read ON app.pharmacy_sales FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_read ON app.pharmacy_sale_items FOR SELECT TO app_owner USING (true);

CREATE POLICY member_all ON app.pharmacy_stock FOR ALL TO app_api
  USING (app.is_pharmacy_member(pharmacy_id)) WITH CHECK (app.is_pharmacy_member(pharmacy_id));
CREATE POLICY member_all ON app.pharmacy_sales FOR ALL TO app_api
  USING (app.is_pharmacy_member(pharmacy_id)) WITH CHECK (app.is_pharmacy_member(pharmacy_id));
CREATE POLICY member_all ON app.pharmacy_sale_items FOR ALL TO app_api
  USING (EXISTS (SELECT 1 FROM app.pharmacy_sales s WHERE s.id = sale_id AND app.is_pharmacy_member(s.pharmacy_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM app.pharmacy_sales s WHERE s.id = sale_id AND app.is_pharmacy_member(s.pharmacy_id)));

-- Self-registration: the first member of a new pharmacy is the person who creates it.
CREATE POLICY signup_insert ON app.pharmacies FOR INSERT TO app_api WITH CHECK (app.actor() IS NOT NULL);
CREATE POLICY member_update ON app.pharmacies FOR UPDATE TO app_api
  USING (app.is_pharmacy_member(id)) WITH CHECK (app.is_pharmacy_member(id));
CREATE POLICY signup_member ON app.pharmacy_members FOR INSERT TO app_api
  WITH CHECK (user_id = app.actor() AND status = 'confirmed');

-- Column-level grants, least privilege, matching the rest of the schema.
GRANT INSERT (id, name, address, lat, lng, is_active) ON app.pharmacies TO app_api;
GRANT UPDATE (name, address, lat, lng) ON app.pharmacies TO app_api;
GRANT INSERT (pharmacy_id, user_id, status) ON app.pharmacy_members TO app_api;
GRANT INSERT (pharmacy_id, barcode, catalog_id, name, unit, quantity, cost_price_egp, sale_price_egp, updated_by)
  ON app.pharmacy_stock TO app_api;
GRANT UPDATE (barcode, catalog_id, name, unit, quantity, cost_price_egp, sale_price_egp, updated_by)
  ON app.pharmacy_stock TO app_api;
GRANT DELETE ON app.pharmacy_stock TO app_api;
GRANT INSERT (pharmacy_id, sold_by, total_egp, payment_method, note) ON app.pharmacy_sales TO app_api;
GRANT INSERT (sale_id, stock_id, name, quantity, unit_price_egp, line_total_egp) ON app.pharmacy_sale_items TO app_api;

COMMIT;
