-- Affiliate / referral program: who referred whom, what that earned, and what has been paid.
--
-- It earns on money MedS Hub actually collected, never on an invoice and never on a signup:
--   supplier  share of the commission recorded on that supplier's orders, for a fixed number of months
--   employer  share of the jobs placement fee (15% of the first month salary) when the fee is collected
--   pharmacy  no cash: pharmacies are free, so a pharmacy referral is recognised and pays nothing
--
-- The commission engine is not touched. This module reads app.supplier_orders.commission_egp, which the
-- existing trigger stamped when the order was recorded, and it never recomputes a rate.
--
-- The program ships OFF: while affiliate_settings.program_enabled is false, nothing is attributed and nothing
-- accrues. The rates and windows are settings rows, so switching the program on is one edit, not a deploy.
BEGIN;
SET LOCAL ROLE app_owner;

-- ---------------------------------------------------------------- settings: exactly one row
CREATE TABLE app.affiliate_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  program_enabled boolean NOT NULL DEFAULT false,
  supplier_rate numeric(5,4) NOT NULL DEFAULT 0.2000 CHECK (supplier_rate >= 0 AND supplier_rate <= 0.5),
  employer_rate numeric(5,4) NOT NULL DEFAULT 0.2500 CHECK (employer_rate >= 0 AND employer_rate <= 0.5),
  supplier_months smallint NOT NULL DEFAULT 12 CHECK (supplier_months BETWEEN 1 AND 60),
  supplier_cap_egp numeric(12,2) NOT NULL DEFAULT 5000 CHECK (supplier_cap_egp >= 0),
  employer_cap_egp numeric(12,2) NOT NULL DEFAULT 1000 CHECK (employer_cap_egp >= 0),
  employer_months smallint NOT NULL DEFAULT 12 CHECK (employer_months BETWEEN 1 AND 60),
  attribution_days_supplier smallint NOT NULL DEFAULT 90 CHECK (attribution_days_supplier BETWEEN 1 AND 365),
  attribution_days_employer smallint NOT NULL DEFAULT 180 CHECK (attribution_days_employer BETWEEN 1 AND 365),
  hold_days smallint NOT NULL DEFAULT 30 CHECK (hold_days BETWEEN 0 AND 180),
  min_payout_egp numeric(12,2) NOT NULL DEFAULT 500 CHECK (min_payout_egp >= 0),
  activation_bonus_egp numeric(12,2) NOT NULL DEFAULT 0 CHECK (activation_bonus_egp >= 0),
  activation_min_order_egp numeric(12,2) NOT NULL DEFAULT 2000 CHECK (activation_min_order_egp >= 0),
  review_threshold_egp numeric(12,2) NOT NULL DEFAULT 10000 CHECK (review_threshold_egp >= 0),
  review_referrals_per_month smallint NOT NULL DEFAULT 3 CHECK (review_referrals_per_month BETWEEN 1 AND 100),
  note text CHECK (note IS NULL OR length(note) <= 500),
  updated_by app.doc_id,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app.affiliate_settings (id) VALUES (true);

-- ---------------------------------------------------------------- the affiliates
CREATE TABLE app.affiliate_partners (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  user_id app.doc_id NOT NULL UNIQUE,
  kind text NOT NULL DEFAULT 'person' CHECK (kind IN ('person','company')),
  company_slug text REFERENCES app.supplier_profiles(company_slug),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{4,16}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','banned')),
  payout_method text CHECK (payout_method IS NULL OR length(payout_method) <= 40),
  payout_reference text CHECK (payout_reference IS NULL OR length(payout_reference) <= 120),
  note text CHECK (note IS NULL OR length(note) <= 500),
  joined_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_partners_company_shape CHECK (kind <> 'company' OR company_slug IS NOT NULL)
);
CREATE TRIGGER touch BEFORE UPDATE ON app.affiliate_partners FOR EACH ROW EXECUTE FUNCTION app.touch();

-- Who referred which company. One live claim per company: a second claim is stored as 'conflict' and pays nothing
-- until the owner decides.
CREATE TABLE app.affiliate_referrals (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  partner_id app.doc_id NOT NULL REFERENCES app.affiliate_partners(id) ON DELETE RESTRICT,
  subject_type text NOT NULL CHECK (subject_type IN ('supplier','employer','pharmacy')),
  subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 120),
  subject_name text CHECK (subject_name IS NULL OR length(subject_name) <= 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','qualified','rejected','expired','conflict')),
  source text NOT NULL DEFAULT 'link' CHECK (source IN ('link','code','manual')),
  code_used text CHECK (code_used IS NULL OR length(code_used) <= 16),
  attributed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  first_collected_at timestamptz,
  decided_by app.doc_id,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_referrals_window CHECK (expires_at > attributed_at)
);
CREATE TRIGGER touch BEFORE UPDATE ON app.affiliate_referrals FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE UNIQUE INDEX affiliate_referrals_one_live ON app.affiliate_referrals (subject_type, lower(subject_id))
  WHERE status IN ('pending','qualified');
CREATE INDEX affiliate_referrals_partner ON app.affiliate_referrals (partner_id, attributed_at DESC);
CREATE INDEX affiliate_referrals_subject ON app.affiliate_referrals (subject_type, lower(subject_id));

-- Money the platform actually received. Nothing accrues from an invoice.
CREATE TABLE app.affiliate_collections (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  source_type text NOT NULL CHECK (source_type IN ('supplier_order','employer_hire')),
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 120),
  subject_type text NOT NULL CHECK (subject_type IN ('supplier','employer')),
  subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 120),
  base_egp numeric(12,2) NOT NULL CHECK (base_egp >= 0),
  commission_egp numeric(12,2) NOT NULL CHECK (commission_egp >= 0),
  collected_at timestamptz NOT NULL DEFAULT now(),
  recorded_by app.doc_id,
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_collections_once UNIQUE (source_type, source_id)
);

