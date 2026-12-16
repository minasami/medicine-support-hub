-- 041: provision_user could not fill blanks on an existing row.
--
-- 040 wrote `UPDATE core.users SET email = COALESCE(email, clean_email), ...` inside a plpgsql function whose
-- parameters are named email and display_name. PostgreSQL resolves a bare column name that also matches a
-- parameter as ambiguous (42702), so every first-touch call for a row that already existed failed with a 500
-- while a brand-new row (the INSERT path, which returns before the UPDATE) worked. The column is now qualified.

CREATE OR REPLACE FUNCTION core.provision_user(provider text, subject text, email text DEFAULT NULL, display_name text DEFAULT NULL)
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
  UPDATE core.users u
     SET email = COALESCE(u.email, clean_email),
         display_name = COALESCE(u.display_name, clean_name)
   WHERE u.id = uid
     AND ((u.email IS NULL AND clean_email IS NOT NULL) OR (u.display_name IS NULL AND clean_name IS NOT NULL));
  RETURN uid;
END $$;
