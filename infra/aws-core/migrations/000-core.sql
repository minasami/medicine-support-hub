-- MSH shared core contract (schema `core`). NOT APPLIED. Run once as the migration administrator.
-- Consumed by every module (crm, pharmalink, patient). Module migrations must NOT create their own
-- user/company/membership/role tables; they reference these and call the core.* helper functions.
-- Contract version: 1 (docs/architecture/msh-unified-core.md).
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='core_owner') THEN
    CREATE ROLE core_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='core_owner' AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'Unsafe existing core_owner role';
  END IF;
END $$;
CREATE SCHEMA core AUTHORIZATION core_owner;
REVOKE ALL ON SCHEMA core FROM PUBLIC;
SET LOCAL ROLE core_owner;

-- Identity. auth_subject is the IdP subject (today: Appwrite user $id). Never deleted; deactivate instead.
CREATE TABLE core.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_provider text NOT NULL CHECK (auth_provider IN ('appwrite','cognito')),
  auth_subject text NOT NULL CHECK (length(auth_subject) BETWEEN 1 AND 256),
  email text CHECK (email IS NULL OR length(email) <= 320),
  display_name text CHECK (display_name IS NULL OR length(display_name) <= 200),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (auth_provider, auth_subject)
);
-- Companies: pharmacies, distributors, manufacturers, employers. Only 'verified' is active.
CREATE TABLE core.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('pharmacy','distributor','manufacturer','employer','training_provider')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended','closed')),
  is_active boolean GENERATED ALWAYS AS (status = 'verified') STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Membership = a user belongs to a company. Status confirmed|revoked; never deleted.
CREATE TABLE core.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES core.users(id),
  company_id uuid NOT NULL REFERENCES core.companies(id),
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','revoked')),
  is_active boolean GENERATED ALWAYS AS (status = 'confirmed') STORED,
  confirmed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, company_id),
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
-- Module roles hang off a membership and are scoped to ONE module. No role implies another module's role.
-- Granted only by the trusted admin path (granted_by required); never by payment, signup or request fields.
CREATE TABLE core.module_roles (
  membership_id uuid NOT NULL REFERENCES core.memberships(id),
  module text NOT NULL CHECK (module IN ('crm','pharmalink','patient')),
  role text NOT NULL,
  granted_by uuid NOT NULL REFERENCES core.users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (membership_id, module, role),
  CONSTRAINT module_role_allowed CHECK (
       (module = 'crm' AND role IN ('crm_manager','crm_sales','crm_rep','crm_finance','crm_inventory','crm_hr'))
    OR (module = 'pharmalink' AND role IN ('recruiter','trainer'))
    OR (module = 'patient' AND role IN ('pharmacist','pharmacy_admin')))
);
-- Appwrite (or other legacy) ID mapping. One external id maps to exactly one core row.
CREATE TABLE core.external_ids (
  provider text NOT NULL CHECK (provider IN ('appwrite')),
  kind text NOT NULL CHECK (kind IN ('user','company','team','membership')),
  external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 256),
  core_id uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, kind, external_id),
  UNIQUE (provider, kind, core_id)
);
-- Core audit (identity/membership/role lifecycle). Append-only; modules keep their own <module>.audit
-- with the same column conventions (company_id, actor_id, action '<table>.<op>', entity_id, details w/o PII, at).
CREATE TABLE core.audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  company_id uuid,
  action text NOT NULL,
  entity_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memberships_user ON core.memberships(user_id) WHERE status='confirmed';
CREATE INDEX memberships_company ON core.memberships(company_id);
CREATE INDEX audit_company_time ON core.audit(company_id, at DESC);

-- Request actor: set per transaction by the Lambda helper ONLY after server-side token validation:
--   SELECT set_config('msh.user_id', <core.users.id>, true)
CREATE FUNCTION core.current_user_id() RETURNS uuid LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT NULLIF(current_setting('msh.user_id', true), '')::uuid
$$;
-- Resolve a validated IdP subject to an active core user. SECURITY DEFINER so module runtimes never need
-- SELECT on all users (PII). Returns NULL when missing or inactive.
CREATE FUNCTION core.resolve_user(provider text, subject text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT id FROM core.users WHERE auth_provider = provider AND auth_subject = subject AND is_active
$$;
-- True when the current actor is active AND has a confirmed membership in an active company AND holds a
-- non-revoked role for that module in that company. The only sanctioned authorization primitive.
CREATE FUNCTION core.has_module_role(company uuid, module_name text, roles text[]) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.memberships m ON m.user_id = u.id AND m.status = 'confirmed'
    JOIN core.companies c ON c.id = m.company_id AND c.status = 'verified'
    JOIN core.module_roles r ON r.membership_id = m.id AND r.revoked_at IS NULL
    WHERE u.id = core.current_user_id() AND u.is_active AND m.company_id = company
      AND r.module = module_name AND r.role = ANY(roles))