-- The ledger. Every row says what it was computed from, so a balance can be rebuilt and argued with.
CREATE TABLE app.affiliate_earnings (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  partner_id app.doc_id NOT NULL REFERENCES app.affiliate_partners(id) ON DELETE RESTRICT,
  referral_id app.doc_id REFERENCES app.affiliate_referrals(id) ON DELETE RESTRICT,
  collection_id app.doc_id NOT NULL REFERENCES app.affiliate_collections(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'commission_share' CHECK (kind IN ('commission_share','activation_bonus','clawback')),
  basis_egp numeric(12,2) NOT NULL CHECK (basis_egp >= 0),
  rate numeric(5,4) CHECK (rate IS NULL OR (rate >= 0 AND rate <= 0.5)),
  -- A clawback is the one negative row: it takes back money already paid, and it nets off the next payout.
  amount_egp numeric(12,2) NOT NULL CHECK ((kind = 'clawback' AND amount_egp <= 0) OR (kind <> 'clawback' AND amount_egp >= 0)),
  status text NOT NULL DEFAULT 'accrued' CHECK (status IN ('accrued','payable','paid','reversed')),
  hold_until timestamptz NOT NULL,
  payout_id app.doc_id,
  -- A clawback names the paid earning it takes back, so two paid earnings on one collection cannot collide.
  clawback_of app.doc_id REFERENCES app.affiliate_earnings(id) ON DELETE RESTRICT,
  reversed_at timestamptz,
  reversal_reason text CHECK (reversal_reason IS NULL OR length(reversal_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_earnings_clawback_shape CHECK ((kind = 'clawback') = (clawback_of IS NOT NULL)),
  CONSTRAINT affiliate_earnings_paid_shape CHECK (status <> 'paid' OR payout_id IS NOT NULL),
  CONSTRAINT affiliate_earnings_reversed_shape CHECK (status <> 'reversed' OR reversed_at IS NOT NULL)
);
CREATE TRIGGER touch BEFORE UPDATE ON app.affiliate_earnings FOR EACH ROW EXECUTE FUNCTION app.touch();
CREATE INDEX affiliate_earnings_partner ON app.affiliate_earnings (partner_id, created_at DESC);
-- One earning per partner per kind per collection, clawbacks aside: a clawback is keyed on the earning it takes
-- back, so a collection that paid both a commission share and an activation bonus gets one clawback per earning
-- instead of colliding on (collection_id, partner_id, kind) and rolling the whole reversal back.
CREATE UNIQUE INDEX affiliate_earnings_once ON app.affiliate_earnings (collection_id, partner_id, kind)
  WHERE kind <> 'clawback';
CREATE UNIQUE INDEX affiliate_earnings_one_clawback ON app.affiliate_earnings (clawback_of) WHERE clawback_of IS NOT NULL;

CREATE TABLE app.affiliate_payouts (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  partner_id app.doc_id NOT NULL REFERENCES app.affiliate_partners(id) ON DELETE RESTRICT,
  amount_egp numeric(12,2) NOT NULL CHECK (amount_egp > 0),
  method text NOT NULL CHECK (length(method) BETWEEN 1 AND 40),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 120),
  paid_at timestamptz NOT NULL DEFAULT now(),
  recorded_by app.doc_id,
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX affiliate_payouts_partner ON app.affiliate_payouts (partner_id, paid_at DESC);
-- The ledger points at the payout that settled it; the payout table is created after the ledger, so the
-- foreign key is added here rather than inline.
ALTER TABLE app.affiliate_earnings ADD CONSTRAINT affiliate_earnings_payout_fk
  FOREIGN KEY (payout_id) REFERENCES app.affiliate_payouts(id) ON DELETE RESTRICT;

CREATE TABLE app.affiliate_audit (
  id app.doc_id PRIMARY KEY DEFAULT app.new_id(),
  entity text NOT NULL CHECK (length(entity) <= 40),
  entity_id text CHECK (entity_id IS NULL OR length(entity_id) <= 64),
  action text NOT NULL CHECK (length(action) <= 40),
  before_json jsonb,
  after_json jsonb,
  actor_id app.doc_id,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX affiliate_audit_recent ON app.affiliate_audit (created_at DESC);

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app.affiliate_settings_row() RETURNS app.affiliate_settings
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.affiliate_settings WHERE id
$$;

-- Six characters, unambiguous alphabet (no 0/O, 1/I), checked for collisions by the unique constraint.
CREATE FUNCTION app.affiliate_new_code() RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; candidate text; i int;
BEGIN
  FOR attempt IN 1..20 LOOP
    candidate := '';
    FOR i IN 1..6 LOOP
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    END LOOP;
    IF NOT EXISTS (SELECT FROM app.affiliate_partners p WHERE p.code = candidate) THEN
      RETURN candidate;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'Could not allocate a referral code' USING ERRCODE = '55000';
END $$;

-- What this affiliate has earned, what is payable now, and what has been paid.
CREATE FUNCTION app.affiliate_balance(p_partner app.doc_id)
  RETURNS TABLE (accrued_egp numeric, payable_egp numeric, paid_egp numeric, reversed_egp numeric)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT
    coalesce(sum(e.amount_egp) FILTER (WHERE e.status = 'accrued'), 0),
    coalesce(sum(e.amount_egp) FILTER (WHERE e.status = 'accrued' AND e.hold_until <= now()), 0),
    -- Money that was paid and then clawed back is not "paid" any more: the clawback row carries the debt.
    coalesce(sum(e.amount_egp) FILTER (WHERE e.status = 'paid' AND e.reversed_at IS NULL), 0),
    coalesce(sum(e.amount_egp) FILTER (WHERE e.status = 'reversed'), 0)
  FROM app.affiliate_earnings e
  WHERE e.partner_id = p_partner
    -- A definer function is not a way around the ledger's own privacy: you see your balance, or you are staff.
    AND (app.is_b2b_admin()
         OR EXISTS (SELECT FROM app.affiliate_partners p WHERE p.id = p_partner AND p.user_id = app.actor()))
$$;

-- ---------------------------------------------------------------- joining
-- Any signed-in user can join and get a code. A company can join only through a verified representative of it.
CREATE FUNCTION app.affiliate_join(p_kind text DEFAULT 'person', p_company_slug text DEFAULT NULL)
  RETURNS app.affiliate_partners
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  kind_in text := btrim(coalesce(p_kind, 'person'));
  slug_in text := nullif(btrim(coalesce(p_company_slug, '')), '');
  row app.affiliate_partners%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF kind_in NOT IN ('person','company') THEN
    RAISE EXCEPTION 'kind must be person or company' USING ERRCODE = '22023';
  END IF;
  IF kind_in = 'company' THEN
    IF slug_in IS NULL THEN
      RAISE EXCEPTION 'A company affiliate must name its company' USING ERRCODE = '22023';
    END IF;
    IF NOT app.is_supplier_rep(slug_in) THEN
      RAISE EXCEPTION 'Only a verified representative of that company can enrol it' USING ERRCODE = '42501';
    END IF;
  ELSE
    slug_in := NULL;
  END IF;

  INSERT INTO app.affiliate_partners (user_id, kind, company_slug, code)
  VALUES (actor, kind_in, slug_in, app.affiliate_new_code())
  ON CONFLICT (user_id) DO NOTHING
  RETURNING * INTO row;

  IF row.id IS NULL THEN
    SELECT * INTO row FROM app.affiliate_partners p WHERE p.user_id = actor;
  ELSE
    INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
    VALUES ('partner', row.id, 'join', to_jsonb(row), actor);
  END IF;
  RETURN row;
END $$;

-- ---------------------------------------------------------------- attribution
-- Binds a company to the owner of a code. Refuses a self-referral, a company that already existed, and a code
-- that is not active. A second claim on the same company is stored as a conflict for the owner to decide.
CREATE FUNCTION app.affiliate_attribute(p_code text, p_subject_type text, p_subject_id text,
                                        p_subject_name text DEFAULT NULL, p_source text DEFAULT 'link')
  RETURNS app.affiliate_referrals
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  settings app.affiliate_settings%ROWTYPE := app.affiliate_settings_row();
  code_in text := upper(btrim(coalesce(p_code, '')));
  subject_type_in text := btrim(coalesce(p_subject_type, ''));
  subject_id_in text := btrim(coalesce(p_subject_id, ''));
  source_in text := CASE WHEN p_source IN ('link','code','manual') THEN p_source ELSE 'link' END;
  partner app.affiliate_partners%ROWTYPE;
  row app.affiliate_referrals%ROWTYPE;
  days int;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF NOT settings.program_enabled THEN
    RAISE EXCEPTION 'The referral program is not running' USING ERRCODE = '22023';
  END IF;
  IF subject_type_in NOT IN ('supplier','employer','pharmacy') THEN
    RAISE EXCEPTION 'subject_type must be supplier, employer or pharmacy' USING ERRCODE = '22023';
  END IF;
  IF subject_id_in = '' OR length(subject_id_in) > 120 THEN
    RAISE EXCEPTION 'A company must be named' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO partner FROM app.affiliate_partners p WHERE p.code = code_in;
  IF partner.id IS NULL THEN
    RAISE EXCEPTION 'Unknown referral code' USING ERRCODE = '22023';
  END IF;
  IF partner.status <> 'active' THEN
    RAISE EXCEPTION 'That referral code is not active' USING ERRCODE = '22023';
  END IF;

  -- Attribution belongs to the referred company's own action, not to anyone typing a code. The caller has to be
  -- able to act for that company, and the affiliate has to be someone else entirely.
  IF subject_type_in = 'supplier' THEN
    IF NOT EXISTS (SELECT FROM app.supplier_profiles s WHERE s.company_slug = subject_id_in) THEN
      RAISE EXCEPTION 'No such supplier: %', subject_id_in USING ERRCODE = '22023';
    END IF;
    IF NOT (app.is_supplier_rep(subject_id_in) OR (app.is_b2b_admin() AND source_in = 'manual')) THEN
      RAISE EXCEPTION 'Only a representative of that company can claim it' USING ERRCODE = '42501';
    END IF;
    -- The self-referral test follows the affiliate, not whoever submits the claim: a friend submitting the
    -- affiliate's code for the affiliate's own company is the same self-referral.
    IF partner.kind = 'company' AND partner.company_slug = subject_id_in THEN
      RAISE EXCEPTION 'A company cannot refer itself' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT FROM app.supplier_representatives r
                WHERE r.company_slug = subject_id_in AND r.user_id = partner.user_id
                  AND r.status IN ('verified','pending')) THEN
      RAISE EXCEPTION 'The affiliate already works for that company' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT FROM app.supplier_orders o WHERE o.company_slug = subject_id_in AND o.status <> 'cancelled') THEN
      RAISE EXCEPTION 'That supplier was already ordering before this referral' USING ERRCODE = '22023';
    END IF;
  ELSIF subject_type_in = 'pharmacy' THEN
    IF NOT EXISTS (SELECT FROM app.pharmacies p WHERE p.id = subject_id_in) THEN
      RAISE EXCEPTION 'No such pharmacy: %', subject_id_in USING ERRCODE = '22023';
    END IF;
    IF NOT (app.is_pharmacy_member(subject_id_in) OR (app.is_b2b_admin() AND source_in = 'manual')) THEN
      RAISE EXCEPTION 'Only a member of that pharmacy can claim it' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT FROM app.pharmacy_members m
                WHERE m.pharmacy_id = subject_id_in AND m.user_id = partner.user_id AND m.status = 'confirmed') THEN
      RAISE EXCEPTION 'The affiliate already works for that pharmacy' USING ERRCODE = '22023';
    END IF;
  ELSE
    -- An employer referral points at a real employer company the platform already knows, claimed by one of its
    -- own members, and never by the affiliate. There is no free-text path: without a company row this refuses.
    IF subject_id_in !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'An employer referral needs an employer company id' USING ERRCODE = '22023';
    END IF;
    IF NOT core.company_exists(subject_id_in::uuid) THEN
      RAISE EXCEPTION 'No such employer company: %', subject_id_in USING ERRCODE = '22023';
    END IF;
    IF NOT (core.subject_is_member(actor, subject_id_in::uuid) OR (app.is_b2b_admin() AND source_in = 'manual')) THEN
      RAISE EXCEPTION 'Only a member of that employer can claim it' USING ERRCODE = '42501';
    END IF;
    IF core.subject_is_member(partner.user_id, subject_id_in::uuid) THEN
      RAISE EXCEPTION 'The affiliate already works for that employer' USING ERRCODE = '22023';
    END IF;
  END IF;

  days := CASE WHEN subject_type_in = 'employer' THEN settings.attribution_days_employer
               ELSE settings.attribution_days_supplier END;

  BEGIN
    INSERT INTO app.affiliate_referrals (partner_id, subject_type, subject_id, subject_name, source, code_used,
        attributed_at, expires_at)
    VALUES (partner.id, subject_type_in, subject_id_in, nullif(btrim(coalesce(p_subject_name, '')), ''),
        source_in, code_in, now(), now() + make_interval(days => days))
    RETURNING * INTO row;
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO app.affiliate_referrals (partner_id, subject_type, subject_id, subject_name, source, code_used,
        status, attributed_at, expires_at)
    VALUES (partner.id, subject_type_in, subject_id_in, nullif(btrim(coalesce(p_subject_name, '')), ''),
        source_in, code_in, 'conflict', now(), now() + make_interval(days => days))
    RETURNING * INTO row;
  END;

  INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
  VALUES ('referral', row.id, 'attribute', to_jsonb(row), actor);
  RETURN row;
END $$;

-- ---------------------------------------------------------------- collecting: the only thing that creates money
-- Records that MedS Hub received a commission. A supplier order is read from the order itself, so the amount can
-- never be typed wrong; an employer hire fee is typed because nothing records it yet.
CREATE FUNCTION app.affiliate_record_collection(
  p_source_type text, p_source_id text, p_subject_type text DEFAULT 'supplier', p_subject_id text DEFAULT NULL,
  p_base_egp numeric DEFAULT NULL, p_commission_egp numeric DEFAULT NULL,
  p_collected_at timestamptz DEFAULT NULL, p_note text DEFAULT NULL)
  RETURNS app.affiliate_collections
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  settings app.affiliate_settings%ROWTYPE := app.affiliate_settings_row();
  source_type_in text := btrim(coalesce(p_source_type, ''));
  source_id_in text := btrim(coalesce(p_source_id, ''));
  subject_type_in text := btrim(coalesce(p_subject_type, ''));
  subject_id_in text := nullif(btrim(coalesce(p_subject_id, '')), '');
  base numeric := p_base_egp;
  commission numeric := p_commission_egp;
  collected timestamptz := coalesce(p_collected_at, now());
  collection app.affiliate_collections%ROWTYPE;
  referral app.affiliate_referrals%ROWTYPE;
  partner app.affiliate_partners%ROWTYPE;
  order_row app.supplier_orders%ROWTYPE;
  months int;
  window_end timestamptz;
  rate numeric;
  cap numeric;
  used numeric;
  amount numeric;
  first_for_referral boolean;
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can record a collection' USING ERRCODE = '42501';
  END IF;
  IF source_id_in = '' OR length(source_id_in) > 120 THEN
    RAISE EXCEPTION 'A collection needs the transaction it came from' USING ERRCODE = '22023';
  END IF;
  -- A backdated collection is a record of money that arrived earlier, not a way to walk past the refund hold.
  IF collected > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'A collection cannot be dated in the future' USING ERRCODE = '22023';
  END IF;

  IF source_type_in = 'supplier_order' THEN
    SELECT * INTO order_row FROM app.supplier_orders o WHERE o.id = source_id_in;
    IF order_row.id IS NULL THEN
      RAISE EXCEPTION 'No such order: %', source_id_in USING ERRCODE = '22023';
    END IF;
    IF order_row.status <> 'delivered' THEN
      RAISE EXCEPTION 'Only a delivered order can be collected (order is %)', order_row.status USING ERRCODE = '22023';
    END IF;
    IF collected < order_row.created_at - interval '5 minutes' THEN
      RAISE EXCEPTION 'A collection cannot predate the order it came from' USING ERRCODE = '22023';
    END IF;
    subject_type_in := 'supplier';
    subject_id_in := order_row.company_slug;
    base := order_row.subtotal_egp;
    commission := order_row.commission_egp;
  ELSIF source_type_in = 'employer_hire' THEN
    IF subject_type_in <> 'employer' OR subject_id_in IS NULL THEN
      RAISE EXCEPTION 'An employer hire fee needs the employer' USING ERRCODE = '22023';
    END IF;
    IF base IS NULL OR base <= 0 OR commission IS NULL OR commission <= 0 THEN
      RAISE EXCEPTION 'An employer hire fee needs the first month salary and the fee received' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'source_type must be supplier_order or employer_hire' USING ERRCODE = '22023';
  END IF;

  INSERT INTO app.affiliate_collections (source_type, source_id, subject_type, subject_id, base_egp, commission_egp,
      collected_at, recorded_by, note)
  VALUES (source_type_in, source_id_in, subject_type_in, subject_id_in, base, commission, collected,
      actor, nullif(btrim(coalesce(p_note, '')), ''))
  RETURNING * INTO collection;

  -- Paused means paused: the money is recorded, but nothing accrues until the program runs again.
  IF NOT settings.program_enabled THEN
    INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
    VALUES ('collection', collection.id, 'record_while_paused', to_jsonb(collection), actor);
    RETURN collection;
  END IF;

  SELECT * INTO referral FROM app.affiliate_referrals r
   WHERE r.subject_type = subject_type_in AND lower(r.subject_id) = lower(subject_id_in)
     AND r.status IN ('pending','qualified')
   ORDER BY r.attributed_at LIMIT 1;

  IF referral.id IS NULL THEN
    RETURN collection;
  END IF;

  IF referral.status = 'pending' THEN
    IF now() > referral.expires_at THEN
      UPDATE app.affiliate_referrals SET status = 'expired' WHERE id = referral.id;
      RETURN collection;
    END IF;
    UPDATE app.affiliate_referrals SET status = 'qualified', first_collected_at = collected WHERE id = referral.id;
    referral.status := 'qualified';
  END IF;

  SELECT * INTO partner FROM app.affiliate_partners p WHERE p.id = referral.partner_id;
  IF partner.status <> 'active' THEN
    RETURN collection;
  END IF;

  months := CASE WHEN subject_type_in = 'employer' THEN settings.employer_months ELSE settings.supplier_months END;
  window_end := referral.attributed_at + make_interval(months => months);
  IF collected > window_end THEN
    RETURN collection;
  END IF;

  rate := CASE WHEN subject_type_in = 'employer' THEN settings.employer_rate ELSE settings.supplier_rate END;
  cap := CASE WHEN subject_type_in = 'employer' THEN settings.employer_cap_egp ELSE settings.supplier_cap_egp END;
  amount := round(commission * rate, 2);

  IF subject_type_in = 'employer' THEN
    amount := least(amount, cap);
  ELSE
    SELECT coalesce(sum(e.amount_egp), 0) INTO used FROM app.affiliate_earnings e
     WHERE e.referral_id = referral.id AND e.kind = 'commission_share' AND e.status <> 'reversed';
    amount := least(amount, greatest(cap - used, 0));
  END IF;

  SELECT NOT EXISTS (SELECT FROM app.affiliate_earnings e WHERE e.referral_id = referral.id)
    INTO first_for_referral;

  IF amount > 0 THEN
    INSERT INTO app.affiliate_earnings (partner_id, referral_id, collection_id, kind, basis_egp, rate, amount_egp,
        status, hold_until)
    VALUES (partner.id, referral.id, collection.id, 'commission_share', commission, rate, amount,
        'accrued', greatest(collected, now()) + make_interval(days => settings.hold_days));
  END IF;

  -- Optional activation bonus: once per referred supplier, on its first collected order of a real size.
  IF subject_type_in = 'supplier' AND settings.activation_bonus_egp > 0 AND first_for_referral
     AND base >= settings.activation_min_order_egp THEN
    INSERT INTO app.affiliate_earnings (partner_id, referral_id, collection_id, kind, basis_egp, rate, amount_egp,
        status, hold_until)
    VALUES (partner.id, referral.id, collection.id, 'activation_bonus', base, NULL, settings.activation_bonus_egp,
        'accrued', greatest(collected, now()) + make_interval(days => settings.hold_days))
    ON CONFLICT (collection_id, partner_id, kind) WHERE kind <> 'clawback' DO NOTHING;
  END IF;

  UPDATE app.affiliate_referrals SET first_collected_at = coalesce(first_collected_at, collected) WHERE id = referral.id;

  INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
  VALUES ('collection', collection.id, 'record', to_jsonb(collection), actor);
  RETURN collection;
END $$;

-- ---------------------------------------------------------------- paying
-- Pays only money that has cleared its hold, only in whole accruals, and records the reference the owner paid with.
-- The rows it settles are locked, so two payments racing each other cannot spend the same accrual twice.
CREATE FUNCTION app.affiliate_pay(p_partner app.doc_id, p_amount numeric, p_method text, p_reference text,
                                  p_note text DEFAULT NULL, p_override_review boolean DEFAULT false,
                                  p_override_reason text DEFAULT NULL)
  RETURNS app.affiliate_payouts
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  settings app.affiliate_settings%ROWTYPE := app.affiliate_settings_row();
  method_in text := btrim(coalesce(p_method, ''));
  reference_in text := btrim(coalesce(p_reference, ''));
  payable_total numeric;
  remaining numeric := p_amount;
  ids app.doc_id[] := '{}';
  earn record;
  payout app.affiliate_payouts%ROWTYPE;
  recent_referrals int;
  bad_referral text;
  override_reason_in text;
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can pay an affiliate' USING ERRCODE = '42501';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'A payout must be more than zero' USING ERRCODE = '22023';
  END IF;
  IF method_in = '' OR reference_in = '' THEN
    RAISE EXCEPTION 'A payout needs a method and a reference' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM app.affiliate_partners p WHERE p.id = p_partner) THEN
    RAISE EXCEPTION 'No such affiliate' USING ERRCODE = '22023';
  END IF;

  -- Lock everything this payment could spend, then read the balance from the locked rows.
  PERFORM 1 FROM app.affiliate_earnings e
   WHERE e.partner_id = p_partner AND e.status = 'accrued' AND e.hold_until <= now()
   FOR UPDATE;
  SELECT coalesce(sum(e.amount_egp), 0) INTO payable_total FROM app.affiliate_earnings e
   WHERE e.partner_id = p_partner AND e.status = 'accrued' AND e.hold_until <= now();

  IF p_amount > payable_total THEN
    RAISE EXCEPTION 'That is more than the payable balance (% EGP)', payable_total USING ERRCODE = '22023';
  END IF;
  -- Below the minimum the balance carries over; it is never paid in pieces.
  IF p_amount < settings.min_payout_egp THEN
    RAISE EXCEPTION 'The minimum payout is % EGP', settings.min_payout_egp USING ERRCODE = '22023';
  END IF;

  -- The review threshold does something: a big balance, or a burst of referrals, needs a second look.
  SELECT count(*)::int INTO recent_referrals FROM app.affiliate_referrals r
   WHERE r.partner_id = p_partner AND r.attributed_at >= now() - interval '30 days';
  IF NOT coalesce(p_override_review, false)
     AND (payable_total >= settings.review_threshold_egp OR recent_referrals > settings.review_referrals_per_month) THEN
    RAISE EXCEPTION 'This payout needs review first (% EGP payable, % referrals in 30 days)', payable_total, recent_referrals
      USING ERRCODE = '22023';
  END IF;
  -- An override is a decision someone makes on the record, so it needs a reason with it. The payout note counts
  -- as one, so a caller that already explained itself is not asked twice.
  override_reason_in := coalesce(nullif(btrim(coalesce(p_override_reason, '')), ''),
                                 nullif(btrim(coalesce(p_note, '')), ''));
  IF coalesce(p_override_review, false) AND override_reason_in IS NULL THEN
    RAISE EXCEPTION 'A review override needs a reason' USING ERRCODE = '22023';
  END IF;

  -- The self-referral rule is checked again here: an attribution that slipped through never becomes money.
  SELECT r.subject_id INTO bad_referral
    FROM app.affiliate_earnings e
    JOIN app.affiliate_referrals r ON r.id = e.referral_id
    JOIN app.affiliate_partners p ON p.id = e.partner_id
   WHERE e.partner_id = p_partner AND e.status = 'accrued' AND e.hold_until <= now()
     AND ((r.subject_type = 'supplier' AND (
             (p.kind = 'company' AND p.company_slug = r.subject_id)
             OR EXISTS (SELECT FROM app.supplier_representatives sr
                         WHERE sr.company_slug = r.subject_id AND sr.user_id = p.user_id AND sr.status IN ('verified','pending'))))
          OR (r.subject_type = 'pharmacy' AND EXISTS (SELECT FROM app.pharmacy_members pm
                         WHERE pm.pharmacy_id = r.subject_id AND pm.user_id = p.user_id AND pm.status = 'confirmed')))
   LIMIT 1;
  IF bad_referral IS NULL THEN
    SELECT r.subject_id INTO bad_referral
      FROM app.affiliate_earnings e
      JOIN app.affiliate_referrals r ON r.id = e.referral_id
      JOIN app.affiliate_partners p ON p.id = e.partner_id
     WHERE e.partner_id = p_partner AND e.status = 'accrued' AND e.hold_until <= now()
       AND r.subject_type = 'employer'
       AND core.subject_is_member(p.user_id, r.subject_id::uuid)
     LIMIT 1;
  END IF;
  IF bad_referral IS NOT NULL THEN
    RAISE EXCEPTION 'Referral % is a self-referral; void it before paying', bad_referral USING ERRCODE = '22023';
  END IF;

  FOR earn IN SELECT e.id, e.amount_egp FROM app.affiliate_earnings e
            WHERE e.partner_id = p_partner AND e.status = 'accrued' AND e.hold_until <= now()
            ORDER BY (e.amount_egp < 0) DESC, e.created_at, e.id LOOP
    IF earn.amount_egp < 0 THEN
      -- A clawback is always settled with the next payment.
      ids := ids || earn.id;
      remaining := remaining - earn.amount_egp;
      CONTINUE;
    END IF;
    EXIT WHEN remaining < earn.amount_egp;
    ids := ids || earn.id;
    remaining := remaining - earn.amount_egp;
  END LOOP;
  IF remaining <> 0 THEN
    RAISE EXCEPTION 'A payout must cover whole accruals; % EGP of it matches nothing', remaining USING ERRCODE = '22023';
  END IF;

  INSERT INTO app.affiliate_payouts (partner_id, amount_egp, method, reference, paid_at, recorded_by, note)
  VALUES (p_partner, p_amount, method_in, reference_in, now(), actor, nullif(btrim(coalesce(p_note, '')), ''))
  RETURNING * INTO payout;

  UPDATE app.affiliate_earnings SET status = 'paid', payout_id = payout.id
   WHERE id = ANY(ids) AND status = 'accrued';
  IF (SELECT count(*) FROM app.affiliate_earnings e WHERE e.id = ANY(ids) AND e.status = 'paid' AND e.payout_id = payout.id)
     <> coalesce(array_length(ids, 1), 0) THEN
    RAISE EXCEPTION 'Another payment settled these accruals first' USING ERRCODE = '40001';
  END IF;

  INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
  VALUES ('payout', payout.id, 'pay',
          to_jsonb(payout) || jsonb_build_object('review_override', coalesce(p_override_review, false),
                                                 'override_reason', override_reason_in),
          actor);
  RETURN payout;
