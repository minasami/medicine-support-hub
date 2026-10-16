-- Pharmalink (jobs module) on AWS RDS Postgres. NOT APPLIED. Apply as the master user (loader Lambda {"sql": ...}),
-- then 001b-pharmalink-api-role.sql. Idempotent.
-- Identity: core.users.id is the Appwrite user id, taken ONLY from the server-verified sign-in token (authorizer).
-- The API connects as the non-owner role pharmalink_api (no BYPASSRLS) and sets app.user_id per transaction;
-- every table below has RLS so company scope is enforced in Postgres as well as in the Lambda.
CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS pharmalink;

-- Shared core (used by Pharmalink now, Traklly/other modules later). Minimal on purpose.
CREATE TABLE IF NOT EXISTS core.users (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9._-]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS core.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,80}$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 2 AND 200),
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS core.memberships (
  company_id uuid NOT NULL REFERENCES core.companies(id),
  user_id text NOT NULL REFERENCES core.users(id),
  role text NOT NULL CHECK (role IN ('owner','admin','member')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id)
);

-- Pharmalink-specific roles, granted per company on top of an ACTIVE core membership.
-- recruiter: publish vacancies + review applications for that company. No CRM / other module access.
CREATE TABLE IF NOT EXISTS pharmalink.company_roles (
  company_id uuid NOT NULL,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('company_admin','recruiter')),
  granted_by text REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id, role),
  FOREIGN KEY (company_id, user_id) REFERENCES core.memberships(company_id, user_id)
);

CREATE TABLE IF NOT EXISTS pharmalink.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES core.companies(id),
  posted_by text NOT NULL REFERENCES core.users(id),
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  description text NOT NULL CHECK (length(description) BETWEEN 10 AND 10000),
  requirements text CHECK (length(requirements) <= 5000),
  employment_type text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time','part_time','contract','internship','temporary')),
  workplace_type text NOT NULL DEFAULT 'on_site' CHECK (workplace_type IN ('on_site','hybrid','remote')),
  city text CHECK (length(city) <= 120),
  country text CHECK (length(country) <= 120),
  skills text[] NOT NULL DEFAULT '{}' CHECK (cardinality(skills) <= 30),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','closed')),
  published_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_published_idx ON pharmalink.jobs (published_at DESC) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS jobs_company_idx ON pharmalink.jobs (company_id);

CREATE TABLE IF NOT EXISTS pharmalink.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES pharmalink.jobs(id),
  applicant_id text NOT NULL REFERENCES core.users(id),
  cover_note text CHECK (length(cover_note) <= 4000),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','reviewing','shortlisted','rejected','hired','withdrawn')),
  decided_by text REFERENCES core.users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, applicant_id)
);
CREATE INDEX IF NOT EXISTS applications_applicant_idx ON pharmalink.applications (applicant_id);

-- Append-only audit of changes and recruitment decisions (no UPDATE/DELETE grant to the API role).
CREATE TABLE IF NOT EXISTS pharmalink.audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id text NOT NULL REFERENCES core.users(id),
  company_id uuid REFERENCES core.companies(id),
  entity text NOT NULL CHECK (entity IN ('job','application')),
  entity_id uuid NOT NULL,
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_company_idx ON pharmalink.audit (company_id, at DESC);

-- Session identity, set by the Lambda with set_config('app.user_id', <verified id>, true) inside each transaction.
CREATE OR REPLACE FUNCTION pharmalink.current_user_id() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '') $$;

-- SECURITY DEFINER helpers (owned by the master user) so policies can check membership without recursive RLS.
CREATE OR REPLACE FUNCTION pharmalink.has_company_role(p_company uuid, p_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM core.memberships m JOIN pharmalink.company_roles r ON r.company_id = m.company_id AND r.user_id = m.user_id
    WHERE m.company_id = p_company AND m.user_id = pharmalink.current_user_id() AND m.status = 'active' AND r.role = ANY (p_roles))
