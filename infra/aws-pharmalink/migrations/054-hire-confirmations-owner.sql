-- 054: pharmalink.hire_confirmations belongs to pharmalink_owner, like every other table in the schema.
--
-- 053 created the table and enabled FORCE ROW LEVEL SECURITY on it, but it left the owner as the migration runner.
-- Every other table in pharmalink is owned by pharmalink_owner, the NOLOGIN role the definer functions and the
-- owner-side policies run as; a table owned by the runner instead is a table whose owner-side behaviour depends on
-- whichever role happened to apply the migration. RLS is forced either way, so nothing was exposed; the schema was
-- just inconsistent, and aws-pharmalink's own suite checks that every table in pharmalink has that owner.
BEGIN;
ALTER TABLE pharmalink.hire_confirmations OWNER TO pharmalink_owner;
COMMIT;
