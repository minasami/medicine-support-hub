-- Three things the mass-revert incident exposed.
--
-- 1. Outcomes produced by an operator error are kept but excluded from adaptation, so the
--    precision the loop learns from is the rule's own record. The rows stay for audit.
-- 2. A bulk promotion must name the exact ids and the exact count it expects. If the count it
--    is about to change differs from the count it was asked for, it raises and the statement
--    rolls back. That makes the 155-instead-of-4 mistake impossible.
-- 3. The tick takes its own short lease, so the loop can apply on its own without a batch
--    process, and a supervised lease lets a human run a small batch while the breaker is open,
--    which is the only way real outcomes can rebuild precision after a freeze.
BEGIN;
SET LOCAL ROLE app_owner;

ALTER TABLE app.correction_outcomes ADD COLUMN IF NOT EXISTS excluded boolean NOT NULL DEFAULT false;
ALTER TABLE app.correction_outcomes ADD COLUMN IF NOT EXISTS excluded_reason text;

UPDATE app.correction_outcomes o
   SET excluded = true,
       excluded_reason = 'operator error: bulk promotion matched 155 reports when 4 were intended; reverted by hand, not by the rule'
  FROM app.correction_log l
 WHERE l.report_id = o.report_id
   AND l.revert_reason LIKE 'reverted: different barcode%';

ALTER TABLE app.apply_lease ADD COLUMN IF NOT EXISTS supervised boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION app.apply_allowed() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (app.threshold('apply_enabled') >= 1
          OR EXISTS (SELECT 1 FROM app.apply_lease WHERE id = 'current' AND supervised AND expires_at > now()))
     AND EXISTS (SELECT 1 FROM app.apply_lease WHERE id = 'current' AND expires_at > now())
$$;

