-- 044: the b2b_buyers `extra` permission on its own.
--
-- 043 granted INSERT/UPDATE on `extra` to the API role and, in the same file, restored one person's platform
-- admin grant by email. The second half is environment-specific: a test database has no such account, and 043
-- raises rather than granting nobody, so a test that replays the migrations cannot include it. This file is the
-- permission alone - idempotent, and already in force in production through 043 - so the handler's own tests
-- can run against the same grants the live API runs with.
BEGIN;
SET LOCAL ROLE app_owner;
GRANT INSERT (extra), UPDATE (extra) ON app.b2b_buyers TO app_api;
RESET ROLE;
COMMIT;