END $$;

-- Undo a collection that was refunded. Money already paid is taken back as a clawback row, which nets off the
-- next payout: refusing the reversal and keeping the money is not an option.
CREATE FUNCTION app.affiliate_reverse_collection(p_collection app.doc_id, p_reason text)
  RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  n int := 0;
  earn record;
  collection app.affiliate_collections%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can reverse a collection' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(coalesce(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'A reversal needs a reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO collection FROM app.affiliate_collections c WHERE c.id = p_collection;
  IF collection.id IS NULL THEN
    RAISE EXCEPTION 'No such collection' USING ERRCODE = '22023';
  END IF;

  FOR earn IN SELECT e.* FROM app.affiliate_earnings e
            WHERE e.collection_id = p_collection AND e.status IN ('accrued','paid') FOR UPDATE LOOP
    IF earn.status = 'accrued' THEN
      UPDATE app.affiliate_earnings SET status = 'reversed', reversed_at = now(), reversal_reason = p_reason
       WHERE id = earn.id;
    ELSE
      -- Already paid: keep the row as paid, and take the money back out of the next payout.
      UPDATE app.affiliate_earnings SET reversed_at = now(), reversal_reason = p_reason WHERE id = earn.id;
      INSERT INTO app.affiliate_earnings (partner_id, referral_id, collection_id, kind, basis_egp, rate, amount_egp,
          status, hold_until, clawback_of)
      VALUES (earn.partner_id, earn.referral_id, p_collection, 'clawback', earn.basis_egp, NULL, -earn.amount_egp, 'accrued', now(), earn.id)
      ON CONFLICT (clawback_of) WHERE clawback_of IS NOT NULL DO NOTHING;
    END IF;
    n := n + 1;
  END LOOP;

  INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
  VALUES ('collection', p_collection, 'reverse', jsonb_build_object('reason', p_reason, 'rows', n), actor);
  RETURN n;
