-- jsonb_set does not create intermediate objects. doc has no 'flags' key, so
-- jsonb_set(doc, '{flags,manufacturer_unverified}', ...) changed nothing while reporting
-- every matched row as updated. Build the flags object explicitly instead.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.flag_manufacturer_unverified(p_ids text[]) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE catalog.medicines m
     SET doc = m.doc || jsonb_build_object('flags',
                 coalesce(m.doc->'flags', '{}'::jsonb) ||
                 jsonb_build_object('manufacturer_unverified',
                   jsonb_build_object('value', m.doc->>'manufacturer', 'at', now())))
   WHERE m.id = ANY(p_ids)
     AND nullif(btrim(m.doc->>'manufacturer'), '') IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION app.flag_manufacturer_unverified(text[]) FROM PUBLIC;

RESET ROLE;
COMMIT;
