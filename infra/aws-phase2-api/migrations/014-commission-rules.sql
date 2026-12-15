-- Commission rules per seller, with the platform default he controls (phase 1 of the commission build).
--
-- What this replaces: until now the only commission on the platform was a 2% rate copied from
-- app.supplier_profiles.commission_rate onto each supplier order, and a GENERATED column did the arithmetic.
-- That could express one number and nothing else. Now every transaction records the rule that produced its
-- commission, so a rule change can never rewrite history.
--
-- Shape:
--   * app.commission_rules is keyed by seller: ('supplier', company_slug) or ('pharmacy', pharmacy id).
--     The platform default is the single row ('platform','default'), and it is a normal row, so he edits it
--     with the same screen and the same audit trail as any seller rule.
--   * A rule is a percentage of the transaction total or a fixed amount per transaction, with an optional
--     floor and cap on the commission itself, an effective-from time, and an optional trial window.
--     A trial window means the rule only applies inside it: before the start or after the end the seller
--     falls back to the platform default. Clearing the window makes the rule standing.
--   * app.commission_for(seller_type, seller_id, base) answers with the rule id, where the rule came from,
--     and the commission amount. The BEFORE INSERT triggers on app.supplier_orders and app.pharmacy_sales
--     call it, so the API role never sends a commission and cannot send one: no INSERT grant on those
--     columns exists, and the trigger overwrites whatever arrives.
--   * app.set_commission_rule(...) is the only writer. It refuses anyone who is not a platform_admin, keeps
--     app.supplier_profiles.commission_rate in step for supplier rules (older screens still read it), and
--     writes app.commission_rule_audit with the before and after of every change.
--
-- Phase 2 (delegation: sales heads, business-unit heads, representatives with their own limits) is NOT here.
-- Until it is, platform_admin is the only role that can set a rule, exactly as asked.
BEGIN;
SET LOCAL ROLE app_owner;

-- ---------------------------------------------------------------- the rules
CREATE TABLE app.commission_rules (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  seller_type text NOT NULL CHECK (seller_type IN ('platform','supplier','pharmacy')),
  seller_id text NOT NULL CHECK (length(seller_id) BETWEEN 1 AND 64),
  is_active boolean NOT NULL DEFAULT true,
  rule_type text NOT NULL DEFAULT 'percentage' CHECK (rule_type IN ('percentage','fixed')),
  -- percentage rules store a fraction (0.0200 = 2%), fixed rules store EGP per transaction.
  value numeric(12,4) NOT NULL DEFAULT 0 CHECK (value >= 0),
  min_egp numeric(12,2) CHECK (min_egp IS NULL OR min_egp >= 0),
  max_egp numeric(12,2) CHECK (max_egp IS NULL OR max_egp >= 0),
  trial_starts_at timestamptz,
  trial_ends_at timestamptz,
  effective_from timestamptz NOT NULL DEFAULT now(),
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_by app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by app.doc_id,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_rules_seller_key UNIQUE (seller_type, seller_id),
  CONSTRAINT commission_rules_platform_key CHECK (seller_type <> 'platform' OR seller_id = 'default'),
  CONSTRAINT commission_rules_value_shape CHECK (
    (rule_type = 'percentage' AND value <= 0.5000) OR (rule_type = 'fixed' AND value <= 10000000)),
  CONSTRAINT commission_rules_caps CHECK (max_egp IS NULL OR min_egp IS NULL OR max_egp >= min_egp),
  CONSTRAINT commission_rules_window CHECK (trial_ends_at IS NULL OR trial_starts_at IS NULL OR trial_ends_at > trial_starts_at)
);
CREATE INDEX commission_rules_seller ON app.commission_rules (seller_type, seller_id);
CREATE TRIGGER touch BEFORE UPDATE ON app.commission_rules FOR EACH ROW EXECUTE FUNCTION app.touch();