END $$;

-- ---------------------------------------------------------------- the owner's decisions
-- The owner can approve, reject, or void a referral that has already earned: voiding takes its unpaid earnings
-- back and claws back anything already paid.
CREATE FUNCTION app.affiliate_decide(p_referral app.doc_id, p_decision text, p_note text DEFAULT NULL)
  RETURNS app.affiliate_referrals
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  decision text := btrim(coalesce(p_decision, ''));
  row app.affiliate_referrals%ROWTYPE;
  earn record;
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can decide a referral' USING ERRCODE = '42501';
  END IF;
  IF decision NOT IN ('qualified','rejected') THEN
    RAISE EXCEPTION 'A decision is qualified or rejected' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO row FROM app.affiliate_referrals r WHERE r.id = p_referral FOR UPDATE;
  IF row.id IS NULL THEN
    RAISE EXCEPTION 'No such referral' USING ERRCODE = '22023';
  END IF;
  IF row.status = 'rejected' THEN
    RAISE EXCEPTION 'That referral is already rejected' USING ERRCODE = '22023';
  END IF;
  IF decision = 'qualified' AND row.status NOT IN ('pending','conflict') THEN
    RAISE EXCEPTION 'That referral is already %', row.status USING ERRCODE = '22023';
  END IF;
  IF decision = 'qualified' AND EXISTS (
      SELECT FROM app.affiliate_referrals r WHERE r.id <> row.id AND r.subject_type = row.subject_type
        AND lower(r.subject_id) = lower(row.subject_id) AND r.status IN ('pending','qualified')) THEN
    RAISE EXCEPTION 'Another claim on this company is already live; reject it first' USING ERRCODE = '22023';
  END IF;

  IF decision = 'rejected' THEN
    -- Voiding takes the money with it: unpaid accruals are reversed, paid ones become clawbacks.
    FOR earn IN SELECT e.* FROM app.affiliate_earnings e
              WHERE e.referral_id = row.id AND e.status IN ('accrued','paid') AND e.kind <> 'clawback' FOR UPDATE LOOP
      IF earn.status = 'accrued' THEN
        UPDATE app.affiliate_earnings SET status = 'reversed', reversed_at = now(),
          reversal_reason = 'referral voided: ' || coalesce(nullif(btrim(coalesce(p_note,'')), ''), 'no reason given')
         WHERE id = earn.id;
      ELSE
        INSERT INTO app.affiliate_earnings (partner_id, referral_id, collection_id, kind, basis_egp, rate, amount_egp,
            status, hold_until, clawback_of)
        VALUES (earn.partner_id, earn.referral_id, earn.collection_id, 'clawback', earn.basis_egp, NULL, -earn.amount_egp, 'accrued', now(), earn.id)
        ON CONFLICT (clawback_of) WHERE clawback_of IS NOT NULL DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  UPDATE app.affiliate_referrals
     SET status = decision, decided_by = actor, decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   WHERE id = row.id RETURNING * INTO row;

  INSERT INTO app.affiliate_audit (entity, entity_id, action, after_json, actor_id)
  VALUES ('referral', row.id, 'decide', to_jsonb(row), actor);
  RETURN row;
