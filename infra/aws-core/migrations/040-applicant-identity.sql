-- 040: an applicant's verified email and name reach the account row on first touch.
--
-- Until now core.provision_user stored only provider and subject, so a person who signed up and applied straight
-- away had no email and no name anywhere: the employer's notification said "A candidate" and carried no address to
-- reply to. The claims the pool already verified now travel with the first request and fill these two columns.
-- They are never overwritten once set: a profile edit or an administrator's correction always wins.

GRANT UPDATE (email, display_name) ON core.users TO core_employer_selfserve_owner;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname = 'core' AND tablename = 'users' AND policyname = 'selfserve_fill') THEN
    CREATE POLICY selfserve_fill ON core.users FOR UPDATE TO core_employer_selfserve_owner
      USING (true) WITH CHECK (auth_provider IN ('appwrite', 'cognito') AND length(auth_subject) BETWEEN 1 AND 256 AND is_active);
  END IF;
END $$;

DROP FUNCTION IF EXISTS core.provision_user(text, text);

CREATE FUNCTION core.provision_user(provider text, subject text, email text DEFAULT NULL, display_name text DEFAULT NULL)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE uid uuid; clean_email text; clean_name text;
BEGIN
  IF provider IS NULL OR provider NOT IN ('appwrite', 'cognito') OR subject IS NULL OR length(subject) NOT BETWEEN 1 AND 256 THEN
    RETURN NULL;
  END IF;
  clean_email := CASE WHEN email IS NULL THEN NULL
    WHEN length(email) <= 320 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN lower(email) ELSE NULL END;
  clean_name := CASE WHEN display_name IS NULL THEN NULL ELSE nullif(btrim(left(display_name, 200)), '') END;
  uid := core.resolve_user(provider, subject);
  IF uid IS NULL THEN
    INSERT INTO core.users(auth_provider, auth_subject, email, display_name) VALUES (provider, subject, clean_email, clean_name)
      ON CONFLICT (auth_provider, auth_subject) DO NOTHING;
    RETURN core.resolve_user(provider, subject);
  END IF;
  -- Fill blanks only: an address or a name already on the row belongs to the person or an administrator, not to
  -- whatever a later token happens to carry.
  UPDATE core.users SET email = COALESCE(email, clean_email), display_name = COALESCE(display_name, clean_name)
    WHERE id = uid AND ((email IS NULL AND clean_email IS NOT NULL) OR (display_name IS NULL AND clean_name IS NOT NULL));
  RETURN uid;
END $$;

ALTER FUNCTION core.provision_user(text, text, text, text) OWNER TO core_employer_selfserve_owner;
REVOKE ALL ON FUNCTION core.provision_user(text, text, text, text) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['pharmalink_api','app_api','crm_api','core_employer_admin'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION core.provision_user(text,text,text,text) TO %I', r);
    END IF;
  END LOOP;
END $$;
