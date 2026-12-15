-- Three unmistakable states per seller, and a real stop.
--
-- The flaw this fixes: is_active was doing two different jobs. On a seller row, switching it off meant "fall
-- back to the category default", so an admin who switched a rule off to waive a fee got the default rate
-- instead - the opposite of what the control looked like it did. On a platform row the same flag meant "off",
-- and there was no way to say either thing plainly.
--
-- The states are now explicit, in the data and on the screen:
--   custom   this seller pays this rate, with its floor, cap, effective-from and trial window
--   waived   this seller pays nothing, explicitly, with a reason on the row and in the audit trail
--   inherit  this seller follows the platform default for its own category
--
-- A custom rule whose trial window has passed, or whose effective-from is still in the future, is not in force:
-- the seller inherits the category default, and the screen says so on the row with the date that ended it.
--
-- Platform rows have their own two states, and 'inherit' is meaningless there: custom means the category pays
-- that rate, waived means the category pays nothing. There is also one master row, ('platform','all'), whose
-- waived state stops commission on the whole platform at once, whatever any seller rule says.
--
-- Nothing already recorded moves: commission_egp, commission_rate and commission_rule_id are values on the
-- transaction, and no migration or function here rewrites them.
BEGIN;
SET LOCAL ROLE app_owner;

ALTER TABLE app.commission_rules ADD COLUMN mode text;

-- Old is_active meant different things on seller rows and platform rows. Translate each the way it behaved, so
-- no seller starts paying something new because of this migration.
UPDATE app.commission_rules
   SET mode = CASE WHEN seller_type = 'platform' THEN (CASE WHEN is_active THEN 'custom' ELSE 'waived' END)
                   ELSE (CASE WHEN is_active THEN 'custom' ELSE 'inherit' END) END;

ALTER TABLE app.commission_rules ALTER COLUMN mode SET NOT NULL;
ALTER TABLE app.commission_rules ALTER COLUMN mode SET DEFAULT 'inherit';
ALTER TABLE app.commission_rules ADD CONSTRAINT commission_rules_mode
  CHECK (mode IN ('custom','waived','inherit'));
ALTER TABLE app.commission_rules ADD CONSTRAINT commission_rules_platform_mode
  CHECK (seller_type <> 'platform' OR mode <> 'inherit');

-- A waived rule charges nothing by definition, so it may not carry a rate or a floor that someone could read as
-- a charge. The reason lives in note and in the audit row.
ALTER TABLE app.commission_rules ADD CONSTRAINT commission_rules_waived_shape
  CHECK (mode <> 'waived' OR (value = 0 AND min_egp IS NULL AND max_egp IS NULL));

ALTER TABLE app.commission_rules DROP COLUMN is_active;

ALTER TABLE app.commission_rules DROP CONSTRAINT commission_rules_platform_key;
ALTER TABLE app.commission_rules ADD CONSTRAINT commission_rules_platform_key
  CHECK (seller_type <> 'platform' OR seller_id IN ('default', 'supplier', 'pharmacy', 'all'));

-- The last-resort row is gone: with a default per category and a master stop there is nothing left for it to do,
-- and a fourth invisible fallback is exactly the kind of thing that made this confusing.
DELETE FROM app.commission_rules WHERE seller_type = 'platform' AND seller_id = 'default';

INSERT INTO app.commission_rules (seller_type, seller_id, mode, rule_type, value, note)
VALUES ('platform', 'all', 'custom', 'percentage', 0,
        'Master switch. Waived here stops commission on every transaction, whatever any seller rule says.')
ON CONFLICT (seller_type, seller_id) DO NOTHING;

-- ---------------------------------------------------------------- resolution
-- The resolved terms now carry the state as well, so the functions are replaced rather than redefined: a
-- changed return type needs a drop, and the old boolean-argument rule setter must go so no caller can reach it.
DROP FUNCTION IF EXISTS app.commission_terms(text, text, timestamptz);
DROP FUNCTION IF EXISTS app.commission_for(text, text, numeric, timestamptz);
DROP FUNCTION IF EXISTS app.set_commission_rule(text, text, boolean, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text);

