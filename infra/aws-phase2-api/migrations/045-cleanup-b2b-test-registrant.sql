-- 045: remove the one test registrant created while proving self-registration end to end on 20 Dec 2026.
--
-- One account, one row: minas@mail.instinct.com, user_id f40814e8-80b1-7060-e217-7ea6c5210c64, registered as
-- "Instinct Test Pharmacy" and approved during the proof. Nothing else is touched: the platform-admin grant for
-- the owner stays, and the counts go back to b2b_buyers 1, user_profiles 11.
--
-- It raises rather than deleting nothing, so a silent no-op cannot be mistaken for a cleanup. If the account is
-- already gone the migration fails and says so.
BEGIN;
SET LOCAL ROLE app_owner;

DO $$
DECLARE
  test_user constant text := 'f40814e8-80b1-7060-e217-7ea6c5210c64';
  test_email constant text := 'minas@mail.instinct.com';
  buyers integer;
  profiles integer;
  access integer;
BEGIN
  SELECT count(*) INTO buyers FROM app.b2b_buyers WHERE user_id = test_user;
  IF buyers <> 1 THEN
    RAISE EXCEPTION 'expected exactly one b2b_buyers row for %, found %', test_user, buyers;
  END IF;
  IF NOT EXISTS (SELECT FROM app.b2b_buyers WHERE user_id = test_user AND org_name = 'Instinct Test Pharmacy') THEN
    RAISE EXCEPTION 'the row for % is not the test registrant; refusing to delete', test_user;
  END IF;

  DELETE FROM app.b2b_buyers WHERE user_id = test_user;
  GET DIAGNOSTICS buyers = ROW_COUNT;

  DELETE FROM app.user_profiles WHERE user_id = test_user;
  GET DIAGNOSTICS profiles = ROW_COUNT;

  DELETE FROM app.user_access WHERE user_id = test_user OR lower(email) = test_email;
  GET DIAGNOSTICS access = ROW_COUNT;

  RAISE NOTICE 'cleanup: buyers %, profiles %, access %', buyers, profiles, access;
END $$;

RESET ROLE;
COMMIT;
