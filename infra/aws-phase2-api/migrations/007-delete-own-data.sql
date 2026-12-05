-- "Delete my account" on AWS: one function that erases the caller's rows in a single transaction.
-- app_api has no DELETE on these tables (only on its own Rx items), by design. The function is SECURITY DEFINER, owned by
-- app_owner (NOLOGIN), and only ever touches rows for app.actor(), the subject the authorizer set for this request.
-- app_owner needs RLS policies to see and change rows: they are granted here and used by this function alone.
-- Mirrors functions/delete-account (Appwrite) for the tables that exist on AWS:
--   deleted : prescriptions and items, orders the user placed with their quotes and messages, consent, profile, trust,
--             access row, pharmacy memberships, contributions not yet approved or applied
--   anonymised : contributions already approved or applied (contributor cleared), messages the user sent in other people's
--             orders (sender replaced), pharmacies.owner_user_id
BEGIN;
SET LOCAL ROLE app_owner;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['user_profiles','user_trust','drug_contributions','pharmacies','pharmacy_members','prescriptions',
                           'orders','order_quotes','order_messages'] LOOP
    EXECUTE format('CREATE POLICY owner_erase ON app.%I FOR ALL TO app_owner USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

CREATE FUNCTION app.delete_my_data() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  me text := app.actor();
  n integer;
  out jsonb := '{}'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no authenticated subject' USING ERRCODE = '42501'; END IF;

  UPDATE app.order_messages SET sender_id = 'deleted-user'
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
  UPDATE app.drug_contributions SET contributor_id = 'deleted-user' WHERE contributor_id = me;
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('contributions_anonymised', n);

  DELETE FROM app.user_profiles WHERE user_id = me;
  DELETE FROM app.user_trust WHERE user_id = me;
  DELETE FROM app.user_access WHERE user_id = me;
  DELETE FROM app.rx_consents WHERE user_id = me;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION app.delete_my_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.delete_my_data() TO app_api;
COMMIT;
