-- 025: the correction-loop layer that migrations 031-038 already assume exists.
--
-- These four tables and seven functions were created directly in the live database while the
-- medicine-correction loop was built; no migration ever created them. That left the chain
-- unreplayable: 031-loop-name-evidence stops at `type "app.correction_log" does not exist` on any
-- database built from 001, so a replica, a staging copy or a recovery could not be produced from
-- the repository at all.
--
-- This file documents what is actually running, not what it should have been. Every table shape,
-- check, index and function body below was read back out of the live database and is reproduced
-- as-is. If something here looks wrong, it is written down rather than quietly fixed: a migration
-- that disagrees with production is worse than none. Note two things that are genuinely odd and
-- left alone on purpose: app.adaptive_thresholds has no RLS at all, and app.data_reports carries a
-- partial unique index (data_reports_open_dupe) that makes a second open report for the same
-- subject impossible.
--
-- The two catalog roles are created here too. infra/aws-phase1/loader/index.mjs creates catalog_api
-- on first run and catalog_sync was created by hand (infra/aws-phase1/PROGRESS.md, 17:10); a
-- migration that grants to them cannot be replayed unless they exist. rds_iam is granted only when
-- the cluster provides it, which RDS does and a plain PostgreSQL cluster does not.
--
-- Order: this file must run after 001-app-schema.sql (app.doc_id, app.new_id(), app_owner, app_api)
-- and before 031-loop-name-evidence.sql. That is why it is numbered 025 and not appended after 050.

BEGIN;

-- Catalog roles: the loader's own bootstrap, repeated here so a replay does not depend on the
-- loader having run first.
DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_api') THEN CREATE ROLE catalog_api LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_sync') THEN CREATE ROLE catalog_sync LOGIN; END IF;
END$$;
GRANT USAGE ON SCHEMA catalog TO catalog_api;
ALTER ROLE catalog_api SET default_transaction_read_only = on;
DO $$BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rds_iam') THEN GRANT rds_iam TO catalog_api; END IF;
END$$;

SET LOCAL ROLE app_owner;
CREATE TABLE app.data_reports (
  id app.doc_id NOT NULL DEFAULT app.new_id(), subject_type text NOT NULL, subject_id text NOT NULL, claim jsonb NOT NULL DEFAULT '{}'::jsonb, evidence_class text NOT NULL DEFAULT 'free_text'::text, source_class text NOT NULL DEFAULT 'user'::text, reporter_id app.doc_id, confidence numeric(4,3), decision text, status text NOT NULL DEFAULT 'pending'::text, reason text, decided_at timestamp with time zone, created_at timestamp with time zone NOT NULL DEFAULT now(), updated_at timestamp with time zone NOT NULL DEFAULT now()
  , PRIMARY KEY (id)
  , CHECK ((pg_column_size(claim) <= 8000))
  , CHECK ((decision = ANY (ARRAY['auto_approved'::text, 'in_review'::text, 'rejected'::text])))
  , CHECK ((evidence_class = ANY (ARRAY['barcode_scan'::text, 'pack_photo'::text, 'typed_name'::text, 'free_text'::text, 'system'::text])))
  , CHECK (((reason IS NULL) OR (length(reason) <= 500)))
  , CHECK ((source_class = ANY (ARRAY['user'::text, 'system'::text])))
  , CHECK ((status = ANY (ARRAY['pending'::text, 'auto_approved'::text, 'in_review'::text, 'rejected'::text, 'applied'::text, 'reverted'::text])))
  , CHECK (((length(subject_id) >= 1) AND (length(subject_id) <= 200)))
  , CHECK ((subject_type = ANY (ARRAY['medicine'::text, 'barcode'::text, 'price'::text, 'company'::text, 'duplicate'::text])))
);
CREATE UNIQUE INDEX data_reports_open_dupe ON app.data_reports USING btree (subject_type, subject_id) WHERE (status = ANY (ARRAY['pending'::text, 'in_review'::text, 'auto_approved'::text]));
CREATE INDEX data_reports_status ON app.data_reports USING btree (status, created_at DESC);
CREATE INDEX data_reports_subject ON app.data_reports USING btree (subject_type, subject_id, created_at DESC);

