-- The delegation screen must say who each delegate is. A delegate added by email resolves to a user id, and
-- app.user_access may have no row for that account, so the email is kept on the delegation itself.
BEGIN;
SET LOCAL ROLE app_owner;

ALTER TABLE app.commission_delegates ADD COLUMN IF NOT EXISTS email text;

UPDATE app.commission_delegates d
   SET email = u.email
  FROM app.user_access u
 WHERE u.user_id = d.user_id
   AND d.email IS NULL
   AND u.email IS NOT NULL;

GRANT SELECT (email), INSERT (email), UPDATE (email) ON app.commission_delegates TO app_api;

RESET ROLE;
COMMIT;
