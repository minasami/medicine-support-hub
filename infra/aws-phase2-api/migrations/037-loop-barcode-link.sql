-- Barcode links: the correction that gives a scanned pack a catalog id.
--
-- Exact by construction: a stock row links only when its barcode matches exactly one visible
-- medicine. Zero matches and more than one match both refuse, so the resolver can never pick
-- between two products that share a barcode.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.barcode_match_count(p_barcode text) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::int FROM catalog.medicines m
   WHERE btrim(m.doc->>'barcode') = btrim(p_barcode)
     AND coalesce(m.doc->>'is_hidden', 'false') <> 'true'
     AND nullif(btrim(p_barcode), '') IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION app.detect_barcode_links(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE r record; filed integer := 0; seen integer := 0; hit text;
BEGIN
  FOR r IN
    SELECT s.id, btrim(s.barcode) AS barcode, app.barcode_match_count(s.barcode) AS matches,
           (SELECT m.id FROM catalog.medicines m
             WHERE btrim(m.doc->>'barcode') = btrim(s.barcode) AND coalesce(m.doc->>'is_hidden','false') <> 'true' LIMIT 1) AS catalog_id
      FROM app.pharmacy_stock s
     WHERE s.catalog_id IS NULL AND nullif(btrim(s.barcode), '') IS NOT NULL
     ORDER BY s.id
     LIMIT p_limit
  LOOP
    seen := seen + 1;
    CONTINUE WHEN r.matches <> 1;
    BEGIN
      PERFORM app.file_report('barcode', r.id,
        jsonb_build_object('barcode', r.barcode, 'catalog_id', r.catalog_id, 'matches', r.matches, 'exact', true),
        'barcode_scan', 'system', NULL);
      filed := filed + 1;
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
  END LOOP;
  RETURN jsonb_build_object('stock_rows_scanned', seen, 'reports_filed', filed);
END $$;

CREATE OR REPLACE FUNCTION app.link_barcode(p_report_id text) RETURNS app.correction_log
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE r app.data_reports; entry app.correction_log; before_id text; cat text; hits integer;
BEGIN
  IF NOT app.apply_allowed() THEN
    RAISE EXCEPTION 'no live apply lease: catalog writes refused' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM app.data_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'auto_approved' THEN
    RAISE EXCEPTION 'only an auto-approved report can be linked' USING ERRCODE = '22023';
  END IF;
  IF r.subject_type <> 'barcode' THEN
    RAISE EXCEPTION 'not a barcode report' USING ERRCODE = '22023';
  END IF;

  cat := r.claim->>'catalog_id';
  hits := app.barcode_match_count(r.claim->>'barcode');
  IF hits <> 1 OR cat IS NULL THEN
    RAISE EXCEPTION 'barcode % matches % medicines, refusing to link', r.claim->>'barcode', hits USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM catalog.medicines m WHERE m.id = cat AND btrim(m.doc->>'barcode') = btrim(r.claim->>'barcode')) THEN
    RAISE EXCEPTION 'catalog id % does not carry barcode %', cat, r.claim->>'barcode' USING ERRCODE = '22023';
  END IF;

  SELECT catalog_id INTO before_id FROM app.pharmacy_stock WHERE id = r.subject_id FOR UPDATE;
  IF before_id IS NOT NULL THEN
    RAISE EXCEPTION 'stock row % is already linked to %', r.subject_id, before_id USING ERRCODE = '22023';
  END IF;

  UPDATE app.pharmacy_stock SET catalog_id = cat, updated_at = now() WHERE id = r.subject_id;

  INSERT INTO app.correction_log(report_id, subject_type, subject_id, before, after)
  VALUES (r.id, 'barcode', r.subject_id,
          jsonb_build_object('kind', 'barcode_link', 'catalog_id', before_id, 'barcode', r.claim->>'barcode'),
          jsonb_build_object('kind', 'barcode_link', 'catalog_id', cat, 'barcode', r.claim->>'barcode'))
  RETURNING * INTO entry;

  UPDATE app.data_reports SET status = 'applied', updated_at = now() WHERE id = r.id;
  RETURN entry;
END $$;

CREATE OR REPLACE FUNCTION app.revert_barcode_link(p_log_id text, p_reason text) RETURNS app.correction_log
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE entry app.correction_log;
BEGIN
  SELECT * INTO entry FROM app.correction_log WHERE id = p_log_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'correction not found' USING ERRCODE = '22023'; END IF;
  IF entry.reverted_at IS NOT NULL THEN RETURN entry; END IF;
  IF entry.before->>'kind' IS DISTINCT FROM 'barcode_link' THEN
    RAISE EXCEPTION 'not a barcode link' USING ERRCODE = '22023';
  END IF;
  UPDATE app.pharmacy_stock SET catalog_id = entry.before->>'catalog_id', updated_at = now() WHERE id = entry.subject_id;
  UPDATE app.correction_log SET reverted_at = now(), revert_reason = left(coalesce(p_reason,''), 400) WHERE id = p_log_id;
  UPDATE app.data_reports SET status = 'reverted', updated_at = now() WHERE id = entry.report_id;
  INSERT INTO app.correction_outcomes(report_id, applied, reverted, verified_by) VALUES (entry.report_id, true, true, 'self_revert');
  RETURN entry;
END $$;

REVOKE ALL ON FUNCTION app.barcode_match_count(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.detect_barcode_links(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.link_barcode(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revert_barcode_link(text,text) FROM PUBLIC;

RESET ROLE;
COMMIT;
