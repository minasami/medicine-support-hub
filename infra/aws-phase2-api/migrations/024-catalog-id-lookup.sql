-- Stock capture records the catalog id.
--
-- app.pharmacy_stock.catalog_id is what links a pharmacy's stock to a catalog medicine,
-- and it is what the program availability read joins on. Pharmacies enter a barcode and a
-- name; the id was never filled, so availability had nothing to count.
--
-- This adds a barcode -> catalog id lookup the capture path can call, and a name fallback
-- that only answers when exactly one catalog row matches the normalized name. No guessing:
-- an ambiguous name returns NULL and the row keeps an empty id.
BEGIN;
-- The catalog schema is owned by the catalog loader, so these two grants run as the
-- migration administrator; app_owner may only be granted the read it needs here.
GRANT USAGE ON SCHEMA catalog TO app_owner;
GRANT SELECT ON catalog.medicines TO app_owner;

SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.catalog_id_for_barcode(code text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT m.id
    FROM catalog.medicines m
   WHERE code IS NOT NULL
     AND length(btrim(code)) BETWEEN 4 AND 64
     AND m.doc->>'barcode' = btrim(code)
   LIMIT 1
$$;

-- Names differ in punctuation and casing ("Panadol Actifast 20 Tab" vs
-- "PANADOL ACTIFAST 20 TAB $"), so normalize both sides the same way.
CREATE OR REPLACE FUNCTION app.norm_name(value text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT btrim(regexp_replace(lower(coalesce(value, '')), '[^a-z0-9]+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION app.catalog_id_for_name(name text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH hit AS (
    SELECT DISTINCT m.id
      FROM catalog.medicines m
     WHERE name IS NOT NULL
       AND length(btrim(name)) BETWEEN 3 AND 200
       AND app.norm_name(m.doc->>'name_en') = app.norm_name(name)
  )
  SELECT CASE WHEN count(*) = 1 THEN min(id) ELSE NULL END FROM hit
$$;

REVOKE ALL ON FUNCTION app.norm_name(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.catalog_id_for_barcode(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.catalog_id_for_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.catalog_id_for_barcode(text) TO app_api;
GRANT EXECUTE ON FUNCTION app.catalog_id_for_name(text) TO app_api;

RESET ROLE;
COMMIT;

-- Readback:
--   SELECT to_regprocedure('app.catalog_id_for_barcode(text)')::text,
--          has_function_privilege('app_api','app.catalog_id_for_barcode(text)','EXECUTE');
--   SELECT app.catalog_id_for_barcode('6221001110019') AS by_barcode;
--   SELECT count(*) FILTER (WHERE catalog_id IS NULL) AS stock_without_id FROM app.pharmacy_stock;
