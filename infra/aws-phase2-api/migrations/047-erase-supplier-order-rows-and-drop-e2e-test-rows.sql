-- 047: let an erased account take its supplier orders with it, and remove the two rows the path check made.
--
-- The end-to-end path check placed one real order through POST /v2/b2b/orders and moved it through fulfilment as
-- a verified representative of the one supplier on the platform. Both were test rows and both have to go:
--   * order d34cf0286a554f4d8fbd (2 x Proof Paracetamol, 200.00 EGP, 14.00 EGP commission), with its five events;
--   * the representative row for user b2b0e2e0-0000-4000-8000-000000000001.
--
-- app_api holds SELECT/INSERT/UPDATE on these tables and no DELETE, and app_owner holds no DELETE policy, so a
-- delete as app_owner is filtered to zero rows and still exits green. That is exactly how 045 reported success
-- while deleting nothing. So: a policy first, then the delete with a row count that must be 1.
--
-- The policy also closes the retention gap 046 named for b2b_buyers: app.delete_my_data() (007) never reached the
-- supplier-order tables either, so an erased pharmacy left its orders and its order history behind. Adding these
-- tables to delete_my_data() is a separate, deliberate change; this migration only makes them erasable.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_orders','supplier_order_events','supplier_representatives'] LOOP
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = 'owner_erase') THEN
      EXECUTE format('CREATE POLICY owner_erase ON app.%I FOR ALL TO app_owner USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;

-- Each delete is conditional on the row being there, so this file also applies to a database built from
-- scratch (the tests build one): in production the row is present and the delete must remove exactly one, and
-- anywhere else it is a no-op rather than a failed build.
DO $$
DECLARE
  test_order constant text := 'd34cf0286a554f4d8fbd';
  test_rep constant text := 'b2b0e2e0-0000-4000-8000-000000000001';
  removed integer;
BEGIN
  IF EXISTS (SELECT FROM app.supplier_orders WHERE id = test_order AND note = 'e2e path check') THEN
    DELETE FROM app.supplier_orders WHERE id = test_order AND note = 'e2e path check';
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed <> 1 THEN
      RAISE EXCEPTION 'expected to remove exactly one test order %, removed %', test_order, removed;
    END IF;
  END IF;

  IF EXISTS (SELECT FROM app.supplier_representatives WHERE user_id = test_rep) THEN
    DELETE FROM app.supplier_representatives WHERE user_id = test_rep;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed <> 1 THEN
      RAISE EXCEPTION 'expected to remove exactly one test representative row for %, removed %', test_rep, removed;
    END IF;
  END IF;

  RAISE NOTICE 'supplier orders now %, order events %, representatives %',
    (SELECT count(*) FROM app.supplier_orders),
    (SELECT count(*) FROM app.supplier_order_events),
    (SELECT count(*) FROM app.supplier_representatives);
END $$;

RESET ROLE;
COMMIT;
