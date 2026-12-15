-- The public jobs board: published postings, readable without signing in.
--
-- /jobs is the front door for MedS Hub Jobs, and it asked a stranger to sign in before showing anything.
-- This adds exactly one read: published postings of active companies, with the company name, and nothing
-- else - no applicant data, no drafts, no closed postings, no caller identity.
--
-- It is a function rather than a new RLS policy so the anonymous path cannot widen what the API role can
-- read: the API role may execute this one query, whose result set is fixed here.
BEGIN;
SET LOCAL ROLE pharmalink_owner;

-- FORCE RLS applies to the definer as well, so it needs a read policy of its own: published rows only.
CREATE POLICY public_jobs_read ON pharmalink.jobs FOR SELECT TO pharmalink_owner USING (status = 'published');

CREATE FUNCTION pharmalink.public_jobs(max_rows integer DEFAULT 50)
  RETURNS TABLE(id uuid, title text, description text, company_name text, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pharmalink, pg_temp AS $$
  SELECT j.id, j.title, j.description, c.name, j.created_at
  FROM pharmalink.jobs j
  JOIN core.companies c ON c.id = j.company_id
  WHERE j.status = 'published' AND c.status = 'verified'
  ORDER BY j.created_at DESC, j.id
  LIMIT LEAST(GREATEST(COALESCE(max_rows, 50), 1), 100)
$$;

REVOKE ALL ON FUNCTION pharmalink.public_jobs(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmalink.public_jobs(integer) TO pharmalink_api;
RESET ROLE;
COMMIT;