$$;
CREATE OR REPLACE FUNCTION pharmalink.job_company(p_job uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT company_id FROM pharmalink.jobs WHERE id = p_job $$;
CREATE OR REPLACE FUNCTION pharmalink.job_is_open(p_job uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM pharmalink.jobs WHERE id = p_job AND status = 'published' AND (closes_at IS NULL OR closes_at > now()))
$$;
REVOKE ALL ON FUNCTION pharmalink.has_company_role(uuid, text[]), pharmalink.job_company(uuid), pharmalink.job_is_open(uuid) FROM PUBLIC;

ALTER TABLE core.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.company_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_self ON core.users;
CREATE POLICY users_self ON core.users FOR ALL USING (id = pharmalink.current_user_id()) WITH CHECK (id = pharmalink.current_user_id());
DROP POLICY IF EXISTS companies_read ON core.companies;
CREATE POLICY companies_read ON core.companies FOR SELECT USING (true);           -- public directory fields only
DROP POLICY IF EXISTS memberships_self ON core.memberships;
CREATE POLICY memberships_self ON core.memberships FOR SELECT USING (user_id = pharmalink.current_user_id());
DROP POLICY IF EXISTS roles_self ON pharmalink.company_roles;
CREATE POLICY roles_self ON pharmalink.company_roles FOR SELECT USING (user_id = pharmalink.current_user_id());

DROP POLICY IF EXISTS jobs_read ON pharmalink.jobs;
CREATE POLICY jobs_read ON pharmalink.jobs FOR SELECT
  USING (status = 'published' OR pharmalink.has_company_role(company_id, ARRAY['company_admin','recruiter']));
DROP POLICY IF EXISTS jobs_insert ON pharmalink.jobs;
CREATE POLICY jobs_insert ON pharmalink.jobs FOR INSERT
  WITH CHECK (posted_by = pharmalink.current_user_id() AND pharmalink.has_company_role(company_id, ARRAY['company_admin','recruiter']));
DROP POLICY IF EXISTS jobs_update ON pharmalink.jobs;
CREATE POLICY jobs_update ON pharmalink.jobs FOR UPDATE
  USING (pharmalink.has_company_role(company_id, ARRAY['company_admin','recruiter']))
  WITH CHECK (pharmalink.has_company_role(company_id, ARRAY['company_admin','recruiter']));

DROP POLICY IF EXISTS applications_read ON pharmalink.applications;
CREATE POLICY applications_read ON pharmalink.applications FOR SELECT
  USING (applicant_id = pharmalink.current_user_id()
         OR pharmalink.has_company_role(pharmalink.job_company(job_id), ARRAY['company_admin','recruiter']));
DROP POLICY IF EXISTS applications_insert ON pharmalink.applications;
CREATE POLICY applications_insert ON pharmalink.applications FOR INSERT
  WITH CHECK (applicant_id = pharmalink.current_user_id() AND status = 'submitted' AND pharmalink.job_is_open(job_id));
DROP POLICY IF EXISTS applications_decide ON pharmalink.applications;
CREATE POLICY applications_decide ON pharmalink.applications FOR UPDATE
  USING (pharmalink.has_company_role(pharmalink.job_company(job_id), ARRAY['company_admin','recruiter']))
  WITH CHECK (pharmalink.has_company_role(pharmalink.job_company(job_id), ARRAY['company_admin','recruiter']));

DROP POLICY IF EXISTS audit_insert ON pharmalink.audit;
CREATE POLICY audit_insert ON pharmalink.audit FOR INSERT WITH CHECK (actor_id = pharmalink.current_user_id());
DROP POLICY IF EXISTS audit_read ON pharmalink.audit;
CREATE POLICY audit_read ON pharmalink.audit FOR SELECT USING (pharmalink.has_company_role(company_id, ARRAY['company_admin']));
