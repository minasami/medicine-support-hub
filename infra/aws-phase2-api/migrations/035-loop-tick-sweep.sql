-- The loop tick now sweeps the apply lease before it does anything else, and it applies only
-- while a lease is live. A crashed batch therefore cannot leave the catalog writable: the next
-- tick turns the switch off and reports what it cleared.
BEGIN;
SET LOCAL ROLE app_owner;

CREATE OR REPLACE FUNCTION app.loop_tick(p_limit integer DEFAULT 25) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE detected jsonb; applied integer := 0; r record; adapted jsonb; failed integer := 0; swept jsonb;
BEGIN
  swept := app.apply_lease_sweep();
  detected := app.detect_duplicate_medicines(p_limit);
  IF app.apply_allowed() THEN
    FOR r IN SELECT id FROM app.data_reports WHERE status = 'auto_approved' ORDER BY decided_at LIMIT p_limit LOOP
      BEGIN
        PERFORM app.apply_correction(r.id);
        applied := applied + 1;
      EXCEPTION WHEN others THEN failed := failed + 1;
      END;
    END LOOP;
  END IF;
  adapted := app.adapt_thresholds();
  RETURN jsonb_build_object('swept', swept, 'detected', detected, 'applied', applied, 'failed', failed, 'adapted', adapted);
END $$;

REVOKE ALL ON FUNCTION app.loop_tick(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.loop_tick(integer) TO app_api;

RESET ROLE;
COMMIT;
