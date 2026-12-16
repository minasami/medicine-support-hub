-- 041: the five objects that were running in production and existed in no migration.
--
-- The replay of the chain (see infra/MIGRATION_ORDER.md) could not reproduce the live database
-- because these were created directly against it: two tables, six columns on a third, one column on
-- a fourth, and two guard functions in core. Without them a replica is missing the supplier team
-- screen, the trust scores behind the correction loop, and the two guards the API calls on
-- membership checks.
--
-- Everything here is read back out of the live database and reproduced as-is: column shapes,
-- checks, indexes, row policies, RLS flags and function bodies. Where something is odd it is written
-- down rather than changed. app.source_trust has no RLS at all, exactly as it runs live.
--
-- app.affiliate_pay is not captured here, and the earlier note in this file was wrong about why.
-- Production carries a newer seven-argument signature than the repository, and it did not come from
-- pull request #541: that pull request was closed unmerged, and #544, which did merge, does not
-- contain it. It arrived by a route nobody recorded. It is captured verbatim, with its provenance,
-- in 042-affiliate-pay-review-override.sql, which runs after this file because it calls
-- core.subject_is_member.

BEGIN;

SET LOCAL ROLE app_owner;

-- Trust scores per evidence source, read by the correction loop when it weighs a report.
CREATE TABLE app.source_trust (
  source_key text NOT NULL,
  kind text NOT NULL DEFAULT 'user'::text,
  score numeric(4,3) NOT NULL DEFAULT 0.500,
  applied integer NOT NULL DEFAULT 0,
  reverted integer NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (source_key),
  CHECK (kind = ANY (ARRAY['user'::text, 'system'::text, 'pharmacy'::text])),
  CHECK (score >= 0::numeric AND score <= 1::numeric),
  CHECK (length(source_key) >= 1 AND length(source_key) <= 120)
);

-- The supplier team screen: who may act for a supplier company, and at what level.
CREATE TABLE app.supplier_team_members (
  id app.doc_id NOT NULL DEFAULT app.new_id(),
  company_slug text NOT NULL,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'editor'::text,
  status text NOT NULL DEFAULT 'invited'::text,
  user_id app.doc_id,
  invited_by app.doc_id,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (company_slug, email),
  FOREIGN KEY (company_slug) REFERENCES app.supplier_profiles(company_slug) ON DELETE CASCADE,
  CHECK (length(email) >= 3 AND length(email) <= 320),
  CHECK (role = ANY (ARRAY['owner'::text, 'editor'::text, 'viewer'::text])),
  CHECK (status = ANY (ARRAY['invited'::text, 'active'::text, 'revoked'::text]))
);
CREATE INDEX supplier_team_members_company ON app.supplier_team_members USING btree (company_slug, status);
CREATE INDEX supplier_team_members_user ON app.supplier_team_members USING btree (user_id) WHERE user_id IS NOT NULL;

ALTER TABLE app.supplier_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.supplier_team_members FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON app.supplier_team_members FOR SELECT TO app_owner USING (true);
CREATE POLICY team_read ON app.supplier_team_members FOR SELECT TO app_api
  USING (app.is_supplier_rep(company_slug) OR user_id::text = app.actor() OR app.is_b2b_admin());
CREATE POLICY rep_insert ON app.supplier_team_members FOR INSERT TO app_api
  WITH CHECK (app.is_supplier_rep(company_slug) AND invited_by::text = app.actor() AND status = 'invited'::text);
CREATE POLICY rep_update ON app.supplier_team_members FOR UPDATE TO app_api
  USING (app.is_supplier_rep(company_slug)) WITH CHECK (app.is_supplier_rep(company_slug));

-- The public supplier profile fields the team screen and the public page read.
ALTER TABLE app.supplier_profiles
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS about text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS public_email text;

-- Two row policies that were also created directly against live and belong to the objects above.
CREATE POLICY rep_update ON app.supplier_profiles FOR UPDATE TO app_api
  USING (app.is_supplier_rep(company_slug)) WITH CHECK (app.is_supplier_rep(company_slug));

CREATE POLICY referred_read ON app.affiliate_collections FOR SELECT TO app_api
  USING (EXISTS ( SELECT
   FROM (app.affiliate_referrals r
     JOIN app.affiliate_partners p ON (((p.id)::text = (r.partner_id)::text)))
  WHERE (((p.user_id)::text = app.actor()) AND (r.status = 'qualified'::text) AND (r.subject_type = affiliate_collections.subject_type) AND (lower(r.subject_id) = lower(affiliate_collections.subject_id)))));

-- A clawback row points at the earning it reverses.
ALTER TABLE app.affiliate_earnings
  ADD COLUMN IF NOT EXISTS clawback_of text;

GRANT SELECT ON app.source_trust TO app_api;
GRANT SELECT ON app.supplier_team_members TO app_api;

SET LOCAL ROLE core_owner;

-- Two guards the API calls instead of reading another user's rows directly.
CREATE OR REPLACE FUNCTION core.company_exists(p_company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
  SELECT EXISTS (SELECT FROM core.companies c WHERE c.id = p_company)
$fn$;

CREATE OR REPLACE FUNCTION core.subject_is_member(p_auth_subject text, p_company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.memberships m ON m.user_id = u.id
    WHERE u.auth_subject = p_auth_subject
      AND u.is_active
      AND m.company_id = p_company
      AND m.status = 'confirmed'
      AND m.revoked_at IS NULL)
$fn$;

REVOKE ALL ON FUNCTION core.company_exists(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.subject_is_member(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.company_exists(uuid), core.subject_is_member(text, uuid) TO app_owner;

COMMIT;