END $$;

CREATE FUNCTION app.affiliate_set_settings(
  p_program_enabled boolean DEFAULT NULL, p_supplier_rate numeric DEFAULT NULL, p_employer_rate numeric DEFAULT NULL,
  p_supplier_months int DEFAULT NULL, p_supplier_cap_egp numeric DEFAULT NULL, p_employer_cap_egp numeric DEFAULT NULL,
  p_employer_months int DEFAULT NULL, p_attribution_days_supplier int DEFAULT NULL,
  p_attribution_days_employer int DEFAULT NULL, p_hold_days int DEFAULT NULL, p_min_payout_egp numeric DEFAULT NULL,
  p_activation_bonus_egp numeric DEFAULT NULL, p_review_threshold_egp numeric DEFAULT NULL, p_note text DEFAULT NULL)
  RETURNS app.affiliate_settings
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor app.doc_id := app.actor(); before_row app.affiliate_settings%ROWTYPE; after_row app.affiliate_settings%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT app.is_b2b_admin() THEN
    RAISE EXCEPTION 'Only a platform admin can change the program' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO before_row FROM app.affiliate_settings WHERE id FOR UPDATE;
  UPDATE app.affiliate_settings SET
    program_enabled = coalesce(p_program_enabled, program_enabled),
    supplier_rate = coalesce(p_supplier_rate, supplier_rate),
    employer_rate = coalesce(p_employer_rate, employer_rate),
    supplier_months = coalesce(p_supplier_months, supplier_months),
    supplier_cap_egp = coalesce(p_supplier_cap_egp, supplier_cap_egp),
    employer_cap_egp = coalesce(p_employer_cap_egp, employer_cap_egp),
    employer_months = coalesce(p_employer_months, employer_months),
    attribution_days_supplier = coalesce(p_attribution_days_supplier, attribution_days_supplier),
    attribution_days_employer = coalesce(p_attribution_days_employer, attribution_days_employer),
    hold_days = coalesce(p_hold_days, hold_days),
    min_payout_egp = coalesce(p_min_payout_egp, min_payout_egp),
    activation_bonus_egp = coalesce(p_activation_bonus_egp, activation_bonus_egp),
    review_threshold_egp = coalesce(p_review_threshold_egp, review_threshold_egp),
    note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note),
    updated_by = actor, updated_at = now()
  WHERE id RETURNING * INTO after_row;
  INSERT INTO app.affiliate_audit (entity, entity_id, action, before_json, after_json, actor_id)
  VALUES ('settings', NULL, 'update', to_jsonb(before_row), to_jsonb(after_row), actor);
  RETURN after_row;
