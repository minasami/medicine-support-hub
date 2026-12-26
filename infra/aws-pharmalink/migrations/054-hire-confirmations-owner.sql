-- 054: pharmalink.hire_confirmations belongs to pharmalink_owner, like every other table in the schema.
--
-- 053 created the table and enabled FORCE ROW LEVEL SECURITY on it, but it left the owner as the migration runner.
-- Every other table in pharmalink is owned by pharmalink_owner, the NOLOGIN role the definer functions and the
-- owner-side policies run as; a table owned by the runner instead is a table whose owner-side behaviour depends on
-- whichever role happened to apply the migration. RLS is forced either way, so nothing was exposed; the schema was
-- just inconsistent, and aws-pharmalink's own suite checks that every table in pharmalink has that owner.
--
-- Ownership only: no row is read, written or moved, no policy and no grant to a runtime role changes, and the table is
-- not rewritten (its relfilenode is unchanged). Guarded, so a database where 053 has not created the table is left
-- alone instead of failing; the suite's invariant is what catches a table that is missing. Running it again is a
-- no-op: setting the owner to the owner it already has changes nothing.
DO $$
BEGIN
  IF to_regclass('pharmalink.hire_confirmations') IS NOT NULL THEN
    ALTER TABLE pharmalink.hire_confirmations OWNER TO pharmalink_owner;
  END IF;
END $$;
