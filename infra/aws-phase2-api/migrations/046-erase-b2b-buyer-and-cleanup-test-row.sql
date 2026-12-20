-- 046: finish what 045 could not, and close the gap that made it possible.
--
-- 045 reported success and deleted nothing from app.b2b_buyers. The reason: the table has RLS enabled and
-- app_owner holds a SELECT policy (owner_read, from 010) but no DELETE policy, so a DELETE as app_owner is
-- filtered to zero rows without an error. 045 checked that the row existed before deleting, but never checked
-- that the delete touched anything, so it committed a no-op and the buyer row stayed. That is the same
-- "reported success while doing nothing" failure this pilot has produced twice already, and it is mine.
--
-- Two things here:
--   1. an owner_erase policy on app.b2b_buyers, the same shape 007 uses for the tables it erases;
--   2. the actual delete of the one test row, asserting it removed exactly one row this time.
--
-- The policy also fixes a real gap beyond this cleanup: app.delete_my_data() (007) never touched
-- app.b2b_buyers, so a deleted account left its buyer record behind forever. With this policy in place the
-- row is erasable; adding it to delete_my_data() is a separate, deliberate change.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'app' AND tablename = 'b2b_buyers' AND policyname = 'owner_erase') THEN
    CREATE POLICY owner_erase ON app.b2b_buyers FOR ALL TO app_owner USING (true) WITH CHECK (true);
  END IF;
END $$;

DO $$
DECLARE
  test_user constant text := 'f40814e8-80b1-7060-e217-7ea6c5210c64';
  removed integer;
BEGIN
  DELETE FROM app.b2b_buyers WHERE user_id = test_user AND org_name = 'Instinct Test Pharmacy';
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed <> 1 THEN
    RAISE EXCEPTION 'expected to remove exactly one buyer row for %, removed %', test_user, removed;
  END IF;
  RAISE NOTICE 'removed % buyer row(s) for the test registrant', removed;
END $$;

RESET ROLE;
COMMIT;
