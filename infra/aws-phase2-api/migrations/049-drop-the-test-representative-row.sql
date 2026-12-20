-- 049: delete the test representative row the supplier-console proof created.
--
-- The proof needed a verified representative for the fixture supplier, so one row was inserted for user
-- b2b0e2e0-0000-4000-8000-000000000001. It was revoked as soon as the proof was read back, which already makes
-- app.is_supplier_rep() false for it, but the row itself has to go: app_api holds no DELETE on
-- app.supplier_representatives, so the delete happens here as app_owner under the owner_erase policy 047 added.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE
  test_rep constant text := 'b2b0e2e0-0000-4000-8000-000000000001';
  removed integer;
BEGIN
  IF EXISTS (SELECT FROM app.supplier_representatives WHERE user_id = test_rep) THEN
    DELETE FROM app.supplier_representatives WHERE user_id = test_rep;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed <> 1 THEN
      RAISE EXCEPTION 'expected to remove exactly one test representative row for %, removed %', test_rep, removed;
    END IF;
  END IF;
  RAISE NOTICE 'supplier representatives now %', (SELECT count(*) FROM app.supplier_representatives);
END $$;

RESET ROLE;
COMMIT;