END $$;

-- An affiliate keeps its own payout details current; only the owner changes whether it may earn.
CREATE FUNCTION app.affiliate_set_partner(p_partner app.doc_id, p_status text DEFAULT NULL,
  p_payout_method text DEFAULT NULL, p_payout_reference text DEFAULT NULL, p_note text DEFAULT NULL)
  RETURNS app.affiliate_partners
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor app.doc_id := app.actor();
  is_admin boolean := app.is_b2b_admin();
  before_row app.affiliate_partners%ROWTYPE;
  after_row app.affiliate_partners%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO before_row FROM app.affiliate_partners p WHERE p.id = p_partner FOR UPDATE;
  IF before_row.id IS NULL THEN
    RAISE EXCEPTION 'No such affiliate' USING ERRCODE = '22023';
  END IF;
  IF NOT is_admin AND before_row.user_id <> actor THEN
    RAISE EXCEPTION 'Not your affiliate account' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NOT NULL AND NOT is_admin THEN
    RAISE EXCEPTION 'Only a platform admin can change an affiliate status' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active','paused','banned') THEN
    RAISE EXCEPTION 'status must be active, paused or banned' USING ERRCODE = '22023';
  END IF;

  UPDATE app.affiliate_partners SET
    status = coalesce(p_status, status),
    payout_method = coalesce(nullif(btrim(coalesce(p_payout_method, '')), ''), payout_method),
    payout_reference = coalesce(nullif(btrim(coalesce(p_payout_reference, '')), ''), payout_reference),
    note = CASE WHEN is_admin THEN coalesce(nullif(btrim(coalesce(p_note, '')), ''), note) ELSE note END
  WHERE id = p_partner RETURNING * INTO after_row;

  INSERT INTO app.affiliate_audit (entity, entity_id, action, before_json, after_json, actor_id)
  VALUES ('partner', after_row.id, 'update', to_jsonb(before_row), to_jsonb(after_row), actor);
  RETURN after_row;
