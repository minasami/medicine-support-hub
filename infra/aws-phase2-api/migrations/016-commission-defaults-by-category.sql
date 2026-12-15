-- Two platform defaults instead of one: suppliers and pharmacies do not start on the same rate.
--
-- Mena has not decided whether a pharmacy pays commission on its own counter sales, and a 2% charge appearing
-- on a pharmacy's till by default is the kind of thing that ends a pilot conversation. So the default is now
-- per seller category: ('platform','supplier') stays at the 2% that was always charged, and
-- ('platform','pharmacy') starts at zero. Both are ordinary rows on the commissions screen, so he can move
-- either number without a deploy, and a seller with a rule of its own is unaffected.
--
-- The engine does not change. Only the fallback does: a seller with no applicable rule of its own takes the
-- platform default for its own category, then ('platform','default') as the last resort.
BEGIN;
SET LOCAL ROLE app_owner;

ALTER TABLE app.commission_rules DROP CONSTRAINT commission_rules_platform_key;
ALTER TABLE app.commission_rules ADD CONSTRAINT commission_rules_platform_key
  CHECK (seller_type <> 'platform' OR seller_id IN ('default', 'supplier', 'pharmacy'));

INSERT INTO app.commission_rules (seller_type, seller_id, rule_type, value, note)
VALUES ('platform', 'supplier', 'percentage', 0.0200,
        'Default for suppliers: the 2% that was hard-coded before rules existed.')
ON CONFLICT (seller_type, seller_id) DO NOTHING;

INSERT INTO app.commission_rules (seller_type, seller_id, rule_type, value, note)
VALUES ('platform', 'pharmacy', 'percentage', 0.0000,
        'Default for pharmacies: counter sales record no commission until he decides otherwise.')
ON CONFLICT (seller_type, seller_id) DO NOTHING;

CREATE OR REPLACE FUNCTION app.commission_terms(seller_type_in text, seller_id_in text, at_in timestamptz)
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
  ), category_default AS (
    SELECT r.*, false AS has_trial
      FROM app.commission_rules r
     WHERE r.seller_type = 'platform' AND r.seller_id = seller_type_in
       AND r.is_active AND r.effective_from <= at_in
  ), any_default AS (
    SELECT r.*, false AS has_trial
      FROM app.commission_rules r
     WHERE r.seller_type = 'platform' AND r.seller_id = 'default'
       AND r.is_active AND r.effective_from <= at_in
  )
  SELECT c.id, CASE WHEN c.seller_type = 'platform' THEN 'platform' ELSE 'seller' END,
         c.rule_type, c.value, c.min_egp, c.max_egp, c.has_trial
    FROM (SELECT * FROM own UNION ALL SELECT * FROM category_default UNION ALL SELECT * FROM any_default) c
   ORDER BY CASE WHEN c.seller_type <> 'platform' THEN 0 WHEN c.seller_id <> 'default' THEN 1 ELSE 2 END
   LIMIT 1
$$;

-- The rule setter has to accept the two category defaults as well as the last-resort one.
CREATE OR REPLACE FUNCTION app.set_commission_rule(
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
  IF seller_type_in = 'platform' AND seller_id_in NOT IN ('default','supplier','pharmacy') THEN
    RAISE EXCEPTION 'A platform rule must be the default, the supplier default or the pharmacy default' USING ERRCODE = '22023';
  END IF;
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

REVOKE ALL ON FUNCTION app.set_commission_rule(text, text, boolean, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_commission_rule(text, text, boolean, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text) TO app_api;
RESET ROLE;
COMMIT;
