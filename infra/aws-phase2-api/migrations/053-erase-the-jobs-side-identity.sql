-- 053: "Delete my account" now reaches the jobs-side identity.
--
-- 050 closed every gap on the app side. The jobs side is a second identity for the same person, in schemas app_owner
-- cannot touch: `core` (users, memberships, module_roles, external_ids, platform_roles) and `pharmalink` (the applicant
-- name and email copied onto each application). A deleted account therefore left a name and an email behind there,
-- which is the one thing a deletion must not do.
--
-- Read from production on 22 Dec 2026 before writing this:
--   app_owner: USAGE on core = true, CREATE on core = false, USAGE on pharmalink = false.
--   core_owner owns the core schema; pharmalink_owner owns pharmalink; the migration runner connects as medshub_admin.
--   Eight foreign keys point at core.users, all NO ACTION: core.memberships.user_id, core.module_roles.granted_by,
--   core.platform_roles.user_id, pharmalink.jobs.created_by, pharmalink.applications.applicant_id,
--   pharmalink.applications.reviewed_by, pharmalink.audit.actor_id, pharmalink.supplier_price_lists.submitted_by.
--
-- What that forces, and the choice taken:
--   * core.users is NOT deleted. Eight NO ACTION foreign keys point at it, so deleting it would either fail or force
--     the employer's own records (their jobs, their applications, their audit trail) to be deleted to settle a privacy
--     question about the applicant. 000-core.sql says the same thing in the schema's own words: "Never deleted;
--     deactivate instead." The row is deactivated and stripped: email and display_name cleared, auth_subject replaced
--     with a tombstone so the real subject is free for a future account, is_active false. No name, no email and no IdP
--     subject is left on it.
--   * The rows that ARE the person's are deleted: their memberships (the company link), the module roles hanging off
--     those memberships, the platform roles granted to them, and every external id mapping that points at them.
--   * Module roles they GRANTED to other people stay: deleting them would revoke someone else's access in order to
--     settle this person's request. They point at the retained, now-anonymous user row.
--   * pharmalink.applications rows stay - they are the employer's record of a hiring round - with applicant_name and
--     applicant_email cleared for that applicant. The same rule 050 used for the supplier's order ledger.
--
-- Grants added, and nothing wider: EXECUTE on one function in core, EXECUTE on one function in pharmalink, and USAGE on
-- the pharmalink schema so app_owner can call that function. No table grant, no schema CREATE, no role membership.
BEGIN;

-- ---------------------------------------------------------------- jobs identity: core
SET LOCAL ROLE core_owner;

CREATE OR REPLACE FUNCTION core.erase_user(p_subject text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  uid uuid;
  first_uid uuid;
  n integer;
  memberships integer := 0;
  roles integer := 0;
  ext integer := 0;
  grants integer := 0;
  users integer := 0;
  out jsonb := '{}'::jsonb;
BEGIN
  IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'erase_user needs an auth subject' USING ERRCODE = '22023';
  END IF;
  -- Every core identity row keyed to this subject. Normally one; a subject that exists under two providers is the
  -- same person and both rows go.
  FOR uid IN SELECT id FROM core.users WHERE auth_subject = p_subject LOOP
    IF first_uid IS NULL THEN first_uid := uid; END IF;

    DELETE FROM core.external_ids WHERE kind = 'membership'
      AND core_id IN (SELECT id FROM core.memberships WHERE user_id = uid);
    GET DIAGNOSTICS n = ROW_COUNT; ext := ext + n;
    DELETE FROM core.external_ids WHERE kind = 'user' AND core_id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; ext := ext + n;

    DELETE FROM core.module_roles WHERE membership_id IN (SELECT id FROM core.memberships WHERE user_id = uid);
    GET DIAGNOSTICS n = ROW_COUNT; roles := roles + n;

    DELETE FROM core.memberships WHERE user_id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; memberships := memberships + n;

    DELETE FROM core.platform_roles WHERE user_id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; grants := grants + n;

    UPDATE core.users
       SET is_active = false,
           email = NULL,
           display_name = NULL,
           auth_subject = 'deleted:' || uid::text,
           updated_at = now()
     WHERE id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; users := users + n;
  END LOOP;

  out := jsonb_build_object('user_id', first_uid, 'users_anonymised', users,
                            'memberships_deleted', memberships, 'module_roles_deleted', roles,
                            'platform_roles_deleted', grants, 'external_ids_deleted', ext);
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION core.erase_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.erase_user(text) TO app_owner;

-- ---------------------------------------------------------------- the applicant name and email on jobs applications
RESET ROLE;
SET LOCAL ROLE pharmalink_owner;

CREATE OR REPLACE FUNCTION pharmalink.scrub_applicant_identity(p_user uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer; out jsonb := '{}'::jsonb;
BEGIN
  IF p_user IS NULL THEN RETURN jsonb_build_object('applications_scrubbed', 0); END IF;
  -- The application is the employer's record of a hiring round and stays; the person's name and email on it do not.
  UPDATE pharmalink.applications
     SET applicant_name = NULL, applicant_email = NULL, updated_at = now()
   WHERE applicant_id = p_user
     AND (applicant_name IS NOT NULL OR applicant_email IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  out := out || jsonb_build_object('applications_scrubbed', n);
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION pharmalink.scrub_applicant_identity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.scrub_applicant_identity(uuid) TO app_owner;

-- ---------------------------------------------------------------- the platform erase calls both
RESET ROLE;
GRANT USAGE ON SCHEMA pharmalink TO app_owner;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.delete_my_data() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  me text := app.actor();
  my_email text;
  n integer;
  out jsonb := '{}'::jsonb;
  core_summary jsonb;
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

  -- ---------------------------------------------------------------- the jobs-side identity (053)
  -- The jobs database keeps its own identity for the same person, in schemas with their own owners. app_owner has no
  -- rights there and must not be given table rights, so each schema exposes one narrow erase function and this function
  -- calls them. Guarded with to_regprocedure so an environment without the jobs schemas still deletes cleanly.
  IF to_regprocedure('core.erase_user(text)') IS NOT NULL THEN
    core_summary := core.erase_user(me);
    out := out || jsonb_build_object('jobs_identity', core_summary);
    IF (core_summary->>'user_id') IS NOT NULL
       AND to_regprocedure('pharmalink.scrub_applicant_identity(uuid)') IS NOT NULL THEN
      out := out || jsonb_build_object('jobs_applications',
        pharmalink.scrub_applicant_identity((core_summary->>'user_id')::uuid));
    END IF;
  END IF;
  RETURN out;
END $$;
COMMIT;