$$;
CREATE FUNCTION core.is_member(company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.memberships m ON m.user_id = u.id AND m.status = 'confirmed'
    JOIN core.companies c ON c.id = m.company_id AND c.status = 'verified'
    WHERE u.id = core.current_user_id() AND u.is_active AND m.company_id = company)
$$;
CREATE FUNCTION core.record_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE company uuid; entity uuid;
BEGIN
  IF TG_TABLE_NAME = 'module_roles' THEN
    entity := NEW.membership_id; SELECT m.company_id INTO company FROM core.memberships m WHERE m.id = NEW.membership_id;
  ELSIF TG_TABLE_NAME = 'memberships' THEN entity := NEW.id; company := NEW.company_id;
  ELSIF TG_TABLE_NAME = 'companies' THEN entity := NEW.id; company := NEW.id;
  ELSE entity := NEW.id; END IF;
  INSERT INTO core.audit(actor_id, company_id, action, entity_id, details)
  VALUES (core.current_user_id(), company, TG_TABLE_NAME || '.' || lower(TG_OP), entity,
    -- Whitelisted, non-PII fields only (never email/name).
    (SELECT COALESCE(jsonb_object_agg(k, v), '{}') FROM jsonb_each(to_jsonb(NEW)) AS e(k, v)
      WHERE k IN ('status','is_active','module','role','revoked_at')));
  RETURN NEW;
END $$;
CREATE TRIGGER users_audit AFTER INSERT OR UPDATE ON core.users FOR EACH ROW EXECUTE FUNCTION core.record_change();
CREATE TRIGGER companies_audit AFTER INSERT OR UPDATE ON core.companies FOR EACH ROW EXECUTE FUNCTION core.record_change();
CREATE TRIGGER memberships_audit AFTER INSERT OR UPDATE ON core.memberships FOR EACH ROW EXECUTE FUNCTION core.record_change();
CREATE TRIGGER module_roles_audit AFTER INSERT OR UPDATE ON core.module_roles FOR EACH ROW EXECUTE FUNCTION core.record_change();

-- RLS: forced on every table. Module runtime roles see only their own user/memberships/roles and
-- active companies. core_owner (NOLOGIN, used only by the definer functions above) may read and append audit.
ALTER TABLE core.users ENABLE ROW LEVEL SECURITY;        ALTER TABLE core.users FORCE ROW LEVEL SECURITY;
ALTER TABLE core.companies ENABLE ROW LEVEL SECURITY;    ALTER TABLE core.companies FORCE ROW LEVEL SECURITY;
ALTER TABLE core.memberships ENABLE ROW LEVEL SECURITY;  ALTER TABLE core.memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE core.module_roles ENABLE ROW LEVEL SECURITY; ALTER TABLE core.module_roles FORCE ROW LEVEL SECURITY;
ALTER TABLE core.external_ids ENABLE ROW LEVEL SECURITY; ALTER TABLE core.external_ids FORCE ROW LEVEL SECURITY;
ALTER TABLE core.audit ENABLE ROW LEVEL SECURITY;        ALTER TABLE core.audit FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON core.users FOR SELECT TO core_owner USING (true);
CREATE POLICY owner_read ON core.companies FOR SELECT TO core_owner USING (true);
CREATE POLICY owner_read ON core.memberships FOR SELECT TO core_owner USING (true);
CREATE POLICY owner_read ON core.module_roles FOR SELECT TO core_owner USING (true);
CREATE POLICY owner_append ON core.audit FOR INSERT TO core_owner WITH CHECK (true);
CREATE POLICY self_read ON core.users FOR SELECT TO PUBLIC USING (id = core.current_user_id() AND is_active);
CREATE POLICY active_read ON core.companies FOR SELECT TO PUBLIC USING (status = 'verified');
CREATE POLICY self_read ON core.memberships FOR SELECT TO PUBLIC USING (user_id = core.current_user_id());
CREATE POLICY self_read ON core.module_roles FOR SELECT TO PUBLIC USING (
  EXISTS (SELECT FROM core.memberships m WHERE m.id = membership_id AND m.user_id = core.current_user_id()));
-- external_ids and audit have no runtime read policy: admin/migration only.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA core FROM PUBLIC;
-- Module migrations grant (to their own NOINHERIT runtime/owner roles, never via role membership):
--   GRANT USAGE ON SCHEMA core; GRANT EXECUTE ON FUNCTION core.current_user_id(), core.resolve_user(text,text),
--   core.has_module_role(uuid,text,text[]), core.is_member(uuid); optional SELECT on users/companies/memberships/
--   module_roles (filtered by the policies above); REFERENCES for FKs. Never INSERT/UPDATE/DELETE on core.
RESET ROLE;
COMMIT;
