-- A name that normalizes to digits only is not evidence that two products are the same thing.
-- app.norm_name kept [a-z0-9] only, so a pure-Arabic name collapsed to its digits: "تيتاجام 1 امبول"
-- and "منظم جرعات دواء اسبوعي 1 جرعة" both became "1" and the subset rule merged them.
-- Keep every script's letters, and refuse any pair whose normalized name is too short or has no letter.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.norm_name(value text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT btrim(regexp_replace(lower(coalesce(value, '')), '[^\w]+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION app.name_usable(value text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT length(app.norm_name(value)) >= 4 AND app.norm_name(value) !~ '^[0-9 ]+$'
$$;

REVOKE ALL ON FUNCTION app.name_usable(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.detect_duplicate_medicines(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pair record; filed integer := 0; seen integer := 0;
BEGIN
  FOR pair IN
    SELECT keep.id AS keep_id, drop_.id AS drop_id, app.norm_name(keep.doc->>'name_en') AS norm
      FROM catalog.medicines keep
      JOIN catalog.medicines drop_ ON drop_.id <> keep.id
        AND app.norm_name(drop_.doc->>'name_en') = app.norm_name(keep.doc->>'name_en')
        AND app.norm_name(drop_.doc->>'name_ar') = app.norm_name(keep.doc->>'name_ar')
     WHERE keep.doc->>'name_en' IS NOT NULL AND length(btrim(keep.doc->>'name_en')) > 3
       AND app.name_usable(keep.doc->>'name_en') AND app.name_usable(keep.doc->>'name_ar')
       AND app.name_usable(drop_.doc->>'name_en') AND app.name_usable(drop_.doc->>'name_ar')
       AND coalesce((keep.doc->>'is_hidden')::text, 'false') <> 'true'
       AND coalesce((drop_.doc->>'is_hidden')::text, 'false') <> 'true'
       AND coalesce(nullif(btrim(drop_.doc->>'manufacturer'), ''), keep.doc->>'manufacturer') = coalesce(keep.doc->>'manufacturer', '')
       AND coalesce(nullif(btrim(drop_.doc->>'category'), ''), keep.doc->>'category') = coalesce(keep.doc->>'category', '')
       AND coalesce(nullif(btrim(drop_.doc->>'strength'), ''), keep.doc->>'strength') = coalesce(keep.doc->>'strength', '')
       AND coalesce(nullif(btrim(drop_.doc->>'barcode'), ''), keep.doc->>'barcode') = coalesce(keep.doc->>'barcode', '')
       AND (nullif(btrim(drop_.doc->>'manufacturer'), '') IS NULL OR nullif(btrim(drop_.doc->>'category'), '') IS NULL
            OR nullif(btrim(drop_.doc->>'strength'), '') IS NULL OR nullif(btrim(drop_.doc->>'barcode'), '') IS NULL)
       AND keep.id < drop_.id
     ORDER BY 1
     LIMIT p_limit
  LOOP
    seen := seen + 1;
    BEGIN
      PERFORM app.file_report('duplicate', pair.keep_id,
        jsonb_build_object('exact', true, 'redundant_id', pair.drop_id,
                           'duplicate_ids_sample', to_jsonb(ARRAY[pair.keep_id, pair.drop_id]),
                           'normalized_name', pair.norm, 'count', 2),
        'system', 'system', NULL);
      filed := filed + 1;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;
  RETURN jsonb_build_object('pairs_scanned', seen, 'reports_filed', filed);
END $$;

CREATE OR REPLACE FUNCTION app.apply_correction(p_report_id text) RETURNS app.correction_log
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r app.data_reports; entry app.correction_log; ids text[]; keep text; before_state jsonb;
BEGIN
  IF app.threshold('apply_enabled') < 1 THEN
    RAISE EXCEPTION 'catalog writes are switched off (apply_enabled = 0)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM app.data_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'auto_approved' THEN
    RAISE EXCEPTION 'only an auto-approved report can be applied' USING ERRCODE = '22023';
  END IF;
  IF r.subject_type <> 'duplicate' OR NOT coalesce((r.claim->>'exact')::boolean, false) THEN
    RAISE EXCEPTION 'this slice applies exact duplicate merges only' USING ERRCODE = '22023';
  END IF;

  keep := r.subject_id;
  IF r.claim ? 'redundant_id' THEN
    ids := ARRAY[r.claim->>'redundant_id'];
  ELSE
    SELECT array_agg(value) INTO ids FROM jsonb_array_elements_text(r.claim->'duplicate_ids_sample') AS value;
    ids := array_remove(ids, keep);
  END IF;
  IF ids IS NULL OR array_length(ids, 1) IS NULL THEN
    RAISE EXCEPTION 'nothing to merge' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM catalog.medicines a, catalog.medicines b
   WHERE a.id = keep AND b.id = ids[1]
     AND app.name_usable(a.doc->>'name_en') AND app.name_usable(b.doc->>'name_en')
     AND app.name_usable(a.doc->>'name_ar') AND app.name_usable(b.doc->>'name_ar')
     AND app.norm_name(a.doc->>'name_en') = app.norm_name(b.doc->>'name_en')
     AND app.norm_name(a.doc->>'name_ar') = app.norm_name(b.doc->>'name_ar');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'name evidence too weak to merge % and %', keep, ids[1] USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(jsonb_build_object('id', m.id, 'is_hidden', m.doc->'is_hidden')) INTO before_state
    FROM catalog.medicines m WHERE m.id = ANY(ids);

  UPDATE catalog.medicines m
     SET doc = jsonb_set(m.doc, '{is_hidden}', 'true'::jsonb, true)
   WHERE m.id = ANY(ids) AND coalesce((m.doc->>'is_hidden')::text, 'false') <> 'true';

  INSERT INTO app.correction_log(report_id, subject_type, subject_id, before, after)
  VALUES (r.id, r.subject_type, r.subject_id,
          jsonb_build_object('hidden', before_state, 'kept_id', keep),
          jsonb_build_object('hidden_ids', to_jsonb(ids), 'kept_id', keep))
  RETURNING * INTO entry;

  UPDATE app.data_reports SET status = 'applied', updated_at = now() WHERE id = r.id;
  INSERT INTO app.correction_outcomes(report_id, applied, reverted, verified_by) VALUES (r.id, true, false, 'auto_apply');
  RETURN entry;
END $$;

-- Reports filed under the old normalization whose pair no longer has usable name evidence.
UPDATE app.data_reports r
   SET status = 'rejected', updated_at = now(),
       reason = left(coalesce(r.reason, '') || ' | rejected: name normalization produced no usable text', 400)
  FROM catalog.medicines s, catalog.medicines d
 WHERE s.id = r.subject_id
   AND d.id = coalesce(r.claim->>'redundant_id', r.claim->'duplicate_ids_sample'->>1)
   AND r.subject_type = 'duplicate'
   AND r.status IN ('pending', 'in_review', 'auto_approved')
   AND NOT (app.name_usable(s.doc->>'name_en') AND app.name_usable(d.doc->>'name_en'));

UPDATE app.adaptive_thresholds SET value = 0, updated_at = now(),
       rationale = 'off: a bad merge reached the live catalog, fix in migration 031, dry run before re-enabling'
 WHERE name = 'apply_enabled';

RESET ROLE;
COMMIT;
