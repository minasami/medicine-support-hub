-- Delegation: a sales head, a business-unit head or a representative may change a commission rule for the sellers
-- assigned to them, within limits the platform admin sets, and never beyond them.
--
-- The rule setter stays the single writer. What changes is who it lets through: a platform admin as before, or an
-- active delegate for that exact seller whose change fits every limit in force for them. A rep calling the API
-- directly is checked by the same code, so there is no path around a limit.
--
-- Limits come in two layers: a default per role, and an optional per-person override. A NULL override means "use
-- the role default", so the admin can set a floor once for all representatives and then widen one person.
--
-- Waiving is the admin's alone by default: every role starts with can_set_waived false and it is granted per
-- person. Delegates can never touch a platform default or the master switch, and can never backdate a rule.
BEGIN;
SET LOCAL ROLE app_owner;

-- ---------------------------------------------------------------- limits per role
CREATE TABLE app.commission_role_limits (
  role text PRIMARY KEY CHECK (role IN ('sales_head','business_unit_head','representative')),
  allowed_modes text[] NOT NULL DEFAULT '{custom,inherit}',
  allowed_types text[] NOT NULL DEFAULT '{percentage}',
  min_percent numeric(6,4) NOT NULL DEFAULT 0,
  max_percent numeric(6,4) NOT NULL DEFAULT 0.0200,
  max_fixed_egp numeric(12,2),
  can_set_caps boolean NOT NULL DEFAULT false,
  can_set_trial boolean NOT NULL DEFAULT false,
  can_set_waived boolean NOT NULL DEFAULT false,
  max_effective_days_ahead integer NOT NULL DEFAULT 30 CHECK (max_effective_days_ahead BETWEEN 0 AND 365),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_role_limits_range CHECK (min_percent >= 0 AND max_percent <= 0.5 AND max_percent >= min_percent)
);
CREATE TRIGGER touch BEFORE UPDATE ON app.commission_role_limits FOR EACH ROW EXECUTE FUNCTION app.touch();

INSERT INTO app.commission_role_limits (role, allowed_modes, allowed_types, min_percent, max_percent, max_fixed_egp,
    can_set_caps, can_set_trial, can_set_waived, max_effective_days_ahead)
VALUES
  ('representative',      '{custom,inherit}', '{percentage}', 0, 0.0200, NULL,  false, false, false, 30),
  ('sales_head',          '{custom,inherit}', '{percentage,fixed}', 0, 0.0500, 500, true, true, false, 60),
  ('business_unit_head',  '{custom,inherit}', '{percentage,fixed}', 0, 0.1000, 2000, true, true, false, 90)
ON CONFLICT (role) DO NOTHING;

-- ---------------------------------------------------------------- people and their sellers
CREATE TABLE app.commission_delegates (
  user_id app.doc_id PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('sales_head','business_unit_head','representative')),
  is_active boolean NOT NULL DEFAULT true,
  allowed_modes text[],
  allowed_types text[],
  min_percent numeric(6,4),
  max_percent numeric(6,4),
  max_fixed_egp numeric(12,2),
  can_set_caps boolean,
  can_set_trial boolean,
  can_set_waived boolean,
  max_effective_days_ahead integer,
  note text CHECK (note IS NULL OR length(note) <= 500),
  granted_by app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch BEFORE UPDATE ON app.commission_delegates FOR EACH ROW EXECUTE FUNCTION app.touch();

CREATE TABLE app.commission_delegate_sellers (
  user_id app.doc_id NOT NULL REFERENCES app.commission_delegates(user_id) ON DELETE CASCADE,
  seller_type text NOT NULL CHECK (seller_type IN ('supplier','pharmacy')),
  seller_id text NOT NULL CHECK (length(seller_id) BETWEEN 1 AND 64),
  assigned_by app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, seller_type, seller_id)
);
CREATE INDEX commission_delegate_sellers_seller ON app.commission_delegate_sellers (seller_type, seller_id);