CREATE FUNCTION app.commission_terms(seller_type_in text, seller_id_in text, at_in timestamptz)
  RETURNS TABLE (rule_id app.doc_id, rule_source text, rule_type text, value numeric, min_egp numeric,
                 max_egp numeric, state text, in_trial boolean, trial_ends_at timestamptz, default_state text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  master app.commission_rules%ROWTYPE;
  own app.commission_rules%ROWTYPE;
  cat app.commission_rules%ROWTYPE;
  window_open boolean;
BEGIN
  SELECT * INTO master FROM app.commission_rules r
   WHERE r.seller_type = 'platform' AND r.seller_id = 'all';
  IF master.id IS NOT NULL AND master.mode = 'waived' THEN
    rule_id := master.id; rule_source := 'platform'; rule_type := 'percentage'; value := 0;
    min_egp := NULL; max_egp := NULL; state := 'stopped'; in_trial := false;
    trial_ends_at := NULL; default_state := 'waived';
    RETURN NEXT; RETURN;
  END IF;

  SELECT * INTO own FROM app.commission_rules r
   WHERE r.seller_type = seller_type_in AND r.seller_id = seller_id_in;
  SELECT * INTO cat FROM app.commission_rules r
   WHERE r.seller_type = 'platform' AND r.seller_id = seller_type_in;

  default_state := CASE WHEN cat.id IS NULL THEN 'none'
                        WHEN cat.mode = 'waived' THEN 'waived'
                        ELSE 'custom' END;

  IF own.id IS NOT NULL AND own.mode = 'waived' THEN
    rule_id := own.id; rule_source := 'seller'; rule_type := 'percentage'; value := 0;
    min_egp := NULL; max_egp := NULL; state := 'waived'; in_trial := false;
    trial_ends_at := own.trial_ends_at;
    RETURN NEXT; RETURN;
  END IF;

  window_open := own.id IS NOT NULL
                 AND own.effective_from <= at_in
                 AND (own.trial_starts_at IS NULL OR at_in >= own.trial_starts_at)
                 AND (own.trial_ends_at IS NULL OR at_in <= own.trial_ends_at);

  IF own.id IS NOT NULL AND own.mode = 'custom' AND window_open THEN
    rule_id := own.id; rule_source := 'seller'; rule_type := own.rule_type; value := own.value;
    min_egp := own.min_egp; max_egp := own.max_egp; state := 'custom';
    in_trial := (own.trial_starts_at IS NOT NULL OR own.trial_ends_at IS NOT NULL);
    trial_ends_at := own.trial_ends_at;
    RETURN NEXT; RETURN;
  END IF;

  -- No row, an inherit row, a rule that has not started yet, or a trial that has run out: the category decides.
  IF cat.id IS NOT NULL THEN
    rule_id := cat.id; rule_source := 'platform'; state := 'inherit';
    IF cat.mode = 'waived' THEN
      rule_type := 'percentage'; value := 0; min_egp := NULL; max_egp := NULL;
    ELSE
      rule_type := cat.rule_type; value := cat.value; min_egp := cat.min_egp; max_egp := cat.max_egp;
    END IF;
    in_trial := false; trial_ends_at := own.trial_ends_at;
    RETURN NEXT; RETURN;
  END IF;

  rule_id := NULL; rule_source := 'platform'; rule_type := 'percentage'; value := 0;
  min_egp := NULL; max_egp := NULL; state := 'none'; in_trial := false;
  trial_ends_at := NULL;
  RETURN NEXT;
END $$;

CREATE FUNCTION app.commission_for(seller_type_in text, seller_id_in text, base_egp numeric,
                                   at_in timestamptz DEFAULT now())
  RETURNS TABLE (rule_id app.doc_id, rule_source text, rule_type text, rate numeric, amount_egp numeric,
                 state text)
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
         END,
         t.state
    FROM app.commission_terms(seller_type_in, seller_id_in, at_in) t
$$;

-- ---------------------------------------------------------------- the one writer
CREATE FUNCTION app.set_commission_rule(
  p_seller_type text, p_seller_id text, p_mode text, p_rule_type text, p_value numeric,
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
  mode_in text := btrim(coalesce(p_mode, 'custom'));
  value_in numeric := coalesce(p_value, 0);
  min_in numeric := p_min_egp;
  max_in numeric := p_max_egp;
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can set a commission rule' USING ERRCODE = '42501';
  END IF;
  IF seller_type_in NOT IN ('platform','supplier','pharmacy') THEN
    RAISE EXCEPTION 'seller_type must be platform, supplier or pharmacy' USING ERRCODE = '22023';
  END IF;
  IF seller_type_in = 'platform' AND seller_id_in NOT IN ('supplier','pharmacy','all') THEN
    RAISE EXCEPTION 'A platform rule must be the supplier default, the pharmacy default or the master switch' USING ERRCODE = '22023';
  END IF;
  IF seller_id_in = '' THEN
    RAISE EXCEPTION 'seller_id is required' USING ERRCODE = '22023';
  END IF;
  IF mode_in NOT IN ('custom','waived','inherit') THEN
    RAISE EXCEPTION 'mode must be custom, waived or inherit' USING ERRCODE = '22023';
  END IF;
  IF seller_type_in = 'platform' AND mode_in = 'inherit' THEN
    RAISE EXCEPTION 'A platform rule is either a rate or waived, it cannot inherit' USING ERRCODE = '22023';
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

  -- A waiver charges nothing: no rate, no floor, no cap, so nothing can be read as a charge. The reason is the
  -- note, and it lands in the audit row like every other change.
  IF mode_in = 'waived' THEN
    value_in := 0; min_in := NULL; max_in := NULL;
    IF nullif(btrim(coalesce(p_note, '')), '') IS NULL THEN
      RAISE EXCEPTION 'A waiver needs a reason in the note' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF value_in < 0 THEN
    RAISE EXCEPTION 'value must be zero or more' USING ERRCODE = '22023';
  END IF;
  IF p_rule_type = 'percentage' AND value_in > 0.5 THEN
    RAISE EXCEPTION 'A percentage rule cannot exceed 50 percent' USING ERRCODE = '22023';
  END IF;
  IF min_in IS NOT NULL AND max_in IS NOT NULL AND max_in < min_in THEN
    RAISE EXCEPTION 'max_egp must be at least min_egp' USING ERRCODE = '22023';
  END IF;
  IF p_trial_starts_at IS NOT NULL AND p_trial_ends_at IS NOT NULL AND p_trial_ends_at <= p_trial_starts_at THEN
    RAISE EXCEPTION 'The trial must end after it starts' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO before_row FROM app.commission_rules r
   WHERE r.seller_type = seller_type_in AND r.seller_id = seller_id_in FOR UPDATE;

  INSERT INTO app.commission_rules (seller_type, seller_id, mode, rule_type, value, min_egp, max_egp,
      trial_starts_at, trial_ends_at, effective_from, note, created_by, updated_by)
  VALUES (seller_type_in, seller_id_in, mode_in, p_rule_type, value_in, min_in, max_in,
      p_trial_starts_at, p_trial_ends_at, coalesce(p_effective_from, now()),
      nullif(btrim(coalesce(p_note, '')), ''), actor, actor)
  ON CONFLICT (seller_type, seller_id) DO UPDATE SET
    mode = EXCLUDED.mode, rule_type = EXCLUDED.rule_type, value = EXCLUDED.value,
    min_egp = EXCLUDED.min_egp, max_egp = EXCLUDED.max_egp,
    trial_starts_at = EXCLUDED.trial_starts_at, trial_ends_at = EXCLUDED.trial_ends_at,
    effective_from = EXCLUDED.effective_from, note = EXCLUDED.note, updated_by = actor
  RETURNING * INTO after_row;

  -- Older screens read the supplier's rate from supplier_profiles; keep that number honest for a custom
  -- percentage rule and zero for everything else, so two places can never disagree about what a supplier pays.
  IF seller_type_in = 'supplier' THEN
    UPDATE app.supplier_profiles
       SET commission_rate = CASE WHEN after_row.mode = 'custom' AND after_row.rule_type = 'percentage'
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

REVOKE ALL ON FUNCTION app.set_commission_rule(text, text, text, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_commission_rule(text, text, text, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, text) TO app_api;
RESET ROLE;
COMMIT;
