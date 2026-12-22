-- 054: the policies 053's erase needs. Without them the erase reported zero and changed nothing.
--
-- 053 created core.erase_user() and pharmalink.scrub_applicant_identity() and ran them on 22 Dec 2026 against a scratch
-- identity. The function found the core user row (it returned a user_id) and every count came back 0: users_anonymised
-- 0, memberships_deleted 0, module_roles_deleted 0, platform_roles_deleted 0, external_ids_deleted 0, and the
-- application's name and email untouched. Both schemas carry FORCE ROW LEVEL SECURITY, so the definer's own role is
-- subject to it, and a DELETE or UPDATE with no matching policy is filtered to zero rows and still exits green. This is
-- the failure 045 shipped and 046 documented; it is written down here so the next reader does not have to rediscover it.
--
-- So each table the erase writes gets one permissive policy for the role that owns it, and nothing else changes. The
-- policies are for core_owner and pharmalink_owner only: no runtime role gains a policy, a grant or a row.
BEGIN;

SET LOCAL ROLE core_owner;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','memberships','module_roles','platform_roles','external_ids'] LOOP
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'core' AND tablename = t AND policyname = 'owner_erase') THEN
      EXECUTE 'CREATE POLICY owner_erase ON core.' || quote_ident(t)
              || ' FOR ALL TO core_owner USING (true) WITH CHECK (true)';
    END IF;
  END LOOP;
END $$;

RESET ROLE;
SET LOCAL ROLE pharmalink_owner;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'pharmalink' AND tablename = 'applications' AND policyname = 'owner_erase') THEN
    CREATE POLICY owner_erase ON pharmalink.applications FOR ALL TO pharmalink_owner USING (true) WITH CHECK (true);
  END IF;
END $$;

COMMIT;
