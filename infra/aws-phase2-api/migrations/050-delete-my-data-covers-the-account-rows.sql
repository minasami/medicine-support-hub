-- 050: "Delete my account" now reaches the rows that were added after 007 and 008 were written.
--
-- 007/008 erase the prescription side of an account: profile, trust, access, consent, prescriptions, orders, quotes,
-- messages and the contributions the person made. Everything built afterwards kept its rows instead: the B2B buyer
-- registration (010), the supplier console and its team screen (010, 041), company claims (009), pharmacy counter sales
-- (011), commission rules and delegation (014, 018), the affiliate program (018) and the correction loop (025, 040).
-- 046 and 047 named this gap twice while adding the erase policies their own cleanups needed; this is the change they
-- deferred, and it is the one a health platform cannot leave open.
--
-- The rule, table by table, and nothing beyond what the schema already expects:
--   * a row that is the person's own is deleted (buyer registration, claims, delegate rows, team membership);
--   * a row that belongs to someone else's record - a supplier's order ledger, an append-only audit trail, a catalogue
--     correction, a pharmacy's counter sales - is kept, with the person replaced by 'deleted-user', the value 007
--     already writes for a contribution or a message that has to stay;
--   * an affiliate partner who is owed money keeps the row and its ledger, because affiliate_earnings and
--     affiliate_payouts reference it ON DELETE RESTRICT; their payout details are cleared and the payable survives;
--   * a table that may not exist in every environment is guarded with to_regclass, as 008 does for app.user_access
--     (migration 002 was never applied in production).
--
-- Two decisions taken on 21 Dec 2026, recorded here so they are not reversed by accident:
--   1. A buyer's supplier orders stay, anonymised, and are not deleted with the account. They are the supplier's sales
--      ledger and the 2% commission is computed from them; deleting them would cost a supplier their own record of a sale
--      in order to settle a privacy question about the buyer.
--   2. An affiliate partner who is owed money keeps the partner row and loses the personal payout details. Money owed is
--      a fact the ledger has to keep; a bank reference is personal and goes. Without earnings or payouts the partner row
--      and their referrals are deleted outright.
--
-- Every table erased here needs an owner_erase policy first. app_owner holds only SELECT on most of them, and a DELETE
-- without a policy is filtered to zero rows and still exits green - the failure 045 shipped and 046 documented.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['b2b_buyers','supplier_representatives','supplier_orders','supplier_order_events',
                           'supplier_products','supplier_team_members','company_claims',
                           'commission_delegates','commission_delegate_sellers','commission_rules','commission_rule_audit',
                           'affiliate_partners','affiliate_referrals','affiliate_earnings','affiliate_payouts',
                           'affiliate_collections','affiliate_audit',
                           'data_reports','source_trust','platform_admin_grants','pharmacy_stock','pharmacy_sales'] LOOP
    IF to_regclass('app.' || t) IS NOT NULL
       AND NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = 'owner_erase') THEN
      -- Built with quote_ident() rather than format('...%I...') so the migration runner's object readback sees a plain
      -- EXECUTE string here instead of a CREATE POLICY statement on a table called "%I" (it reported one such object
      -- missing on the first production run of this file, and a readback that reports a phantom object is a readback
      -- nobody trusts).
      EXECUTE 'CREATE POLICY owner_erase ON app.' || quote_ident(t)
              || ' FOR ALL TO app_owner USING (true) WITH CHECK (true)';
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION app.delete_my_data() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  me text := app.actor();
  my_email text;
  n integer;
  out jsonb := '{}'::jsonb;
  gone constant text := 'deleted-user';
  v_partner app.doc_id;
  owed boolean := false;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no authenticated subject' USING ERRCODE = '42501'; END IF;
  -- app.caller_email() arrives with 040; the verified email is what the email-keyed rows are matched on.
  IF to_regprocedure('app.caller_email()') IS NOT NULL THEN
    EXECUTE 'SELECT app.caller_email()' INTO my_email;
  END IF;

  -- ---------------------------------------------------------------- the prescription side (007, unchanged)
  UPDATE app.order_messages SET sender_id = gone
    WHERE sender_id = me AND order_id NOT IN (SELECT id FROM app.orders WHERE user_id = me);
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('messages_anonymised', n);

  DELETE FROM app.order_messages WHERE order_id IN (SELECT id FROM app.orders WHERE user_id = me);
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('messages_deleted', n);
  DELETE FROM app.order_quotes WHERE order_id IN (SELECT id FROM app.orders WHERE user_id = me);
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('quotes_deleted', n);
  DELETE FROM app.orders WHERE user_id = me;
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('orders_deleted', n);
  DELETE FROM app.prescriptions WHERE user_id = me;  -- prescription_items go with them (ON DELETE CASCADE)
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('prescriptions_deleted', n);

  DELETE FROM app.pharmacy_members WHERE user_id = me;
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('pharmacy_memberships_deleted', n);
  UPDATE app.pharmacies SET owner_user_id = NULL WHERE owner_user_id = me;

  DELETE FROM app.drug_contributions WHERE contributor_id = me AND status NOT IN ('approved','applied');
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('contributions_deleted', n);
  UPDATE app.drug_contributions SET contributor_id = gone WHERE contributor_id = me;
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('contributions_anonymised', n);

  -- ---------------------------------------------------------------- B2B buyer and supplier side (010, 041)
  -- The buyer registration is the person's own row: it goes, business details and all.
  IF to_regclass('app.b2b_buyers') IS NOT NULL THEN
    UPDATE app.b2b_buyers SET reviewed_by = NULL WHERE reviewed_by = me;
    DELETE FROM app.b2b_buyers WHERE user_id = me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('b2b_buyers_deleted', n);
  END IF;
  -- A representative row is a role for a company, not a record of a sale: it goes.
  IF to_regclass('app.supplier_representatives') IS NOT NULL THEN
    EXECUTE 'DELETE FROM app.supplier_representatives WHERE user_id = $1' USING me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('supplier_representatives_deleted', n);
  END IF;
  -- Orders stay: they are the supplier's sales ledger and the commission is computed from them. The buyer becomes
  -- 'deleted-user' so the ledger survives without naming anyone. The order's own buyer_org_name is the business's.
  IF to_regclass('app.supplier_orders') IS NOT NULL THEN
    EXECUTE 'UPDATE app.supplier_orders SET buyer_user_id = $1 WHERE buyer_user_id = $2' USING gone, me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('supplier_orders_anonymised', n);
  END IF;
  IF to_regclass('app.supplier_order_events') IS NOT NULL THEN
    EXECUTE 'UPDATE app.supplier_order_events SET actor_id = $1 WHERE actor_id = $2' USING gone, me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('supplier_order_events_anonymised', n);
  END IF;
  -- A product row belongs to the supplier's catalogue and outlives the representative who typed it in.
  IF to_regclass('app.supplier_products') IS NOT NULL THEN
    EXECUTE 'UPDATE app.supplier_products SET created_by = $1 WHERE created_by = $2' USING gone, me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('supplier_products_anonymised', n);
  END IF;
  -- Team membership is keyed by company and email; the person's own rows go, whoever invited them stays unrecorded.
  IF to_regclass('app.supplier_team_members') IS NOT NULL THEN
    EXECUTE 'UPDATE app.supplier_team_members SET invited_by = $1 WHERE invited_by = $2' USING gone, me;
    EXECUTE 'DELETE FROM app.supplier_team_members WHERE user_id = $1 OR ($2 IS NOT NULL AND lower(email) = $2)'
      USING me, my_email;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('supplier_team_members_deleted', n);
  END IF;

  -- ---------------------------------------------------------------- company claims (009)
  -- The claim carries the person's work email, personal email, mobile and free-text notes: it goes.
  IF to_regclass('app.company_claims') IS NOT NULL THEN
    EXECUTE 'DELETE FROM app.company_claims WHERE user_id = $1' USING me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('company_claims_deleted', n);
  END IF;

  -- ---------------------------------------------------------------- pharmacy counter sales (011)
  -- The sale is the pharmacy's record; who rang it up is not.
  IF to_regclass('app.pharmacy_stock') IS NOT NULL THEN
    EXECUTE 'UPDATE app.pharmacy_stock SET updated_by = $1 WHERE updated_by = $2' USING gone, me;
  END IF;
  IF to_regclass('app.pharmacy_sales') IS NOT NULL THEN
    EXECUTE 'UPDATE app.pharmacy_sales SET sold_by = $1 WHERE sold_by = $2' USING gone, me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('pharmacy_sales_anonymised', n);
  END IF;

  -- ---------------------------------------------------------------- commission rules and delegation (014, 018)
  IF to_regclass('app.commission_delegates') IS NOT NULL THEN
    EXECUTE 'DELETE FROM app.commission_delegates WHERE user_id = $1 OR ($2 IS NOT NULL AND lower(email) = $2)'
      USING me, my_email;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('commission_delegates_deleted', n);
  END IF;
  IF to_regclass('app.commission_delegate_sellers') IS NOT NULL THEN
    EXECUTE 'DELETE FROM app.commission_delegate_sellers WHERE user_id = $1' USING me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('commission_delegate_sellers_deleted', n);
  END IF;
  IF to_regclass('app.commission_rules') IS NOT NULL THEN
    EXECUTE 'UPDATE app.commission_rules SET created_by = $1 WHERE created_by = $2' USING gone, me;
    EXECUTE 'UPDATE app.commission_rules SET updated_by = $1 WHERE updated_by = $2' USING gone, me;
  END IF;
  IF to_regclass('app.commission_rule_audit') IS NOT NULL THEN
    EXECUTE 'UPDATE app.commission_rule_audit SET actor_id = $1 WHERE actor_id = $2' USING gone, me;
  END IF;

  -- ---------------------------------------------------------------- affiliate program (018)
  IF to_regclass('app.affiliate_partners') IS NOT NULL THEN
    SELECT p.id INTO v_partner FROM app.affiliate_partners p WHERE p.user_id = me;
    IF v_partner IS NOT NULL THEN
      SELECT EXISTS (SELECT FROM app.affiliate_earnings e WHERE e.partner_id = v_partner)
          OR EXISTS (SELECT FROM app.affiliate_payouts y WHERE y.partner_id = v_partner) INTO owed;
      IF owed THEN
        -- Money is owed or was paid: the ledger rows are ON DELETE RESTRICT for a reason. Clear the personal payout
        -- details and the claims that are not the basis of an earning, keep the partner row the ledger points at.
        DELETE FROM app.affiliate_referrals r
         WHERE r.partner_id = v_partner
           AND NOT EXISTS (SELECT FROM app.affiliate_earnings e WHERE e.referral_id = r.id);
        GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('affiliate_referrals_deleted', n);
        UPDATE app.affiliate_partners SET payout_method = NULL, payout_reference = NULL, note = NULL WHERE id = v_partner;
        out := out || jsonb_build_object('affiliate_partner_kept_for_ledger', 1);
      ELSE
        DELETE FROM app.affiliate_referrals r WHERE r.partner_id = v_partner;
        GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('affiliate_referrals_deleted', n);
        DELETE FROM app.affiliate_partners WHERE id = v_partner;
        GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('affiliate_partners_deleted', n);
      END IF;
    END IF;
    EXECUTE 'UPDATE app.affiliate_referrals SET decided_by = $1 WHERE decided_by = $2' USING gone, me;
  END IF;
  IF to_regclass('app.affiliate_collections') IS NOT NULL THEN
    EXECUTE 'UPDATE app.affiliate_collections SET recorded_by = $1 WHERE recorded_by = $2' USING gone, me;
  END IF;
  IF to_regclass('app.affiliate_payouts') IS NOT NULL THEN
    EXECUTE 'UPDATE app.affiliate_payouts SET recorded_by = $1 WHERE recorded_by = $2' USING gone, me;
  END IF;
  IF to_regclass('app.affiliate_audit') IS NOT NULL THEN
    EXECUTE 'UPDATE app.affiliate_audit SET actor_id = $1 WHERE actor_id = $2' USING gone, me;
  END IF;

  -- ---------------------------------------------------------------- correction loop (025)
  -- A report is a correction to the catalogue, not the person's record: keep the correction, drop the reporter.
  IF to_regclass('app.data_reports') IS NOT NULL THEN
    EXECUTE 'UPDATE app.data_reports SET reporter_id = $1 WHERE reporter_id = $2' USING gone, me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('data_reports_anonymised', n);
  END IF;
  -- source_trust is keyed by the reporter's id itself; the row is that person's standing and nothing else.
  IF to_regclass('app.source_trust') IS NOT NULL THEN
    EXECUTE 'DELETE FROM app.source_trust WHERE source_key = $1' USING me;
    GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('source_trust_deleted', n);
  END IF;

  -- ---------------------------------------------------------------- staff grants (040)
  IF to_regclass('app.platform_admin_grants') IS NOT NULL THEN
    EXECUTE 'UPDATE app.platform_admin_grants SET granted_by = $1 WHERE granted_by = $2' USING gone, me;
    EXECUTE 'UPDATE app.platform_admin_grants SET revoked_by = $1 WHERE revoked_by = $2' USING gone, me;
    IF my_email IS NOT NULL THEN
      UPDATE app.platform_admin_grants SET revoked_at = now(), revoked_by = gone
       WHERE email = my_email AND revoked_at IS NULL;
      GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('platform_admin_grants_revoked', n);
    END IF;
  END IF;

  -- ---------------------------------------------------------------- the account's own rows (007, 008)
  DELETE FROM app.user_profiles WHERE user_id = me;
  DELETE FROM app.user_trust WHERE user_id = me;
  -- user_access exists only where migration 002 was applied (it is not on every environment).
  IF to_regclass('app.user_access') IS NOT NULL THEN EXECUTE 'DELETE FROM app.user_access WHERE user_id = $1' USING me; END IF;
  DELETE FROM app.rx_consents WHERE user_id = me;
  RETURN out;
END $$;
COMMIT;
