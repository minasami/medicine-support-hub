-- Least-privilege DB role for the search-alias Lambdas (API + nightly job). NOT APPLIED.
-- Apply after 001-search-aliases.sql, as the master user (loader Lambda {"sql": ...} route, like 002/003).
-- IAM auth only (no password); the Lambdas connect as search_api with an RDS IAM token.
DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'search_api') THEN CREATE ROLE search_api LOGIN; END IF; END$$;
GRANT rds_iam TO search_api;
ALTER ROLE search_api SET statement_timeout = '20s';
ALTER ROLE search_api SET idle_in_transaction_session_timeout = '30s';

-- Daily server salt for anon hashes (rotated daily, old rows deleted by the nightly job).
CREATE TABLE IF NOT EXISTS search.daily_salt (day date PRIMARY KEY, salt text NOT NULL DEFAULT gen_random_uuid()::text);

REVOKE ALL ON SCHEMA search FROM PUBLIC;
GRANT USAGE ON SCHEMA search TO search_api;
-- API: insert signals/suggestions, read approved/queue, reviewer updates. Nightly: aggregate, promote/demote, purge.
GRANT SELECT, INSERT, UPDATE ON search.aliases TO search_api;                 -- no DELETE: aliases are never hard-deleted
GRANT SELECT, INSERT, UPDATE ON search.alias_stats_daily TO search_api;
GRANT SELECT, INSERT, DELETE ON search.click_signals TO search_api;          -- DELETE only for the 7-day purge
GRANT SELECT, INSERT, UPDATE, DELETE ON search.rate_limits TO search_api;
GRANT SELECT, INSERT, DELETE ON search.daily_salt TO search_api;
GRANT SELECT, INSERT ON search.alias_audit TO search_api;                    -- append-only: no UPDATE/DELETE
GRANT USAGE ON SEQUENCE search.alias_audit_id_seq TO search_api;
-- Read-only catalog access for the safety gate (ingredients of target products). Nothing else in catalog.
GRANT USAGE ON SCHEMA catalog TO search_api;
GRANT SELECT ON catalog.medicines TO search_api;
