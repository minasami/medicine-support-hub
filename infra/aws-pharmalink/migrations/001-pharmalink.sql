-- Run once, as the migration administrator, after the shared core contract exists.
BEGIN;
-- Fail before creating anything if the shared Traklly identity contract is absent.
SELECT id, auth_provider, auth_subject, is_active FROM core.users LIMIT 0;
SELECT id, is_active FROM core.companies LIMIT 0;
SELECT id, user_id, company_id, is_active FROM core.memberships LIMIT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pharmalink_owner') THEN
    CREATE ROLE pharmalink_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pharmalink_api') THEN
    CREATE ROLE pharmalink_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('pharmalink_owner','pharmalink_api') AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole))
     OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname IN ('pharmalink_api','pharmalink_owner')
       AND m.roleid <> COALESCE((SELECT oid FROM pg_roles WHERE rolname='rds_iam'),0)) THEN
    RAISE EXCEPTION 'Unsafe existing Pharmalink roles';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='pharmalink_owner' AND rolcanlogin) THEN
    RAISE EXCEPTION 'Owner must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='rds_iam') THEN GRANT rds_iam TO pharmalink_api; END IF;
END $$;
CREATE SCHEMA pharmalink AUTHORIZATION pharmalink_owner;
REVOKE ALL ON SCHEMA pharmalink FROM PUBLIC;
GRANT USAGE ON SCHEMA core TO pharmalink_owner, pharmalink_api;
GRANT SELECT ON core.users, core.companies, core.memberships TO pharmalink_owner, pharmalink_api;
GRANT REFERENCES ON core.users, core.companies, core.memberships TO pharmalink_owner;
SET LOCAL ROLE pharmalink_owner;
CREATE FUNCTION pharmalink.actor() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('pharmalink.user_id',true),'')::uuid
$$;
CREATE FUNCTION pharmalink.active_actor() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT FROM core.users WHERE id=pharmalink.actor() AND is_active)
$$;
CREATE TABLE pharmalink.membership_roles (
  membership_id uuid NOT NULL REFERENCES core.memberships(id),
  role text NOT NULL CHECK (role='recruiter'),
  revoked_at timestamptz,
  PRIMARY KEY(membership_id,role)
);
ALTER TABLE pharmalink.membership_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.membership_roles FORCE ROW LEVEL SECURITY;
CREATE POLICY own_roles ON pharmalink.membership_roles FOR SELECT TO pharmalink_api USING (
  pharmalink.active_actor() AND EXISTS(SELECT FROM core.memberships m JOIN core.companies c ON c.id=m.company_id
    WHERE m.id=membership_id AND m.user_id=pharmalink.actor() AND m.is_active AND c.is_active)
);
CREATE FUNCTION pharmalink.can_recruit(company uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT pharmalink.active_actor() AND EXISTS (
   SELECT FROM core.memberships m JOIN core.companies c ON c.id=m.company_id
   JOIN pharmalink.membership_roles r ON r.membership_id=m.id
   WHERE m.user_id=pharmalink.actor() AND m.company_id=company AND m.is_active AND c.is_active
   AND r.role='recruiter' AND r.revoked_at IS NULL)
$$;
CREATE TABLE pharmalink.jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES core.companies(id),
 created_by uuid NOT NULL REFERENCES core.users(id),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
 description text NOT NULL CHECK(length(description) BETWEEN 1 AND 20000),
 status text NOT NULL DEFAULT 'published' CHECK(status IN ('published','closed')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,company_id)
);
CREATE TABLE pharmalink.applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_id uuid NOT NULL, company_id uuid NOT NULL REFERENCES core.companies(id),
 applicant_id uuid NOT NULL REFERENCES core.users(id),
 cover_note text NOT NULL DEFAULT '' CHECK(length(cover_note)<=20000),
 status text NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','reviewing','shortlisted','rejected')),
 reviewed_by uuid REFERENCES core.users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(job_id,company_id) REFERENCES pharmalink.jobs(id,company_id), UNIQUE(job_id,applicant_id)
);
CREATE TABLE pharmalink.audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES core.companies(id),
 actor_id uuid NOT NULL REFERENCES core.users(id), entity_id uuid NOT NULL,
 action text NOT NULL, details jsonb NOT NULL DEFAULT '{}', at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE pharmalink.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.applications FORCE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.audit FORCE ROW LEVEL SECURITY;
