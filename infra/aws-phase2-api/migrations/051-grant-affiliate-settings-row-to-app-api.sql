-- 051: app_api may execute app.affiliate_settings_row(). Production does not grant it, and the affiliate routes 403 on it.
--
-- The live affiliate routes answer 403 {"error":"Access denied"} for the owner's own admin account. That string is the
-- handler's text for a database permission error, so the database was asked which privilege is missing. One is:
--
--   has_schema_privilege('app_api', 'app', 'USAGE')                                = true
--   has_table_privilege('app_api', 'app.affiliate_partners', 'SELECT')             = true
--   has_table_privilege('app_api', 'app.affiliate_settings', 'SELECT')             = true
--   has_function_privilege('app_api', 'app.affiliate_settings_row()', 'EXECUTE')   = false
--   and the function's ACL reads [app_owner=X/app_owner]
--
-- 018-affiliate-program.sql already grants this. Its access block revokes PUBLIC on the affiliate functions and then
-- grants EXECUTE to app_api on the same list, app.affiliate_settings_row() first. The table SELECTs from that same
-- block are in production; this one grant is not, and the ACL shows the revoke landed and the grant did not. Why is
-- not recorded anywhere - the same unrecorded route that left a seven-argument app.affiliate_pay in production and
-- nowhere in the repository, which 042 had to capture afterwards.
--
-- So this file restates the line 018 carries, in 018's own style, and changes nothing else: no table grant, no policy,
-- no function body, no PUBLIC change (018's revoke already holds). GRANT is idempotent, so a re-run is a no-op.
BEGIN;
SET LOCAL ROLE app_owner;
GRANT EXECUTE ON FUNCTION app.affiliate_settings_row() TO app_api;
RESET ROLE;
COMMIT;
