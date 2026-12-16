-- Medical Aid step 2: program-scoped stock availability.
-- Applies to MedS Hub's app schema on meds-hub-catalog-pg (database medshub).
-- Additive only: one definer function, no table, no policy, no grant to any new role.
--
-- Why a definer function: app.pharmacy_stock is FORCE RLS with a member-only policy
-- (app.is_pharmacy_member), so a payer cannot read another pharmacy's stock. The
-- function runs as app_owner, which has an owner_read policy USING (true), and returns
-- only how many pharmacies hold stock for a catalog id. No prices, no quantities, no
-- pharmacy identity: nothing a competitor or a pharmacy could use against another.

BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.program_availability(ids text[])
RETURNS TABLE (catalog_id text, pharmacies_with_stock integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT s.catalog_id,
         count(DISTINCT s.pharmacy_id)::integer AS pharmacies_with_stock
    FROM app.pharmacy_stock s
   WHERE s.quantity > 0
     AND s.catalog_id = ANY (ids)
   GROUP BY s.catalog_id
$$;

REVOKE ALL ON FUNCTION app.program_availability(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.program_availability(text[]) TO app_api;

RESET ROLE;
COMMIT;

-- Readback for the migration step:
--   SELECT to_regprocedure('app.program_availability(text[])')::text AS fn,
--          has_function_privilege('app_api', 'app.program_availability(text[])', 'EXECUTE') AS app_api_exec;
--   SELECT * FROM app.program_availability(ARRAY['med_4125048216007969']);
-- Expect: fn non-null, app_api_exec true, and one row only when a pharmacy really holds it.
