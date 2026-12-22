-- 055: core.erase_user tells core's audit triggers who is acting.
--
-- 053's erase failed on its first real run with "null value in column actor_id of relation audit violates not-null
-- constraint". core.audit is written by triggers on the identity tables and they stamp core.current_user_id(), which
-- reads msh.user_id - a setting only the phase2 request path ever set. core.erase_user therefore ran with no actor and
-- the first write aborted the whole erase, which is why 054's policies alone still answered 500.
--
-- The fix is one line: the function sets msh.user_id to the user it is erasing, transaction-local, before it writes.
-- The audit rows that result record the person as the actor of their own deletion, which is what happened. Nothing else
-- about the function changes.
BEGIN;

SET LOCAL ROLE core_owner;

CREATE OR REPLACE FUNCTION core.erase_user(p_subject text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  uid uuid;
  first_uid uuid;
  n integer;
  memberships integer := 0;
  roles integer := 0;
  ext integer := 0;
  grants integer := 0;
  users integer := 0;
  out jsonb := '{}'::jsonb;
BEGIN
  IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'erase_user needs an auth subject' USING ERRCODE = '22023';
  END IF;
  -- Every core identity row keyed to this subject. Normally one; a subject that exists under two providers is the
  -- same person and both rows go.
  FOR uid IN SELECT id FROM core.users WHERE auth_subject = p_subject LOOP
    IF first_uid IS NULL THEN first_uid := uid; END IF;
    -- core's audit triggers stamp core.current_user_id() on every write, and it is NULL unless the transaction
    -- says who is acting. Without this the first membership write fails on core.audit.actor_id and the whole erase
    -- rolls back - the 500 the 053 test produced. The actor recorded is the person being erased, which is the truth:
    -- this transaction is their own request.
    PERFORM set_config('msh.user_id', uid::text, true);

    DELETE FROM core.external_ids WHERE kind = 'membership'
      AND core_id IN (SELECT id FROM core.memberships WHERE user_id = uid);
    GET DIAGNOSTICS n = ROW_COUNT; ext := ext + n;
    DELETE FROM core.external_ids WHERE kind = 'user' AND core_id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; ext := ext + n;

    DELETE FROM core.module_roles WHERE membership_id IN (SELECT id FROM core.memberships WHERE user_id = uid);
    GET DIAGNOSTICS n = ROW_COUNT; roles := roles + n;

    DELETE FROM core.memberships WHERE user_id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; memberships := memberships + n;

    DELETE FROM core.platform_roles WHERE user_id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; grants := grants + n;

    UPDATE core.users
       SET is_active = false,
           email = NULL,
           display_name = NULL,
           auth_subject = 'deleted:' || uid::text,
           updated_at = now()
     WHERE id = uid;
    GET DIAGNOSTICS n = ROW_COUNT; users := users + n;
  END LOOP;

  out := jsonb_build_object('user_id', first_uid, 'users_anonymised', users,
                            'memberships_deleted', memberships, 'module_roles_deleted', roles,
                            'platform_roles_deleted', grants, 'external_ids_deleted', ext);
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION core.erase_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.erase_user(text) TO app_owner;

COMMIT;