-- ---------------------------------------------------------------- the limits in force for a person
CREATE FUNCTION app.commission_limits(p_user text)
  RETURNS TABLE (role text, allowed_modes text[], allowed_types text[], min_percent numeric, max_percent numeric,
                 max_fixed_egp numeric, can_set_caps boolean, can_set_trial boolean, can_set_waived boolean,
                 max_effective_days_ahead integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.role,
         coalesce(d.allowed_modes, rl.allowed_modes),
         coalesce(d.allowed_types, rl.allowed_types),
         coalesce(d.min_percent, rl.min_percent),
         coalesce(d.max_percent, rl.max_percent),
         coalesce(d.max_fixed_egp, rl.max_fixed_egp),
         coalesce(d.can_set_caps, rl.can_set_caps),
         coalesce(d.can_set_trial, rl.can_set_trial),
         coalesce(d.can_set_waived, rl.can_set_waived),
         coalesce(d.max_effective_days_ahead, rl.max_effective_days_ahead)
    FROM app.commission_delegates d
    JOIN app.commission_role_limits rl ON rl.role = d.role
   WHERE d.user_id = p_user AND d.is_active
$$;

-- The audit row says which kind of caller made the change, so "a representative did this" is visible on the trail.
ALTER TABLE app.commission_rule_audit ADD COLUMN actor_role text;
UPDATE app.commission_rule_audit SET actor_role = 'platform_admin' WHERE actor_role IS NULL;
ALTER TABLE app.commission_rule_audit ADD CONSTRAINT commission_rule_audit_role
  CHECK (actor_role IS NULL OR actor_role IN ('platform_admin','sales_head','business_unit_head','representative'));

-- ---------------------------------------------------------------- the rule setter, now with two kinds of caller
CREATE OR REPLACE FUNCTION app.set_commission_rule(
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
  effective_in timestamptz := coalesce(p_effective_from, now());
  is_admin boolean;
  lim record;
  actor_role text;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  is_admin := app.is_b2b_admin();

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

  IF is_admin THEN
    actor_role := 'platform_admin';
  ELSE
    SELECT * INTO lim FROM app.commission_limits(actor);
    IF lim.role IS NULL THEN
      RAISE EXCEPTION 'Only a platform admin, or someone they have given a commission role, can set a commission rule'
        USING ERRCODE = '42501';
    END IF;
    actor_role := lim.role;
    IF seller_type_in = 'platform' THEN
      RAISE EXCEPTION 'The platform defaults and the master switch are the admin''s alone' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT FROM app.commission_delegate_sellers s
                    WHERE s.user_id = actor AND s.seller_type = seller_type_in AND s.seller_id = seller_id_in) THEN
      RAISE EXCEPTION 'That seller is not assigned to you' USING ERRCODE = '42501';
    END IF;
    IF NOT (mode_in = ANY(lim.allowed_modes)) THEN
      RAISE EXCEPTION 'Your limits do not include the % state', mode_in USING ERRCODE = '42501';
    END IF;
    IF mode_in = 'waived' AND NOT lim.can_set_waived THEN
      RAISE EXCEPTION 'Waiving a fee is not within your limits' USING ERRCODE = '42501';
    END IF;
    IF NOT (p_rule_type = ANY(lim.allowed_types)) THEN
      RAISE EXCEPTION 'Your limits do not include a % rule', p_rule_type USING ERRCODE = '42501';
    END IF;
    IF mode_in = 'custom' AND p_rule_type = 'percentage'
       AND (value_in < lim.min_percent OR value_in > lim.max_percent) THEN
      RAISE EXCEPTION 'Your limit is between % and % percent',
        round(lim.min_percent * 100, 2), round(lim.max_percent * 100, 2) USING ERRCODE = '42501';
    END IF;
    IF mode_in = 'custom' AND p_rule_type = 'fixed'
       AND (lim.max_fixed_egp IS NULL OR value_in > lim.max_fixed_egp) THEN
      RAISE EXCEPTION 'Your limit does not allow a fixed amount that large' USING ERRCODE = '42501';
    END IF;
    IF (min_in IS NOT NULL OR max_in IS NOT NULL) AND NOT lim.can_set_caps THEN
      RAISE EXCEPTION 'Floors and caps are not within your limits' USING ERRCODE = '42501';
    END IF;
    IF (p_trial_starts_at IS NOT NULL OR p_trial_ends_at IS NOT NULL) AND NOT lim.can_set_trial THEN
      RAISE EXCEPTION 'Trial windows are not within your limits' USING ERRCODE = '42501';
    END IF;
    IF effective_in < now() - interval '1 minute' THEN
      RAISE EXCEPTION 'You cannot backdate a rule' USING ERRCODE = '42501';
    END IF;
    IF effective_in > now() + (lim.max_effective_days_ahead || ' days')::interval THEN
      RAISE EXCEPTION 'A rule can start at most % days ahead', lim.max_effective_days_ahead USING ERRCODE = '42501';
    END IF;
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
      p_trial_starts_at, p_trial_ends_at, effective_in,
      nullif(btrim(coalesce(p_note, '')), ''), actor, actor)
  ON CONFLICT (seller_type, seller_id) DO UPDATE SET
    mode = EXCLUDED.mode, rule_type = EXCLUDED.rule_type, value = EXCLUDED.value,
    min_egp = EXCLUDED.min_egp, max_egp = EXCLUDED.max_egp,
    trial_starts_at = EXCLUDED.trial_starts_at, trial_ends_at = EXCLUDED.trial_ends_at,
    effective_from = EXCLUDED.effective_from, note = EXCLUDED.note, updated_by = actor
  RETURNING * INTO after_row;

  IF seller_type_in = 'supplier' THEN
    UPDATE app.supplier_profiles
       SET commission_rate = CASE WHEN after_row.mode = 'custom' AND after_row.rule_type = 'percentage'
                                  THEN least(after_row.value, 0.5)::numeric(5,4) ELSE 0::numeric(5,4) END
     WHERE company_slug = seller_id_in;
  END IF;

  INSERT INTO app.commission_rule_audit (rule_id, seller_type, seller_id, action, before_json, after_json, actor_id, actor_role)
  VALUES (after_row.id, seller_type_in, seller_id_in,
          CASE WHEN before_row.id IS NULL THEN 'create' ELSE 'update' END,
          CASE WHEN before_row.id IS NULL THEN NULL ELSE to_jsonb(before_row) END,
          to_jsonb(after_row), actor, actor_role);

  RETURN after_row;
