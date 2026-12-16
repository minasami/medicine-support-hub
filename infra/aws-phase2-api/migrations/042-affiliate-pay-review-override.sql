-- 042: app.affiliate_pay as it actually runs in production, with the review override.
--
-- Provenance, because it matters: this definition was NOT in the repository. Main carried the original
-- five-argument version from 018-affiliate-program.sql; production had a seven-argument version with
-- p_override_review and p_override_reason, and no branch, pull request or migration contained it. It
-- arrived by a route nobody recorded - either added deliberately and never committed, or applied by hand
-- during a fix. It was captured from the live database with pg_get_functiondef on 16 December 2026 and is
-- reproduced here verbatim rather than rewritten, so the repository can rebuild what is running. Nothing
-- below was invented here, and nothing about it was changed on the way in.
--
-- Two facts to keep with it.
--
-- 1. The override bypasses the review threshold and nothing else. The admin check, the payable balance,
--    the minimum payout, whole-accrual matching and the self-referral re-check all still run. An override
--    requires a written reason - p_override_reason, or the payout note if that is blank - and the reason
--    lands in app.affiliate_audit and nowhere else. It is not stored on the payout row: payout.note holds
--    only p_note, so a reason passed in p_override_reason alone exists in the audit trail only.
--
-- 2. Nothing in the database verifies that a second person actually reviewed anything. The same admin
--    asserts the review and then pays. The audit row records who claimed it and why; it cannot prove a
--    reviewer existed. That is a policy question, not a defect in this function.
--
-- Everything else here is stricter than the five-argument version it replaces: it locks the accrued
-- earnings before reading the balance (two concurrent payouts could both pass the balance check without
-- it), always enforces the minimum, settles clawback rows first, restricts the earnings update to
-- status = 'accrued' and raises 40001 if another payment settled those rows first, and re-checks
-- self-referral at payment time - including employers, through core.subject_is_member, which is why this
-- file has to run after 041-b2b-trust-and-guards.sql.

BEGIN;

SET LOCAL ROLE app_owner;

-- The five-argument version is replaced, not kept alongside: production has only the seven-argument
-- function, and callers that pass five arguments still work because the last three have defaults.
DROP FUNCTION IF EXISTS app.affiliate_pay(app.doc_id, numeric, text, text, text);

CREATE OR REPLACE FUNCTION app.affiliate_pay(p_partner app.doc_id, p_amount numeric, p_method text, p_reference text, p_note text DEFAULT NULL::text, p_override_review boolean DEFAULT false, p_override_reason text DEFAULT NULL::text)
 RETURNS app.affiliate_payouts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
END $function$;

REVOKE ALL ON FUNCTION app.affiliate_pay(app.doc_id, numeric, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.affiliate_pay(app.doc_id, numeric, text, text, text, boolean, text) TO app_api;

COMMIT;