CREATE TABLE app.correction_log (
  id app.doc_id NOT NULL DEFAULT app.new_id(), report_id app.doc_id NOT NULL, subject_type text NOT NULL, subject_id text NOT NULL, before jsonb, after jsonb, applied_by text NOT NULL DEFAULT 'app'::text, applied_at timestamp with time zone NOT NULL DEFAULT now(), reverted_at timestamp with time zone, revert_reason text
  , PRIMARY KEY (id)
  , FOREIGN KEY (report_id) REFERENCES app.data_reports(id)
);

CREATE TABLE app.correction_outcomes (
  id app.doc_id NOT NULL DEFAULT app.new_id(), report_id app.doc_id NOT NULL, applied boolean NOT NULL, reverted boolean NOT NULL DEFAULT false, verified_by text, at timestamp with time zone NOT NULL DEFAULT now(), excluded boolean NOT NULL DEFAULT false, excluded_reason text
  , PRIMARY KEY (id)
  , FOREIGN KEY (report_id) REFERENCES app.data_reports(id)
);

CREATE TABLE app.adaptive_thresholds (
  name text NOT NULL, value numeric(6,4) NOT NULL, rationale text, sample_size integer NOT NULL DEFAULT 0, updated_at timestamp with time zone NOT NULL DEFAULT now()
  , PRIMARY KEY (name)
);

CREATE OR REPLACE FUNCTION app.auto_applicable(p_report app.data_reports)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_report.subject_type IN ('duplicate','barcode')
$function$;

CREATE OR REPLACE FUNCTION app.decide_report(p_id text)
 RETURNS app.data_reports
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r app.data_reports;
  v_conf numeric;
  v_t_auto numeric := app.threshold('t_auto');
  v_t_review numeric := app.threshold('t_review');
  v_decision text;
  v_reason text;
