-- A scan that resolves to nothing should say why. These flags are additive and reversible:
-- they never change or remove a barcode, and each remembers the value it doubted so a corrected
-- barcode clears its own flag.
--
-- barcode_ambiguous: 116 barcodes are shared by 246 visible rows, and they are product families
--   (four COPPERTONE sunscreens on 4146616, three CAMAY soaps, four BABY FARLIN sets).
-- barcode_malformed: 3918 barcodes are not 8 to 14 digits (M-prefixed internal codes, 4-digit
--   codes, 15-digit codes).
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.flag_barcode_issue(p_ids text[], p_kind text) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF p_kind NOT IN ('barcode_ambiguous', 'barcode_malformed') THEN
    RAISE EXCEPTION 'unknown barcode flag %', p_kind USING ERRCODE = '22023';
  END IF;
  UPDATE catalog.medicines m
     SET doc = m.doc || jsonb_build_object('flags',
                 coalesce(m.doc->'flags', '{}'::jsonb) ||
                 jsonb_build_object(p_kind,
                   jsonb_build_object('value', m.doc->>'barcode', 'at', now())))
   WHERE m.id = ANY(p_ids)
     AND nullif(btrim(m.doc->>'barcode'), '') IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION app.recheck_barcode_flags() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer := 0; k text; step integer;
BEGIN
  FOREACH k IN ARRAY ARRAY['barcode_ambiguous', 'barcode_malformed'] LOOP
    UPDATE catalog.medicines m
       SET doc = m.doc #- ARRAY['flags', k]
     WHERE m.doc->'flags' ? k
       AND coalesce(m.doc->'flags'->k->>'value', '') <> coalesce(m.doc->>'barcode', '');
    GET DIAGNOSTICS step = ROW_COUNT;
    n := n + step;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION app.flag_barcode_issue(text[],text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.recheck_barcode_flags() FROM PUBLIC;

RESET ROLE;
COMMIT;
