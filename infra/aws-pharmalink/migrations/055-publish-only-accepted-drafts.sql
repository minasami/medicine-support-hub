-- 055: verification publishes only the drafts whose employer accepted the fee terms.
--
-- 002 has administrator verification publish a company's drafts in the same step (core.verify_employer_api calls this
-- function). 053 then made every published posting carry the fee acceptance it was published under
-- (jobs_terms_on_publish), and a draft carries none, so that publish now raises "new row for relation jobs violates
-- check constraint jobs_terms_on_publish". Verification fails whole, which means an employer who saved a draft could
-- never be verified at all.
--
-- The acceptance is the employer's own act and the evidence for the fee, so nothing here invents one. A draft with an
-- acceptance on it publishes as before; a draft without one stays a draft, and its employer publishes it through the
-- desk, where the fee terms are accepted. The function's owner, its grants and its search_path are unchanged.
BEGIN;
CREATE OR REPLACE FUNCTION pharmalink.publish_company_drafts(company uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pharmalink, pg_temp AS $$
DECLARE published integer;
BEGIN
  IF company IS NULL THEN RAISE EXCEPTION 'Company is required' USING ERRCODE = '22023'; END IF;
  UPDATE pharmalink.jobs SET status = 'published'
   WHERE company_id = company
     AND status = 'draft'
     AND terms_version IS NOT NULL
     AND terms_accepted_at IS NOT NULL;
  GET DIAGNOSTICS published = ROW_COUNT;
  RETURN published;
END $$;
REVOKE ALL ON FUNCTION pharmalink.publish_company_drafts(uuid) FROM PUBLIC;
COMMIT;
