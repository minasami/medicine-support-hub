-- 057: diagnostic only. Reports who owns catalog.medicines, which roles hold what on it, and whether
-- the migration session can reach the owner role, then raises so the answer lands in the run log.
-- It writes nothing.
BEGIN;
DO $$
DECLARE
  owner_name text;
  grants text;
  who text;
  sess text;
  member boolean;
BEGIN
  SELECT pg_get_userbyid(c.relowner) INTO owner_name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'catalog' AND c.relname = 'medicines';
  SELECT string_agg(grantee || ':' || privilege_type, ', ' ORDER BY grantee) INTO grants
    FROM information_schema.role_table_grants
   WHERE table_schema = 'catalog' AND table_name = 'medicines';
  who := current_user;
  sess := session_user;
  SELECT pg_has_role(current_user, owner_name, 'USAGE') INTO member;
  RAISE EXCEPTION 'diag owner=% session=% current=% member_of_owner=% grants=%',
    owner_name, sess, who, member, coalesce(grants, 'none');
END $$;
COMMIT;
