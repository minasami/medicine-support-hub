-- T1 only. Apply once as migration administrator after aws-core/000-core.sql.
BEGIN;
SELECT core.has_module_role(NULL::uuid, 'crm', ARRAY['crm_manager']);
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='crm_owner') THEN
    CREATE ROLE crm_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='crm_api') THEN
    CREATE ROLE crm_api LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('crm_owner','crm_api') AND
    (rolsuper OR rolbypassrls OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR EXISTS (SELECT FROM pg_roles WHERE (rolname='crm_owner' AND rolcanlogin) OR (rolname='crm_api' AND NOT rolcanlogin))
    OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
      WHERE r.rolname IN ('crm_api','crm_owner') AND
      (r.rolname='crm_owner' OR m.roleid <> COALESCE((SELECT oid FROM pg_roles WHERE rolname='rds_iam'),0))) THEN
    RAISE EXCEPTION 'Unsafe existing CRM roles';
  END IF;
  -- rds_iam exists on RDS. Local PostgreSQL/PGlite tests have no RDS IAM service.
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='rds_iam') THEN GRANT rds_iam TO crm_api; END IF;
END $$;
CREATE SCHEMA crm AUTHORIZATION crm_owner;
REVOKE ALL ON SCHEMA crm FROM PUBLIC;
GRANT USAGE ON SCHEMA core TO crm_owner, crm_api;
GRANT EXECUTE ON FUNCTION core.current_user_id(), core.resolve_user(text,text),
  core.has_module_role(uuid,text,text[]), core.is_member(uuid) TO crm_owner, crm_api;
-- Only the migration owner needs REFERENCES; runtime has no core table privileges.
GRANT REFERENCES (id) ON core.companies, core.users TO crm_owner;
SET LOCAL ROLE crm_owner;
CREATE TABLE crm.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES core.companies(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
  account_type text NOT NULL CHECK(account_type IN ('doctor','pharmacy','hospital','distributor')),
  area text NOT NULL DEFAULT '' CHECK(length(area)<=200),
  email text NOT NULL DEFAULT '' CHECK(length(email)<=320),
  phone text NOT NULL DEFAULT '' CHECK(length(phone)<=50),
  legacy_id text CHECK(length(legacy_id) BETWEEN 1 AND 256),
  created_by uuid NOT NULL DEFAULT core.current_user_id() REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,company_id), UNIQUE(company_id,legacy_id)
);
CREATE TABLE crm.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES core.companies(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
  disease_area text NOT NULL DEFAULT '' CHECK(length(disease_area)<=200),
  currency text NOT NULL CHECK(currency IN ('EGP','USD','EUR','SAR','AED')),
  price_minor integer NOT NULL CHECK(price_minor BETWEEN 0 AND 1000000000),
  -- T3 alone will introduce transactional stock changes. No opening balance write in T1.
  stock_quantity integer NOT NULL DEFAULT 0 CHECK(stock_quantity>=0),
  legacy_id text CHECK(length(legacy_id) BETWEEN 1 AND 256),
  created_by uuid NOT NULL DEFAULT core.current_user_id() REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,company_id), UNIQUE(company_id,legacy_id)
);
CREATE TABLE crm.audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES core.companies(id),
  actor_id uuid NOT NULL REFERENCES core.users(id),
  action text NOT NULL, entity_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accounts_company ON crm.accounts(company_id,created_at,id);
CREATE INDEX products_company ON crm.products(company_id,created_at,id);
CREATE INDEX audit_company ON crm.audit(company_id,at,id);
ALTER TABLE crm.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE crm.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.products FORCE ROW LEVEL SECURITY;
ALTER TABLE crm.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.audit FORCE ROW LEVEL SECURITY;
CREATE POLICY accounts_read ON crm.accounts FOR SELECT TO crm_api USING
  (core.has_module_role(company_id,'crm',ARRAY['crm_manager','crm_sales','crm_finance','crm_rep']));
CREATE POLICY accounts_create ON crm.accounts FOR INSERT TO crm_api WITH CHECK
  (created_by=core.current_user_id() AND core.has_module_role(company_id,'crm',ARRAY['crm_manager','crm_sales']));
CREATE POLICY products_read ON crm.products FOR SELECT TO crm_api USING
  (core.has_module_role(company_id,'crm',ARRAY['crm_manager','crm_sales','crm_finance','crm_inventory','crm_rep']));
CREATE POLICY products_create ON crm.products FOR INSERT TO crm_api WITH CHECK
  (created_by=core.current_user_id() AND stock_quantity=0 AND core.has_module_role(company_id,'crm',ARRAY['crm_manager','crm_inventory']));
CREATE POLICY audit_append ON crm.audit FOR INSERT TO crm_owner WITH CHECK
  (actor_id=core.current_user_id() AND core.is_member(company_id));
CREATE POLICY audit_read ON crm.audit FOR SELECT TO crm_api USING
  (core.has_module_role(company_id,'crm',ARRAY['crm_manager']));
CREATE FUNCTION crm.record_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  INSERT INTO crm.audit(company_id,actor_id,action,entity_id,details)
  VALUES(NEW.company_id,core.current_user_id(),TG_TABLE_NAME || '.' || lower(TG_OP),NEW.id,
    CASE WHEN TG_TABLE_NAME='products' THEN
      jsonb_build_object('price_minor',to_jsonb(NEW)->'price_minor','currency',to_jsonb(NEW)->'currency')
    ELSE '{}'::jsonb END);
  RETURN NEW;
END $$;
CREATE TRIGGER accounts_audit AFTER INSERT ON crm.accounts FOR EACH ROW EXECUTE FUNCTION crm.record_change();
CREATE TRIGGER products_audit AFTER INSERT ON crm.products FOR EACH ROW EXECUTE FUNCTION crm.record_change();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crm FROM PUBLIC;
GRANT USAGE ON SCHEMA crm TO crm_api;
GRANT SELECT ON crm.accounts, crm.products, crm.audit TO crm_api;
GRANT INSERT(company_id,name,account_type,area,email,phone) ON crm.accounts TO crm_api;
GRANT INSERT(company_id,name,disease_area,currency,price_minor) ON crm.products TO crm_api;
RESET ROLE;
COMMIT;