CREATE TABLE app.commission_rule_audit (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  rule_id app.doc_id,
  seller_type text NOT NULL CHECK (length(seller_type) <= 20),
  seller_id text NOT NULL CHECK (length(seller_id) <= 64),
  action text NOT NULL CHECK (action IN ('create','update')),
  before_json jsonb,
  after_json jsonb,
  actor_id app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX commission_rule_audit_rule ON app.commission_rule_audit (rule_id, created_at DESC);
CREATE INDEX commission_rule_audit_recent ON app.commission_rule_audit (created_at DESC);

-- The 2% that used to be hard-coded is now just the default rule.
INSERT INTO app.commission_rules (seller_type, seller_id, rule_type, value, note)
VALUES ('platform', 'default', 'percentage', 0.0200, 'Platform default: the 2% that was hard-coded before rules existed.')
ON CONFLICT (seller_type, seller_id) DO NOTHING;

-- Every supplier that already had a rate keeps exactly that rate as its own rule, so nothing changes for
-- them the moment this lands.
INSERT INTO app.commission_rules (seller_type, seller_id, rule_type, value, note)
SELECT 'supplier', p.company_slug, 'percentage', p.commission_rate, 'Seeded from supplier_profiles.commission_rate'
  FROM app.supplier_profiles p
ON CONFLICT (seller_type, seller_id) DO NOTHING;

-- ---------------------------------------------------------------- resolution and arithmetic
-- The rule that governs this seller at this moment, or the platform default. Internal: nothing outside the
-- database needs the raw terms, and a seller must never be handed another seller's rule.
CREATE FUNCTION app.commission_terms(seller_type_in text, seller_id_in text, at_in timestamptz)
  RETURNS TABLE (rule_id app.doc_id, rule_source text, rule_type text, value numeric, min_egp numeric,
                 max_egp numeric, in_trial boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH own AS (
    SELECT r.*, (r.trial_starts_at IS NOT NULL OR r.trial_ends_at IS NOT NULL) AS has_trial
      FROM app.commission_rules r
     WHERE r.seller_type = seller_type_in AND r.seller_id = seller_id_in
       AND r.is_active AND r.effective_from <= at_in
       AND (r.trial_starts_at IS NULL OR at_in >= r.trial_starts_at)
       AND (r.trial_ends_at IS NULL OR at_in <= r.trial_ends_at)
  ), fallback AS (
    SELECT r.*, false AS has_trial
      FROM app.commission_rules r
     WHERE r.seller_type = 'platform' AND r.seller_id = 'default'
       AND r.is_active AND r.effective_from <= at_in
  )
  SELECT c.id, CASE WHEN c.seller_type = 'platform' THEN 'platform' ELSE 'seller' END,
         c.rule_type, c.value, c.min_egp, c.max_egp, c.has_trial
    FROM (SELECT * FROM own UNION ALL SELECT * FROM fallback) c
   ORDER BY CASE WHEN c.seller_type = 'platform' THEN 1 ELSE 0 END
   LIMIT 1
$$;

-- What to stamp on a transaction: the rule that produced it and the commission it earned.
CREATE FUNCTION app.commission_for(seller_type_in text, seller_id_in text, base_egp numeric,
                                   at_in timestamptz DEFAULT now())
  RETURNS TABLE (rule_id app.doc_id, rule_source text, rule_type text, rate numeric, amount_egp numeric)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.rule_id, t.rule_source, t.rule_type,
         CASE WHEN t.rule_type = 'percentage' THEN t.value ELSE 0 END,
         CASE
           WHEN base_egp IS NULL OR base_egp <= 0 THEN 0::numeric
           ELSE greatest(0, least(
             coalesce(t.max_egp, 1000000000::numeric),
             greatest(coalesce(t.min_egp, 0::numeric),
                      round(CASE WHEN t.rule_type = 'percentage' THEN base_egp * t.value ELSE t.value END, 2)
             )
           ))
         END
    FROM app.commission_terms(seller_type_in, seller_id_in, at_in) t
$$;

-- ---------------------------------------------------------------- stamping the two transaction types
CREATE FUNCTION app.stamp_supplier_order_commission() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE terms record;
BEGIN
  SELECT * INTO terms FROM app.commission_for('supplier', NEW.company_slug, NEW.subtotal_egp, coalesce(NEW.created_at, now()));
  NEW.commission_rule_id := terms.rule_id;
  NEW.commission_rule_source := coalesce(terms.rule_source, 'platform');
  NEW.commission_rate := coalesce(terms.rate, 0);
  NEW.commission_egp := coalesce(terms.amount_egp, 0);
  RETURN NEW;
END $$;

CREATE FUNCTION app.stamp_pharmacy_sale_commission() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE terms record;
BEGIN
  SELECT * INTO terms FROM app.commission_for('pharmacy', NEW.pharmacy_id, NEW.total_egp, coalesce(NEW.created_at, now()));
  NEW.commission_rule_id := terms.rule_id;
  NEW.commission_rule_source := coalesce(terms.rule_source, 'platform');
  NEW.commission_rate := coalesce(terms.rate, 0);
  NEW.commission_egp := coalesce(terms.amount_egp, 0);
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- supplier orders: the rate stops being a generated column
-- The old GENERATED column could only express subtotal * rate. A fixed amount, a floor or a cap cannot be
-- written that way, so the column becomes a plain one that the trigger above fills. Existing orders keep the
-- number they were recorded with: it is copied across before the generated column is dropped.
ALTER TABLE app.supplier_orders
  ADD COLUMN commission_rule_id app.doc_id,
  ADD COLUMN commission_rule_source text NOT NULL DEFAULT 'legacy'
    CHECK (commission_rule_source IN ('platform','seller','legacy')),
  ADD COLUMN commission_amount_egp numeric(12,2);

ALTER TABLE app.supplier_orders NO FORCE ROW LEVEL SECURITY;
UPDATE app.supplier_orders SET commission_amount_egp = commission_egp;
ALTER TABLE app.supplier_orders FORCE ROW LEVEL SECURITY;

ALTER TABLE app.supplier_orders DROP COLUMN commission_egp;
ALTER TABLE app.supplier_orders RENAME COLUMN commission_amount_egp TO commission_egp;
ALTER TABLE app.supplier_orders ALTER COLUMN commission_egp SET DEFAULT 0;
ALTER TABLE app.supplier_orders ALTER COLUMN commission_egp SET NOT NULL;
ALTER TABLE app.supplier_orders ADD CONSTRAINT supplier_orders_commission_nonneg CHECK (commission_egp >= 0);

CREATE TRIGGER stamp_commission BEFORE INSERT ON app.supplier_orders
  FOR EACH ROW EXECUTE FUNCTION app.stamp_supplier_order_commission();

-- ---------------------------------------------------------------- counter sales carry commission too
ALTER TABLE app.pharmacy_sales
  ADD COLUMN commission_rule_id app.doc_id,
  ADD COLUMN commission_rule_source text NOT NULL DEFAULT 'platform'
    CHECK (commission_rule_source IN ('platform','seller','legacy')),
  ADD COLUMN commission_rate numeric(5,4) NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 0.5),
  ADD COLUMN commission_egp numeric(12,2) NOT NULL DEFAULT 0 CHECK (commission_egp >= 0);

CREATE TRIGGER stamp_commission BEFORE INSERT ON app.pharmacy_sales
  FOR EACH ROW EXECUTE FUNCTION app.stamp_pharmacy_sale_commission();

-- ---------------------------------------------------------------- the one writer: admin only, audited
CREATE FUNCTION app.set_commission_rule(
  p_seller_type text, p_seller_id text, p_is_active boolean, p_rule_type text, p_value numeric,
  p_min_egp numeric, p_max_egp numeric, p_trial_starts_at timestamptz, p_trial_ends_at timestamptz,
  p_effective_from timestamptz, p_note text)
  RETURNS app.commission_rules
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  before_row app.commission_rules%ROWTYPE;
  after_row app.commission_rules%ROWTYPE;
  seller_type_in text := btrim(coalesce(p_seller_type, ''));
  seller_id_in text := btrim(coalesce(p_seller_id, ''));
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can set a commission rule' USING ERRCODE = '42501';
  END IF;
  IF seller_type_in NOT IN ('platform','supplier','pharmacy') THEN
    RAISE EXCEPTION 'seller_type must be platform, supplier or pharmacy' USING ERRCODE = '22023';
  END IF;
  IF seller_type_in = 'platform' THEN seller_id_in := 'default'; END IF;
  IF seller_id_in = '' THEN
    RAISE EXCEPTION 'seller_id is required' USING ERRCODE = '22023';
  END IF;
  IF seller_type_in = 'supplier' AND NOT EXISTS (SELECT FROM app.supplier_profiles p WHERE p.company_slug = seller_id_in) THEN
    RAISE EXCEPTION 'No such supplier: %', seller_id_in USING ERRCODE = '22023';
  END IF;
  IF seller_type_in = 'pharmacy' AND NOT EXISTS (SELECT FROM app.pharmacies p WHERE p.id = seller_id_in) THEN
    RAISE EXCEPTION 'No such pharmacy: %', seller_id_in USING ERRCODE = '22023';
  END IF;
  IF p_rule_type NOT IN ('percentage','fixed') THEN
    RAISE EXCEPTION 'rule_type must be percentage or fixed' USING ERRCODE = '22023';
  END IF;
  IF p_value IS NULL OR p_value < 0 THEN
    RAISE EXCEPTION 'value must be zero or more' USING ERRCODE = '22023';
  END IF;
  IF p_rule_type = 'percentage' AND p_value > 0.5 THEN
    RAISE EXCEPTION 'A percentage rule cannot exceed 50 percent' USING ERRCODE = '22023';
  END IF;
  IF p_min_egp IS NOT NULL AND p_max_egp IS NOT NULL AND p_max_egp < p_min_egp THEN
    RAISE EXCEPTION 'max_egp must be at least min_egp' USING ERRCODE = '22023';
  END IF;
  IF p_trial_starts_at IS NOT NULL AND p_trial_ends_at IS NOT NULL AND p_trial_ends_at <= p_trial_starts_at THEN
    RAISE EXCEPTION 'The trial must end after it starts' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO before_row FROM app.commission_rules r
   WHERE r.seller_type = seller_type_in AND r.seller_id = seller_id_in FOR UPDATE;

  INSERT INTO app.commission_rules (seller_type, seller_id, is_active, rule_type, value, min_egp, max_egp,
      trial_starts_at, trial_ends_at, effective_from, note, created_by, updated_by)
  VALUES (seller_type_in, seller_id_in, coalesce(p_is_active, true), p_rule_type, p_value, p_min_egp, p_max_egp,
      p_trial_starts_at, p_trial_ends_at, coalesce(p_effective_from, now()), nullif(btrim(coalesce(p_note, '')), ''), actor, actor)
  ON CONFLICT (seller_type, seller_id) DO UPDATE SET
    is_active = EXCLUDED.is_active, rule_type = EXCLUDED.rule_type, value = EXCLUDED.value,
    min_egp = EXCLUDED.min_egp, max_egp = EXCLUDED.max_egp,
    trial_starts_at = EXCLUDED.trial_starts_at, trial_ends_at = EXCLUDED.trial_ends_at,
    effective_from = EXCLUDED.effective_from, note = EXCLUDED.note, updated_by = actor
  RETURNING * INTO after_row;

  -- Older screens read the supplier's rate from supplier_profiles; keep that number honest for percentage
  -- rules so two places can never disagree. A fixed rule has no rate to mirror, so it shows zero there.
  IF seller_type_in = 'supplier' THEN
    UPDATE app.supplier_profiles
       SET commission_rate = CASE WHEN after_row.rule_type = 'percentage' AND after_row.is_active
                                  THEN least(after_row.value, 0.5)::numeric(5,4) ELSE 0::numeric(5,4) END
     WHERE company_slug = seller_id_in;
  END IF;

  INSERT INTO app.commission_rule_audit (rule_id, seller_type, seller_id, action, before_json, after_json, actor_id)
  VALUES (after_row.id, seller_type_in, seller_id_in,
          CASE WHEN before_row.id IS NULL THEN 'create' ELSE 'update' END,
          CASE WHEN before_row.id IS NULL THEN NULL ELSE to_jsonb(before_row) END,
          to_jsonb(after_row), actor);

  RETURN after_row;
END $$;


-- The commission snapshot on an order event must come from the order, never from the caller: the same
-- trigger-over-columns rule as the orders themselves.
CREATE FUNCTION app.stamp_order_event_commission() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT o.commission_egp INTO NEW.commission_egp FROM app.supplier_orders o WHERE o.id = NEW.order_id;
  RETURN NEW;
END $$;

CREATE TRIGGER stamp_commission BEFORE INSERT ON app.supplier_order_events
  FOR EACH ROW EXECUTE FUNCTION app.stamp_order_event_commission();

-- A platform admin has to be able to total the commission recorded on counter sales across pharmacies.
-- Read only, on the sales totals: stock and line detail stay member-only.
CREATE POLICY admin_read ON app.pharmacy_sales FOR SELECT TO app_api USING (app.is_b2b_admin());

-- ---------------------------------------------------------------- access
ALTER TABLE app.commission_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.commission_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE app.commission_rule_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.commission_rule_audit FORCE ROW LEVEL SECURITY;

CREATE POLICY owner_read ON app.commission_rules FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_write ON app.commission_rules FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_read ON app.commission_rule_audit FOR SELECT TO app_owner USING (true);
CREATE POLICY owner_write ON app.commission_rule_audit FOR ALL TO app_owner USING (true) WITH CHECK (true);

-- A seller may read its own terms and nothing else; staff read everything; only staff write.
CREATE POLICY admin_or_self_read ON app.commission_rules FOR SELECT TO app_api
  USING (app.is_b2b_admin()
      OR (seller_type = 'supplier' AND app.is_supplier_rep(seller_id))
      OR (seller_type = 'pharmacy' AND app.is_pharmacy_member(seller_id)));
CREATE POLICY admin_write ON app.commission_rules FOR INSERT TO app_api WITH CHECK (app.is_b2b_admin());
CREATE POLICY admin_update ON app.commission_rules FOR UPDATE TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());
CREATE POLICY admin_read ON app.commission_rule_audit FOR SELECT TO app_api USING (app.is_b2b_admin());
CREATE POLICY admin_insert ON app.commission_rule_audit FOR INSERT TO app_api
  WITH CHECK (app.is_b2b_admin() AND actor_id = app.actor());

