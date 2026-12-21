-- 053: delete the prescription row the CORS proof left behind on 21 Dec 2026.
--
-- The proof that uploads work again from medshub.tech pushed one synthetic 127-byte PNG through the real
-- prescription form on the demo patient account, then deleted the object from RxImageBucket. The row it created,
-- b7eed44e1ad94bd182be, stayed: the app has no delete-prescription control, so a prescription with no image
-- behind it would sit on that account and read as corrupt data later. Nothing else points at it - no items, no
-- order - and app.prescriptions already carries the owner_erase policy 007 added, so the delete lands as app_owner.
--
-- Conditional on the row being present, so a database built from scratch applies this as a no-op instead of failing.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE
  orphan constant text := 'b7eed44e1ad94bd182be';
  rx_before integer;
  rx_after integer;
  removed integer;
BEGIN
  SELECT count(*) INTO rx_before FROM app.prescriptions;

  IF EXISTS (SELECT FROM app.prescriptions WHERE id = orphan) THEN
    IF EXISTS (SELECT FROM app.prescription_items WHERE prescription_id = orphan) THEN
      RAISE EXCEPTION 'prescription % has items; this file only removes the empty test row', orphan;
    END IF;
    DELETE FROM app.prescriptions WHERE id = orphan;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed <> 1 THEN
      RAISE EXCEPTION 'expected to remove exactly one prescription row for %, removed %', orphan, removed;
    END IF;
  END IF;

  SELECT count(*) INTO rx_after FROM app.prescriptions;
  RAISE NOTICE 'prescriptions % -> %', rx_before, rx_after;
END $$;

RESET ROLE;
COMMIT;
