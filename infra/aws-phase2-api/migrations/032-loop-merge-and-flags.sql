-- Two corrections the duplicate work needs, neither of them a delete.
--
-- 1. merge_correction: for a pair that is the same product stored twice, the data is split
--    across the copies (one row has the manufacturer, the other the barcode). Hiding one row
--    throws away the only copy of a field. Merge copies every field the kept row is missing
--    from the redundant row, then hides the redundant row. Prices are never copied and never
--    written: any key containing 'price' is skipped.
--
-- 2. manufacturer_unverified flag: the placeholder manufacturer "Egyptian Pharmaceutical
--    Industry" sits on 8299 rows, 1416 of them provably not pharmaceutical (shampoo, hair gel,
--    scissors, perfume) and 6883 of them real medicines where it is the only manufacturer.
--    Nothing is cleared. The flag records which value was suspect, so a real manufacturer
--    arriving later clears it by itself.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.merge_correction(p_report_id text) RETURNS app.correction_log
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r app.data_reports; entry app.correction_log; keep_id text; drop_id text;
  keep_doc jsonb; drop_doc jsonb; merged jsonb; copied text[] := ARRAY[]::text[]; k text; v jsonb;
BEGIN
  IF app.threshold('apply_enabled') < 1 THEN
    RAISE EXCEPTION 'catalog writes are switched off (apply_enabled = 0)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM app.data_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'auto_approved' THEN
    RAISE EXCEPTION 'only an auto-approved report can be merged' USING ERRCODE = '22023';
  END IF;
  IF r.subject_type <> 'duplicate' OR NOT coalesce((r.claim->>'merge')::boolean, false) THEN
    RAISE EXCEPTION 'this report is not a merge' USING ERRCODE = '22023';
  END IF;

  keep_id := r.subject_id;
  drop_id := r.claim->>'redundant_id';
  SELECT m.doc INTO keep_doc FROM catalog.medicines m WHERE m.id = keep_id FOR UPDATE;
  SELECT m.doc INTO drop_doc FROM catalog.medicines m WHERE m.id = drop_id FOR UPDATE;
  IF keep_doc IS NULL OR drop_doc IS NULL THEN
    RAISE EXCEPTION 'merge target missing' USING ERRCODE = '22023';
  END IF;

  -- same product, still: usable names, equal on both languages
  IF NOT (app.name_usable(keep_doc->>'name_en') AND app.name_usable(drop_doc->>'name_en')
          AND app.norm_name(keep_doc->>'name_en') = app.norm_name(drop_doc->>'name_en')
          AND app.norm_name(keep_doc->>'name_ar') = app.norm_name(drop_doc->>'name_ar')) THEN
    RAISE EXCEPTION 'name evidence too weak to merge' USING ERRCODE = '22023';
  END IF;

  merged := keep_doc;
  FOR k, v IN SELECT key, value FROM jsonb_each(drop_doc) LOOP
    CONTINUE WHEN k IN ('id', 'name_en', 'name_ar', 'is_hidden', 'flags', '_id', '_rev');
    CONTINUE WHEN k ILIKE '%price%';
    CONTINUE WHEN v IS NULL OR v = 'null'::jsonb OR btrim(v #>> '{}') = '';
    IF merged->k IS NULL OR merged->k = 'null'::jsonb OR btrim(merged->>k) = '' THEN
      merged := jsonb_set(merged, ARRAY[k], v, true);
      copied := copied || k;
    END IF;
  END LOOP;
  merged := jsonb_set(merged, '{is_hidden}', 'false'::jsonb, true);

  UPDATE catalog.medicines SET doc = merged WHERE id = keep_id;
  UPDATE catalog.medicines SET doc = jsonb_set(doc, '{is_hidden}', 'true'::jsonb, true) WHERE id = drop_id;

  INSERT INTO app.correction_log(report_id, subject_type, subject_id, before, after)
  VALUES (r.id, r.subject_type, keep_id,
          jsonb_build_object('kind', 'merge', 'keep_doc', keep_doc, 'redundant_id', drop_id,
                             'redundant_hidden', drop_doc->'is_hidden'),
          jsonb_build_object('kind', 'merge', 'copied', to_jsonb(copied), 'redundant_id', drop_id))
  RETURNING * INTO entry;

  UPDATE app.data_reports SET status = 'applied', updated_at = now() WHERE id = r.id;
  RETURN entry;
END $$;

CREATE OR REPLACE FUNCTION app.revert_merge(p_log_id text, p_reason text) RETURNS app.correction_log
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE entry app.correction_log; drop_id text;
BEGIN
  SELECT * INTO entry FROM app.correction_log WHERE id = p_log_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'correction not found' USING ERRCODE = '22023'; END IF;
  IF entry.reverted_at IS NOT NULL THEN RETURN entry; END IF;
  IF entry.before->>'kind' IS DISTINCT FROM 'merge' THEN
    RAISE EXCEPTION 'not a merge correction' USING ERRCODE = '22023';
  END IF;
  drop_id := entry.before->>'redundant_id';
  UPDATE catalog.medicines SET doc = entry.before->'keep_doc' WHERE id = entry.subject_id;
  UPDATE catalog.medicines m
     SET doc = jsonb_set(m.doc, '{is_hidden}', coalesce(entry.before->'redundant_hidden', 'null'::jsonb), true)
   WHERE m.id = drop_id;
  UPDATE app.correction_log SET reverted_at = now(), revert_reason = left(coalesce(p_reason,''), 400) WHERE id = p_log_id;
  UPDATE app.data_reports SET status = 'reverted', updated_at = now() WHERE id = entry.report_id;
  INSERT INTO app.correction_outcomes(report_id, applied, reverted, verified_by) VALUES (entry.report_id, true, true, 'self_revert');
  RETURN entry;
END $$;

-- Flag, never clear. The flag remembers the value it doubted, so it can clear itself later.
CREATE OR REPLACE FUNCTION app.flag_manufacturer_unverified(p_ids text[]) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE catalog.medicines m
     SET doc = jsonb_set(m.doc, '{flags,manufacturer_unverified}',
               jsonb_build_object('value', m.doc->>'manufacturer', 'at', now()), true)
   WHERE m.id = ANY(p_ids)
     AND nullif(btrim(m.doc->>'manufacturer'), '') IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- A real manufacturer arriving later clears the flag without anyone remembering it exists:
-- the flag only stands while the field still holds the value that was doubted.
CREATE OR REPLACE FUNCTION app.recheck_manufacturer_flags() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE catalog.medicines m
     SET doc = m.doc #- '{flags,manufacturer_unverified}'
   WHERE m.doc->'flags' ? 'manufacturer_unverified'
     AND coalesce(m.doc->'flags'->'manufacturer_unverified'->>'value', '') <> coalesce(m.doc->>'manufacturer', '');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION app.merge_correction(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revert_merge(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.flag_manufacturer_unverified(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.recheck_manufacturer_flags() FROM PUBLIC;

RESET ROLE;
COMMIT;
