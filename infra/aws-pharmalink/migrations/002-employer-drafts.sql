-- Employer drafts, and the one transition that makes them public.
--
-- A company can now exist before anyone has verified it (core.employer_self_start), and its recruiter
-- can write postings while it waits. Those postings are drafts:
--   * a draft is visible only to the company's own recruiters - never in the public list, never to
--     another company, and never to a candidate (applications can only be made to a published job);
--   * publishing needs a verified company. core.has_module_role() already encodes that, so the publish
--     path keeps using it;
--   * drafting needs the recruiter role WITHOUT the verified requirement, which is what
--     pharmalink.can_draft() adds. It is the same predicate as core.can_manage_employer() on purpose:
--     the two must agree, and each module owns the check it enforces.
--
-- When an administrator verifies the company, core.verify_employer() calls
-- pharmalink.publish_company_drafts() in the same transaction, so the employer's drafts go live at the
-- moment of the click, and a retry publishes whatever is still a draft.
BEGIN;
-- Reading the caller's own role rows is what can_draft needs; the PUBLIC self_read policies in
-- 000-core.sql keep that to the caller's own membership and module roles.
GRANT SELECT ON core.module_roles TO pharmalink_api, pharmalink_owner;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pharmalink_publisher') THEN
    CREATE ROLE pharmalink_publisher NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'pharmalink_publisher'
             AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolcanlogin)) THEN
    RAISE EXCEPTION 'Unsafe existing pharmalink_publisher role';
  END IF;
END $$;

SET LOCAL ROLE pharmalink_owner;

-- Draft rights: membership confirmed, pharmalink recruiter role in force, active user. The company's
-- status is deliberately not part of it. Publishing still goes through can_recruit (verified only).
CREATE FUNCTION pharmalink.can_draft(company uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pharmalink, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM core.users u
    JOIN core.memberships m ON m.user_id = u.id AND m.status = 'confirmed' AND m.revoked_at IS NULL
    JOIN core.module_roles r ON r.membership_id = m.id AND r.module = 'pharmalink' AND r.role = 'recruiter' AND r.revoked_at IS NULL
    WHERE u.id = pharmalink.actor() AND u.is_active AND m.company_id = company)
$$;

ALTER TABLE pharmalink.jobs DROP CONSTRAINT jobs_status_check;
ALTER TABLE pharmalink.jobs ADD CONSTRAINT jobs_status_check CHECK (status IN ('draft', 'published', 'closed'));
-- Column privileges are the outer wall; the policies below decide which status a caller may write.
GRANT INSERT(status) ON pharmalink.jobs TO pharmalink_api;

-- Reads: the public sees published jobs of active companies; a recruiter sees every posting of the
-- company they recruit for, drafts and closed ones included.
DROP POLICY jobs_read ON pharmalink.jobs;
CREATE POLICY jobs_read ON pharmalink.jobs FOR SELECT TO pharmalink_api USING (
  pharmalink.active_actor()
  AND (pharmalink.can_draft(company_id)
    OR (status = 'published' AND EXISTS (SELECT FROM core.companies WHERE id = company_id AND is_active)))
);

-- Writes: a recruiter may create a draft at any time, but only a recruiter of a verified company may
-- create a published posting.
DROP POLICY jobs_publish ON pharmalink.jobs;
CREATE POLICY jobs_publish ON pharmalink.jobs FOR INSERT TO pharmalink_api WITH CHECK (
  created_by = pharmalink.actor() AND pharmalink.can_draft(company_id)
  AND (status = 'draft'
    OR (status = 'published' AND EXISTS (SELECT FROM core.companies WHERE id = company_id AND is_active)))
);

DROP POLICY jobs_update ON pharmalink.jobs;
CREATE POLICY jobs_update ON pharmalink.jobs FOR UPDATE TO pharmalink_api
  USING (pharmalink.can_draft(company_id))
  WITH CHECK (pharmalink.can_draft(company_id)
    AND (status IN ('draft', 'closed')
      OR (status = 'published' AND EXISTS (SELECT FROM core.companies WHERE id = company_id AND is_active))));

-- The publisher: it may do exactly one thing, move a draft to published. Used only by the function
-- below, which the core verification calls inside its own transaction.
GRANT USAGE ON SCHEMA pharmalink TO pharmalink_publisher;
GRANT SELECT, UPDATE(status) ON pharmalink.jobs TO pharmalink_publisher;
-- FORCE RLS applies to the publisher too. The read policy must also admit the row's target state: PostgreSQL
-- evaluates the SELECT policies against the new row of an UPDATE, so a draft-only read policy makes the
-- publish transition fail even though the UPDATE policy allows it.
CREATE POLICY jobs_publish_drafts_read ON pharmalink.jobs FOR SELECT TO pharmalink_publisher
  USING (status IN ('draft', 'published'));
CREATE POLICY jobs_publish_drafts ON pharmalink.jobs FOR UPDATE TO pharmalink_publisher
  USING (status = 'draft') WITH CHECK (status = 'published');

CREATE FUNCTION pharmalink.publish_company_drafts(company uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pharmalink, pg_temp AS $$
DECLARE published integer;
BEGIN
  IF company IS NULL THEN RAISE EXCEPTION 'Company is required' USING ERRCODE = '22023'; END IF;
  UPDATE pharmalink.jobs SET status = 'published' WHERE company_id = company AND status = 'draft';
  GET DIAGNOSTICS published = ROW_COUNT;
  RETURN published;
END $$;

REVOKE ALL ON FUNCTION pharmalink.can_draft(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION pharmalink.publish_company_drafts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.can_draft(uuid) TO pharmalink_api;
RESET ROLE;

ALTER FUNCTION pharmalink.publish_company_drafts(uuid) OWNER TO pharmalink_publisher;

-- The verifier calls it from core; nothing else may.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'core_onboarding_owner') THEN
    GRANT USAGE ON SCHEMA pharmalink TO core_onboarding_owner;
    GRANT EXECUTE ON FUNCTION pharmalink.publish_company_drafts(uuid) TO core_onboarding_owner;
  END IF;
END $$;
COMMIT;