END $$;

-- ---------------------------------------------------------------- who may read what
ALTER TABLE app.commission_role_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.commission_role_limits FORCE ROW LEVEL SECURITY;
ALTER TABLE app.commission_delegates ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.commission_delegates FORCE ROW LEVEL SECURITY;
ALTER TABLE app.commission_delegate_sellers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.commission_delegate_sellers FORCE ROW LEVEL SECURITY;

CREATE POLICY owner_write ON app.commission_role_limits FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_write ON app.commission_delegates FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_write ON app.commission_delegate_sellers FOR ALL TO app_owner USING (true) WITH CHECK (true);

CREATE POLICY admin_read ON app.commission_role_limits FOR SELECT TO app_api USING (app.is_b2b_admin());
CREATE POLICY admin_write ON app.commission_role_limits FOR ALL TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());
CREATE POLICY admin_read ON app.commission_delegates FOR SELECT TO app_api
  USING (app.is_b2b_admin() OR user_id = app.actor());
CREATE POLICY admin_write ON app.commission_delegates FOR ALL TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());
CREATE POLICY admin_read ON app.commission_delegate_sellers FOR SELECT TO app_api
  USING (app.is_b2b_admin() OR user_id = app.actor());
CREATE POLICY admin_write ON app.commission_delegate_sellers FOR ALL TO app_api
  USING (app.is_b2b_admin()) WITH CHECK (app.is_b2b_admin());

-- A delegate needs to read its own limits and its own assignment; both go through the definer functions above,
-- so the API role gets read on the tables it must show and no write of any kind.
REVOKE ALL ON app.commission_role_limits, app.commission_delegates, app.commission_delegate_sellers FROM PUBLIC;
REVOKE ALL ON FUNCTION app.commission_limits(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.commission_limits(text) TO app_api;
GRANT SELECT ON app.commission_role_limits, app.commission_delegates, app.commission_delegate_sellers TO app_api;
GRANT INSERT (user_id, role, is_active, allowed_modes, allowed_types, min_percent, max_percent, max_fixed_egp,
  can_set_caps, can_set_trial, can_set_waived, max_effective_days_ahead, note, granted_by) ON app.commission_delegates TO app_api;
GRANT UPDATE (role, is_active, allowed_modes, allowed_types, min_percent, max_percent, max_fixed_egp,
  can_set_caps, can_set_trial, can_set_waived, max_effective_days_ahead, note) ON app.commission_delegates TO app_api;
GRANT DELETE ON app.commission_delegates TO app_api;
GRANT INSERT (user_id, seller_type, seller_id, assigned_by) ON app.commission_delegate_sellers TO app_api;
GRANT DELETE ON app.commission_delegate_sellers TO app_api;
GRANT UPDATE (allowed_modes, allowed_types, min_percent, max_percent, max_fixed_egp, can_set_caps, can_set_trial,
  can_set_waived, max_effective_days_ahead) ON app.commission_role_limits TO app_api;

-- Resolving an email to the account to delegate to is an admin action, and app.user_access is self-read only.
CREATE FUNCTION app.find_user_by_email(p_email text)
  RETURNS TABLE (user_id app.doc_id, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.user_id, u.email FROM app.user_access u
   WHERE app.is_b2b_admin() AND lower(u.email) = lower(btrim(coalesce(p_email, '')))
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION app.find_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_user_by_email(text) TO app_api;

RESET ROLE;
COMMIT;