END $$;

-- ---------------------------------------------------------------- access
-- Reads are scoped: an affiliate sees its own rows, the owner sees everything. Every write above is a
-- SECURITY DEFINER function, so the API role gets no INSERT, UPDATE or DELETE grant on any of these tables.
ALTER TABLE app.affiliate_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_partners FORCE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_referrals FORCE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_collections FORCE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_earnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_earnings FORCE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_payouts FORCE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.affiliate_audit FORCE ROW LEVEL SECURITY;

CREATE POLICY owner_all ON app.affiliate_settings FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON app.affiliate_partners FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON app.affiliate_referrals FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON app.affiliate_collections FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON app.affiliate_earnings FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON app.affiliate_payouts FOR ALL TO app_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON app.affiliate_audit FOR ALL TO app_owner USING (true) WITH CHECK (true);

CREATE POLICY signed_in_read ON app.affiliate_settings FOR SELECT TO app_api USING (app.actor() IS NOT NULL);
CREATE POLICY self_or_admin ON app.affiliate_partners FOR SELECT TO app_api
  USING (user_id = app.actor() OR app.is_b2b_admin());
CREATE POLICY self_or_admin ON app.affiliate_referrals FOR SELECT TO app_api
  USING (app.is_b2b_admin() OR partner_id IN (SELECT p.id FROM app.affiliate_partners p WHERE p.user_id = app.actor()));
