-- The switch that lets the loop write to the live catalog must not depend on a process
-- exiting cleanly. A batch now takes a lease: apply_enabled is only honoured while a lease
-- with an unexpired deadline is held, and the sweep resets apply_enabled to 0 as soon as the
-- lease lapses. A crash therefore leaves the catalog unwritable without anyone noticing.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE TABLE IF NOT EXISTS app.apply_lease (
  id text PRIMARY KEY DEFAULT 'current',
  batch_id text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  note text
);

CREATE OR REPLACE FUNCTION app.apply_allowed() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.threshold('apply_enabled') >= 1
     AND EXISTS (SELECT 1 FROM app.apply_lease WHERE id = 'current' AND expires_at > now())
$$;

CREATE OR REPLACE FUNCTION app.apply_lease_take(p_batch_id text, p_seconds integer DEFAULT 300) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE cur app.apply_lease; took app.apply_lease;
BEGIN
  SELECT * INTO cur FROM app.apply_lease WHERE id = 'current' FOR UPDATE;
  IF FOUND AND cur.expires_at > now() AND cur.batch_id <> p_batch_id THEN
    RAISE EXCEPTION 'apply lease held by batch % until %', cur.batch_id, cur.expires_at USING ERRCODE = '55006';
  END IF;
  INSERT INTO app.apply_lease(id, batch_id, set_at, expires_at, note)
  VALUES ('current', p_batch_id, now(), now() + make_interval(secs => greatest(p_seconds, 30)), 'batch run')
  ON CONFLICT (id) DO UPDATE SET batch_id = excluded.batch_id, set_at = excluded.set_at,
    expires_at = excluded.expires_at, note = excluded.note
  RETURNING * INTO took;
  UPDATE app.adaptive_thresholds SET value = 1, updated_at = now(),
         rationale = 'on: held by apply lease batch ' || p_batch_id WHERE name = 'apply_enabled';
  RETURN jsonb_build_object('batch_id', took.batch_id, 'expires_at', took.expires_at);
END $$;

CREATE OR REPLACE FUNCTION app.apply_lease_release(p_batch_id text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
  DELETE FROM app.apply_lease WHERE id = 'current' AND batch_id = p_batch_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE app.adaptive_thresholds SET value = 0, updated_at = now(),
         rationale = 'off: apply lease released by ' || p_batch_id WHERE name = 'apply_enabled';
  RETURN n > 0;
END $$;

-- Called at the start of every batch and every loop tick. A lapsed lease turns the switch off.
CREATE OR REPLACE FUNCTION app.apply_lease_sweep() RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE cur app.apply_lease; cleared boolean := false;
BEGIN
  SELECT * INTO cur FROM app.apply_lease WHERE id = 'current';
  IF NOT FOUND THEN
    IF app.threshold('apply_enabled') >= 1 THEN
      UPDATE app.adaptive_thresholds SET value = 0, updated_at = now(),
             rationale = 'off: apply_enabled set without a lease' WHERE name = 'apply_enabled';
      cleared := true;
    END IF;
  ELSIF cur.expires_at <= now() THEN
    DELETE FROM app.apply_lease WHERE id = 'current';
    UPDATE app.adaptive_thresholds SET value = 0, updated_at = now(),
           rationale = 'off: apply lease for ' || cur.batch_id || ' expired ' || cur.expires_at WHERE name = 'apply_enabled';
    cleared := true;
  END IF;
  RETURN jsonb_build_object('cleared', cleared, 'apply_allowed', app.apply_allowed(),
    'batch', (SELECT batch_id FROM app.apply_lease WHERE id = 'current'),
    'expires_at', (SELECT expires_at FROM app.apply_lease WHERE id = 'current'));
END $$;

CREATE OR REPLACE FUNCTION app.merge_correction(p_report_id text) RETURNS app.correction_log
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r app.data_reports; entry app.correction_log; keep_id text; drop_id text;
  keep_doc jsonb; drop_doc jsonb; merged jsonb; copied text[] := ARRAY[]::text[]; k text; v jsonb;
BEGIN
  IF NOT app.apply_allowed() THEN
    RAISE EXCEPTION 'no live apply lease: catalog writes refused' USING ERRCODE = '42501';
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

REVOKE ALL ON FUNCTION app.apply_allowed() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.apply_lease_take(text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.apply_lease_release(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.apply_lease_sweep() FROM PUBLIC;

-- The switch alone is no longer enough: any leftover apply_enabled = 1 with no lease is cleared.
SELECT app.apply_lease_sweep();

RESET ROLE;
COMMIT;