CREATE OR REPLACE FUNCTION app.apply_lease_take(p_batch_id text, p_seconds integer DEFAULT 300, p_supervised boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE cur app.apply_lease; took app.apply_lease;
BEGIN
  SELECT * INTO cur FROM app.apply_lease WHERE id = 'current' FOR UPDATE;
  IF FOUND AND cur.expires_at > now() AND cur.batch_id <> p_batch_id THEN
    RAISE EXCEPTION 'apply lease held by batch % until %', cur.batch_id, cur.expires_at USING ERRCODE = '55006';
  END IF;
  INSERT INTO app.apply_lease(id, batch_id, set_at, expires_at, note, supervised)
  VALUES ('current', p_batch_id, now(), now() + make_interval(secs => greatest(p_seconds, 30)),
          CASE WHEN p_supervised THEN 'supervised run' ELSE 'batch run' END, p_supervised)
  ON CONFLICT (id) DO UPDATE SET batch_id = excluded.batch_id, set_at = excluded.set_at,
    expires_at = excluded.expires_at, note = excluded.note, supervised = excluded.supervised
  RETURNING * INTO took;
  RETURN jsonb_build_object('batch_id', took.batch_id, 'expires_at', took.expires_at, 'supervised', took.supervised);
END $$;

-- Exact ids, exact count, or nothing.
CREATE OR REPLACE FUNCTION app.promote_reports(p_ids text[], p_expected integer, p_reason text) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer; given integer;
BEGIN
  given := coalesce(array_length(p_ids, 1), 0);
  IF given = 0 THEN
    RAISE EXCEPTION 'refused: no ids given' USING ERRCODE = '22023';
  END IF;
  IF p_expected IS NULL OR given <> p_expected THEN
    RAISE EXCEPTION 'refused: % ids given, % expected', given, p_expected USING ERRCODE = '22023';
  END IF;
  UPDATE app.data_reports
     SET status = 'auto_approved', decision = 'auto_approved', decided_at = now(), updated_at = now(),
         reason = left(coalesce(reason, '') || ' | ' || coalesce(p_reason, ''), 400),
         claim = claim || jsonb_build_object('merge', true, 'exact', false)
   WHERE id = ANY(p_ids) AND status = 'in_review';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> p_expected THEN
    RAISE EXCEPTION 'refused: % rows would change, % expected', n, p_expected USING ERRCODE = '22023';
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION app.adapt_thresholds() RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  decided integer; bad integer; precision numeric; t_auto numeric; target numeric; step numeric; moved numeric; frozen numeric;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE o.reverted) INTO decided, bad
    FROM app.correction_outcomes o
   WHERE o.applied AND NOT o.excluded AND o.at > now() - interval '30 days';

  IF decided < 20 THEN
    RETURN jsonb_build_object('adapted', false, 'reason', 'not enough outcomes yet', 'decided', decided,
      'excluded', (SELECT count(*) FROM app.correction_outcomes WHERE excluded));
  END IF;

  precision := round((decided - coalesce(bad, 0))::numeric / decided, 4);
  t_auto := app.threshold('t_auto');
  target := app.threshold('precision_target');
  step := app.threshold('max_step');
  moved := CASE WHEN precision < target THEN least(step, (target - precision) / 2) ELSE -least(step, (precision - target) / 4) END;
  t_auto := round(least(0.95, greatest(0.70, t_auto + moved)), 4);

  UPDATE app.adaptive_thresholds
     SET value = t_auto, sample_size = decided, updated_at = now(),
         rationale = format('precision %s over %s outcomes; moved by %s', precision, decided, moved)
   WHERE name = 't_auto';

  frozen := app.threshold('apply_enabled');
  IF precision < 0.95 THEN
    UPDATE app.adaptive_thresholds SET value = 0, updated_at = now(),
           rationale = format('frozen: precision %s below 0.95 over %s outcomes', precision, decided)
     WHERE name = 'apply_enabled';
  ELSIF frozen < 1 THEN
    UPDATE app.adaptive_thresholds SET value = 1, updated_at = now(),
           rationale = format('unfrozen: precision %s at or above target over %s outcomes', precision, decided)
     WHERE name = 'apply_enabled';
  END IF;

  RETURN jsonb_build_object('adapted', true, 'precision', precision, 'decided', decided, 't_auto', t_auto, 'moved', moved,
    'apply_enabled', (SELECT value FROM app.adaptive_thresholds WHERE name = 'apply_enabled'));
END $$;

CREATE OR REPLACE FUNCTION app.loop_tick(p_limit integer DEFAULT 25) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE detected jsonb; applied integer := 0; r record; adapted jsonb; failed integer := 0; swept jsonb;
        lease_id text; leased boolean := false;
BEGIN
  swept := app.apply_lease_sweep();
  detected := app.detect_duplicate_medicines(p_limit);
  IF app.threshold('apply_enabled') >= 1 THEN
    lease_id := 'tick-' || to_char(now(), 'YYYYMMDDHH24MISSMS');
    BEGIN
      PERFORM app.apply_lease_take(lease_id, 120, false);
      leased := true;
    EXCEPTION WHEN others THEN leased := false;
    END;
  END IF;
  IF leased THEN
    FOR r IN SELECT id FROM app.data_reports WHERE status = 'auto_approved' ORDER BY decided_at LIMIT p_limit LOOP
      BEGIN
        PERFORM app.apply_correction(r.id);
        applied := applied + 1;
      EXCEPTION WHEN others THEN failed := failed + 1;
      END;
    END LOOP;
    PERFORM app.apply_lease_release(lease_id);
  END IF;
  adapted := app.adapt_thresholds();
  RETURN jsonb_build_object('swept', swept, 'leased', leased, 'detected', detected, 'applied', applied, 'failed', failed, 'adapted', adapted);
END $$;

REVOKE ALL ON FUNCTION app.apply_allowed() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.apply_lease_take(text,integer,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.promote_reports(text[],integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.loop_tick(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.loop_tick(integer) TO app_api;

RESET ROLE;
COMMIT;
