-- 048: delete the one order the end-to-end path check placed.
--
-- 047 tried this with `WHERE id = ... AND note = 'e2e path check'` and deleted nothing, because the note was no
-- longer on the row: the status change the path check made afterwards went through the PATCH handler, which turned
-- "no note in this request" into an empty string and wrote it over the buyer's note. That handler is fixed in the
-- same change as this file. The representative row 047 targeted was removed, so this file only has the order.
--
-- 047's own guard is why nothing was reported: its delete was conditional on the row matching, so a wrong WHERE
-- clause skipped the block instead of failing. This one keys on the id alone, and the note bug is fixed at source
-- rather than worked around here.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE
  test_order constant text := 'd34cf0286a554f4d8fbd';
  removed integer;
BEGIN
  IF EXISTS (SELECT FROM app.supplier_orders WHERE id = test_order) THEN
    DELETE FROM app.supplier_orders WHERE id = test_order;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed <> 1 THEN
      RAISE EXCEPTION 'expected to remove exactly one test order %, removed %', test_order, removed;
    END IF;
  END IF;
  RAISE NOTICE 'supplier orders now %, order events %',
    (SELECT count(*) FROM app.supplier_orders), (SELECT count(*) FROM app.supplier_order_events);
END $$;

RESET ROLE;
COMMIT;
