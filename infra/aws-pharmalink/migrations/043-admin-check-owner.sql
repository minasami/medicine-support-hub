-- 043: the admin check ran as the migration user, which sees no rows under FORCE RLS, so every administrator was
-- refused with 42501. It is now owned by core_owner, which has a read policy on platform_roles, and the queue
-- function's owner may call it.
ALTER FUNCTION core.is_employer_admin() OWNER TO core_owner;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='core' AND tablename='platform_roles' AND policyname='owner_read') THEN
    CREATE POLICY owner_read ON core.platform_roles FOR SELECT TO core_owner USING (true);
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION core.is_employer_admin() TO pharmalink_owner;
