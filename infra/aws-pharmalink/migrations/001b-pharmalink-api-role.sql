-- Least-privilege DB role for the Pharmalink API Lambda. NOT APPLIED. Apply after 001-pharmalink-jobs.sql as master.
-- IAM auth only (no password). NOT the table owner, NO BYPASSRLS, so every policy in 001 applies.
-- Deliberately has NO grants on any CRM / catalog / search / rx schema: a recruiter can only reach Pharmalink data.
DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pharmalink_api') THEN CREATE ROLE pharmalink_api LOGIN NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB; END IF; END$$;
ALTER ROLE pharmalink_api NOBYPASSRLS;
GRANT rds_iam TO pharmalink_api;
ALTER ROLE pharmalink_api SET statement_timeout = '10s';
ALTER ROLE pharmalink_api SET idle_in_transaction_session_timeout = '30s';

REVOKE ALL ON SCHEMA core, pharmalink FROM PUBLIC;
GRANT USAGE ON SCHEMA core, pharmalink TO pharmalink_api;
GRANT SELECT, INSERT ON core.users TO pharmalink_api;                       -- self-row only (RLS)
GRANT SELECT ON core.companies, core.memberships TO pharmalink_api;         -- membership admin stays out of this API
GRANT SELECT ON pharmalink.company_roles TO pharmalink_api;
GRANT SELECT, INSERT, UPDATE ON pharmalink.jobs TO pharmalink_api;          -- no DELETE: vacancies are closed, not deleted
GRANT SELECT, INSERT, UPDATE ON pharmalink.applications TO pharmalink_api;
GRANT SELECT, INSERT ON pharmalink.audit TO pharmalink_api;                 -- append-only
GRANT USAGE ON SEQUENCE pharmalink.audit_id_seq TO pharmalink_api;
GRANT EXECUTE ON FUNCTION pharmalink.current_user_id(), pharmalink.has_company_role(uuid, text[]),
  pharmalink.job_company(uuid), pharmalink.job_is_open(uuid) TO pharmalink_api;