-- An affiliate may read the collections behind its own referrals - that is where its ledger row came from - and
-- nothing else. Without this the affiliate's own page showed a blank source.
CREATE POLICY admin_read ON app.affiliate_collections FOR SELECT TO app_api USING (app.is_b2b_admin());
CREATE POLICY referred_read ON app.affiliate_collections FOR SELECT TO app_api
  USING (EXISTS (SELECT FROM app.affiliate_referrals r
                  JOIN app.affiliate_partners p ON p.id = r.partner_id
                 WHERE p.user_id = app.actor()
                   AND r.status = 'qualified'
                   AND r.subject_type = app.affiliate_collections.subject_type
                   AND lower(r.subject_id) = lower(app.affiliate_collections.subject_id)));
CREATE POLICY self_or_admin ON app.affiliate_earnings FOR SELECT TO app_api
  USING (app.is_b2b_admin() OR partner_id IN (SELECT p.id FROM app.affiliate_partners p WHERE p.user_id = app.actor()));
CREATE POLICY self_or_admin ON app.affiliate_payouts FOR SELECT TO app_api
  USING (app.is_b2b_admin() OR partner_id IN (SELECT p.id FROM app.affiliate_partners p WHERE p.user_id = app.actor()));
CREATE POLICY admin_read ON app.affiliate_audit FOR SELECT TO app_api USING (app.is_b2b_admin());

REVOKE ALL ON app.affiliate_settings, app.affiliate_partners, app.affiliate_referrals, app.affiliate_collections,
  app.affiliate_earnings, app.affiliate_payouts, app.affiliate_audit FROM PUBLIC;
GRANT SELECT ON app.affiliate_settings, app.affiliate_partners, app.affiliate_referrals, app.affiliate_collections,
  app.affiliate_earnings, app.affiliate_payouts, app.affiliate_audit TO app_api;

REVOKE ALL ON FUNCTION app.affiliate_settings_row(), app.affiliate_new_code(), app.affiliate_balance(app.doc_id),
  app.affiliate_join(text, text),
  app.affiliate_attribute(text, text, text, text, text),
  app.affiliate_record_collection(text, text, text, text, numeric, numeric, timestamptz, text),
  app.affiliate_reverse_collection(app.doc_id, text),
  app.affiliate_pay(app.doc_id, numeric, text, text, text, boolean, text),
  app.affiliate_decide(app.doc_id, text, text),
  app.affiliate_set_settings(boolean, numeric, numeric, int, numeric, numeric, int, int, int, int, numeric, numeric, numeric, text),
  app.affiliate_set_partner(app.doc_id, text, text, text, text)
  FROM PUBLIC;

-- The settings row and the code generator are internal: no signed-in caller reaches them directly.
REVOKE ALL ON FUNCTION app.affiliate_settings_row(), app.affiliate_new_code() FROM app_api;
GRANT EXECUTE ON FUNCTION app.affiliate_balance(app.doc_id), app.affiliate_join(text, text),
  app.affiliate_attribute(text, text, text, text, text),
  app.affiliate_record_collection(text, text, text, text, numeric, numeric, timestamptz, text),
  app.affiliate_reverse_collection(app.doc_id, text),
  app.affiliate_pay(app.doc_id, numeric, text, text, text, boolean, text),
  app.affiliate_decide(app.doc_id, text, text),
  app.affiliate_set_settings(boolean, numeric, numeric, int, numeric, numeric, int, int, int, int, numeric, numeric, numeric, text),
  app.affiliate_set_partner(app.doc_id, text, text, text, text)
  TO app_api;

-- The employer half reads the platform's own company records. The migrating role owns core, so it grants this
-- module exactly the narrow read it needs - and if it does not own core this fails loudly, which is what we want:
-- a silent skip would reopen the free-text employer path.
RESET ROLE;
-- The two core helpers this module calls are granted in infra/aws-core/migrations/006-affiliate-core-access.sql.
COMMIT;