BEGIN
  SELECT * INTO r FROM app.data_reports WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'report not found' USING ERRCODE = '22023'; END IF;
  IF r.status <> 'pending' THEN RETURN r; END IF;

  v_conf := app.report_confidence(r);
  IF v_conf >= v_t_auto AND app.auto_applicable(r) THEN
    v_decision := 'auto_approved';
    v_reason := format('confidence %s >= t_auto %s and class %s is auto-applicable', v_conf, v_t_auto, r.subject_type);
  ELSIF v_conf >= v_t_review THEN
    v_decision := 'in_review';
    v_reason := format('confidence %s sits between t_review %s and t_auto %s', v_conf, v_t_review, v_t_auto);
  ELSE
    v_decision := 'rejected';
    v_reason := format('confidence %s below t_review %s', v_conf, v_t_review);
  END IF;

  UPDATE app.data_reports d
     SET confidence = v_conf, decision = v_decision, status = v_decision, reason = v_reason,
         decided_at = now(), updated_at = now()
   WHERE d.id = p_id
   RETURNING d.* INTO r;
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION app.evidence_weight(p_class text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE p_class
    WHEN 'barcode_scan' THEN 1.000
    WHEN 'system' THEN 0.900
    WHEN 'pack_photo' THEN 0.800
    WHEN 'typed_name' THEN 0.600
    ELSE 0.400 END::numeric
$function$;

CREATE OR REPLACE FUNCTION app.file_report(p_subject_type text, p_subject_id text, p_claim jsonb, p_evidence text, p_source text, p_reporter text)
 RETURNS app.data_reports
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE r app.data_reports;
BEGIN
  INSERT INTO app.data_reports(subject_type, subject_id, claim, evidence_class, source_class, reporter_id)
  VALUES (p_subject_type, p_subject_id, coalesce(p_claim, '{}'::jsonb), p_evidence, p_source, p_reporter)
  RETURNING * INTO r;
  RETURN app.decide_report(r.id);
END $function$;

CREATE OR REPLACE FUNCTION app.report_confidence(p_report app.data_reports)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  trust numeric;
  corroboration integer;
  agree numeric;
  rows_agreeing integer;
  score numeric;
BEGIN
  SELECT coalesce(st.score, 0.500) INTO trust
    FROM app.source_trust st
   WHERE st.source_key = CASE WHEN p_report.source_class = 'system' THEN 'system'
                              ELSE coalesce(p_report.reporter_id, 'anonymous') END;
  trust := coalesce(trust, 0.500);

  SELECT count(DISTINCT coalesce(r.reporter_id, 'system')) INTO corroboration
    FROM app.data_reports r
   WHERE r.subject_type = p_report.subject_type AND r.subject_id = p_report.subject_id
     AND r.created_at > now() - interval '30 days' AND r.id <> p_report.id;

  rows_agreeing := coalesce((p_report.claim->>'count')::int, 0);
  IF p_report.subject_type = 'duplicate' AND coalesce((p_report.claim->>'exact')::boolean, false) THEN
    agree := least(1.0, 0.7 + 0.1 * least(3, rows_agreeing));
  ELSE
    agree := least(1.0, 0.5 + 0.15 * corroboration);
  END IF;

  score := 0.45 * trust + 0.25 * app.evidence_weight(p_report.evidence_class) + 0.20 * agree
         + 0.10 * CASE WHEN p_report.source_class = 'system' THEN 0.7 ELSE 0.6 END;
  RETURN round(least(1.0, greatest(0.0, score)), 3);
END $function$;

CREATE OR REPLACE FUNCTION app.revert_correction(p_log_id text, p_reason text)
 RETURNS app.correction_log
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE entry app.correction_log; item jsonb; restored integer := 0;
BEGIN
  SELECT * INTO entry FROM app.correction_log WHERE id = p_log_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'correction not found' USING ERRCODE = '22023'; END IF;
  IF entry.reverted_at IS NOT NULL THEN RETURN entry; END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(entry.before->'hidden', '[]'::jsonb)) LOOP
    UPDATE catalog.medicines m
       SET doc = jsonb_set(m.doc, '{is_hidden}', coalesce(item->'is_hidden', 'false'::jsonb), true)
     WHERE m.id = item->>'id';
    restored := restored + 1;
  END LOOP;

  UPDATE app.correction_log SET reverted_at = now(), revert_reason = left(coalesce(p_reason,''), 400) WHERE id = p_log_id;
  UPDATE app.data_reports SET status = 'reverted', updated_at = now() WHERE id = entry.report_id;
  INSERT INTO app.correction_outcomes(report_id, applied, reverted, verified_by) VALUES (entry.report_id, true, true, 'self_revert');
  RETURN entry;
END $function$;

CREATE OR REPLACE FUNCTION app.threshold(p_name text)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT value FROM app.adaptive_thresholds WHERE name = p_name
$function$;

-- Grants as they exist live: app_api may read the tables and execute the functions; app_owner owns them.
GRANT SELECT ON app.data_reports, app.correction_log, app.correction_outcomes, app.adaptive_thresholds TO app_api;
GRANT EXECUTE ON FUNCTION app.auto_applicable(app.data_reports) TO app_api;
GRANT EXECUTE ON FUNCTION app.decide_report(text) TO app_api;
GRANT EXECUTE ON FUNCTION app.evidence_weight(text) TO app_api;
GRANT EXECUTE ON FUNCTION app.file_report(text, text, jsonb, text, text, text) TO app_api;
GRANT EXECUTE ON FUNCTION app.report_confidence(app.data_reports) TO app_api;
GRANT EXECUTE ON FUNCTION app.revert_correction(text, text) TO app_api;
GRANT EXECUTE ON FUNCTION app.threshold(text) TO app_api;

COMMIT;