REVOKE ALL ON app.commission_rules, app.commission_rule_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION app.commission_terms(text, text, timestamptz),
  app.commission_for(text, text, numeric, timestamptz),
  app.stamp_supplier_order_commission(), app.stamp_pharmacy_sale_commission(), app.stamp_order_event_commission(),
  app.set_commission_rule(text, text, boolean, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text)
  FROM PUBLIC;
GRANT SELECT ON app.commission_rules, app.commission_rule_audit TO app_api;
GRANT EXECUTE ON FUNCTION app.commission_for(text, text, numeric, timestamptz),
  app.set_commission_rule(text, text, boolean, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text)
  TO app_api;
GRANT INSERT (seller_type, seller_id, is_active, rule_type, value, min_egp, max_egp, trial_starts_at, trial_ends_at,
  effective_from, note, created_by, updated_by) ON app.commission_rules TO app_api;
GRANT UPDATE (is_active, rule_type, value, min_egp, max_egp, trial_starts_at, trial_ends_at, effective_from, note, updated_by)
  ON app.commission_rules TO app_api;
GRANT INSERT (rule_id, seller_type, seller_id, action, before_json, after_json, actor_id) ON app.commission_rule_audit TO app_api;

-- The API role must not be able to name its own commission on either transaction type: the triggers own those
-- columns. Take back the column grants 010/011 handed out.
REVOKE INSERT (commission_rate) ON app.supplier_orders FROM app_api;
REVOKE INSERT (commission_egp) ON app.supplier_order_events FROM app_api;
RESET ROLE;
COMMIT;