CREATE POLICY jobs_read ON pharmalink.jobs FOR SELECT TO pharmalink_api USING (
 pharmalink.active_actor() AND EXISTS(SELECT FROM core.companies WHERE id=company_id AND is_active)
 AND (status='published' OR pharmalink.can_recruit(company_id)));
CREATE POLICY jobs_publish ON pharmalink.jobs FOR INSERT TO pharmalink_api WITH CHECK (
 created_by=pharmalink.actor() AND status='published' AND pharmalink.can_recruit(company_id));
CREATE POLICY applications_read ON pharmalink.applications FOR SELECT TO pharmalink_api USING (
 pharmalink.active_actor() AND (applicant_id=pharmalink.actor() OR pharmalink.can_recruit(company_id)));
CREATE POLICY applications_apply ON pharmalink.applications FOR INSERT TO pharmalink_api WITH CHECK (
 pharmalink.active_actor() AND applicant_id=pharmalink.actor() AND status='submitted' AND reviewed_by IS NULL
 AND EXISTS(SELECT FROM pharmalink.jobs j WHERE j.id=job_id AND j.company_id=applications.company_id AND j.status='published'));
CREATE POLICY applications_review ON pharmalink.applications FOR UPDATE TO pharmalink_api
 USING(pharmalink.can_recruit(company_id)) WITH CHECK(pharmalink.can_recruit(company_id) AND reviewed_by=pharmalink.actor());
CREATE POLICY audit_read ON pharmalink.audit FOR SELECT TO pharmalink_api USING (
 pharmalink.active_actor() AND (actor_id=pharmalink.actor() OR pharmalink.can_recruit(company_id)));
-- Trigger owner can append even under FORCE RLS; API cannot write audit directly.
CREATE POLICY audit_append ON pharmalink.audit FOR INSERT TO pharmalink_owner WITH CHECK(true);
CREATE FUNCTION pharmalink.record_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pharmalink AS $$ BEGIN
 IF TG_TABLE_NAME='applications' AND TG_OP='UPDATE' THEN NEW.updated_at=now(); END IF;
 INSERT INTO pharmalink.audit(company_id,actor_id,entity_id,action,details)
 VALUES(NEW.company_id,pharmalink.actor(),NEW.id,TG_TABLE_NAME||'.'||lower(TG_OP),jsonb_build_object('status',NEW.status));
 RETURN NEW;
END $$;
CREATE TRIGGER jobs_audit BEFORE INSERT ON pharmalink.jobs FOR EACH ROW EXECUTE FUNCTION pharmalink.record_change();
CREATE TRIGGER applications_audit BEFORE INSERT OR UPDATE ON pharmalink.applications FOR EACH ROW EXECUTE FUNCTION pharmalink.record_change();
CREATE INDEX jobs_published ON pharmalink.jobs(created_at DESC,id) WHERE status='published';
CREATE INDEX applications_company_job ON pharmalink.applications(company_id,job_id);
CREATE INDEX audit_company_time ON pharmalink.audit(company_id,at DESC);
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pharmalink FROM PUBLIC;
GRANT USAGE ON SCHEMA pharmalink TO pharmalink_api;
GRANT EXECUTE ON FUNCTION pharmalink.actor(),pharmalink.active_actor(),pharmalink.can_recruit(uuid) TO pharmalink_api;
GRANT SELECT ON ALL TABLES IN SCHEMA pharmalink TO pharmalink_api;
GRANT INSERT(company_id,created_by,title,description) ON pharmalink.jobs TO pharmalink_api;
GRANT INSERT(job_id,company_id,applicant_id,cover_note) ON pharmalink.applications TO pharmalink_api;
GRANT UPDATE(status,reviewed_by) ON pharmalink.applications TO pharmalink_api;
RESET ROLE;
COMMIT;
