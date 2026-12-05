-- 007 deleted from app.user_access unconditionally, but that table only exists where migration 002 was applied. Same function, guarded.
BEGIN;
SET LOCAL ROLE app_owner;
CREATE OR REPLACE FUNCTION app.delete_my_data() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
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
  -- user_access exists only where migration 002 was applied (it is not on every environment).
  IF to_regclass('app.user_access') IS NOT NULL THEN EXECUTE 'DELETE FROM app.user_access WHERE user_id = $1' USING me; END IF;
  DELETE FROM app.rx_consents WHERE user_id = me;
  RETURN out;
END $$;
COMMIT;
