-- 053-jobs-fee-terms.sql
--
-- The employer accepts the fee when they publish a posting, and a hire is recorded when they confirm one.
--
-- Why on the posting: the acceptance has to be evidence, attached to the thing it was given for. A row on the
-- company would be an acceptance of terms nobody can say which version of, and a checkbox that only exists in the
-- browser is not evidence of anything. So the version and the moment live on pharmalink.jobs, written by the API.
--
-- Why a separate record for the hire: the platform cannot see hires. The employer says "I hired this person" and
-- states the agreed first-month gross; that row is the trigger for the 15% fee, and it keeps the rate it was
-- charged at, so a later change to the rate never rewrites an old fee. No invoice is created here: the invoice
-- document waits on the owner's VAT answer, and this table is what it will be built from.
BEGIN;

-- 1. The acceptance, on the posting it was given for.
ALTER TABLE pharmalink.jobs
  ADD COLUMN IF NOT EXISTS terms_version text,
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;

-- A published posting carries an acceptance; a draft may not have one yet. NOT VALID so the postings that were
-- published before this migration are left alone - they are closed or expired, and rewriting history to claim an
-- acceptance that never happened would be worse than an empty column on an old row.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname='jobs_terms_on_publish' AND conrelid='pharmalink.jobs'::regclass) THEN
    ALTER TABLE pharmalink.jobs ADD CONSTRAINT jobs_terms_on_publish
      CHECK (status <> 'published' OR (terms_version IS NOT NULL AND terms_accepted_at IS NOT NULL)) NOT VALID;
  END IF;
END $$;

-- Column-level grants: this schema grants per column, so a new column is unwritable until it is named here.
GRANT INSERT(terms_version, terms_accepted_at) ON pharmalink.jobs TO pharmalink_api;
GRANT UPDATE(terms_version, terms_accepted_at) ON pharmalink.jobs TO pharmalink_api;

-- 2. 'hired' becomes an application status, so the applicant sees it and the employer cannot set it by hand
--    without the salary the fee is computed from (the API writes both in one transaction).
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid='pharmalink.applications'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE pharmalink.applications DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE pharmalink.applications ADD CONSTRAINT applications_status_check
    CHECK (status IN ('submitted','reviewing','shortlisted','rejected','withdrawn','hired'));
END $$;

-- 3. The hire confirmation: one per application, immutable, with the rate frozen at the moment it was recorded.
CREATE TABLE IF NOT EXISTS pharmalink.hire_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL,
  company_id uuid NOT NULL REFERENCES core.companies(id),
  application_id uuid NOT NULL UNIQUE REFERENCES pharmalink.applications(id),
  confirmed_by uuid NOT NULL REFERENCES core.users(id),
  first_month_salary numeric(12,2) NOT NULL CHECK (first_month_salary > 0 AND first_month_salary <= 10000000),
  currency text NOT NULL DEFAULT 'EGP' CHECK (currency = 'EGP'),
  fee_rate numeric(5,2) NOT NULL CHECK (fee_rate > 0 AND fee_rate <= 100),
  -- Computed by the database, not sent by the caller: a fee the API cannot get wrong.
  fee_amount numeric(12,2) GENERATED ALWAYS AS (round(first_month_salary * fee_rate / 100, 2)) STORED,
  terms_version text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (job_id, company_id) REFERENCES pharmalink.jobs(id, company_id)
);

ALTER TABLE pharmalink.hire_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmalink.hire_confirmations FORCE ROW LEVEL SECURITY;

-- A recruiter of that company confirms their own hire, for an application that belongs to the same job and
-- company. Nothing here trusts a body: the ids are checked against the application row.
CREATE POLICY hire_confirm_insert ON pharmalink.hire_confirmations FOR INSERT TO pharmalink_api WITH CHECK (
  pharmalink.active_actor()
  AND confirmed_by = pharmalink.actor()
  AND pharmalink.can_recruit(company_id)
  AND EXISTS (
    SELECT 1 FROM pharmalink.applications a
    WHERE a.id = application_id AND a.job_id = hire_confirmations.job_id AND a.company_id = hire_confirmations.company_id
  )
);

-- The company's recruiters see their own hires; the candidate sees that they were hired, and the fee, which is
-- not their secret to keep from themselves.
CREATE POLICY hire_confirm_read ON pharmalink.hire_confirmations FOR SELECT TO pharmalink_api USING (
  pharmalink.active_actor()
  AND (
    pharmalink.can_recruit(company_id)
    OR EXISTS (SELECT 1 FROM pharmalink.applications a WHERE a.id = application_id AND a.applicant_id = pharmalink.actor())
  )
);

-- No UPDATE or DELETE policy: a confirmation is a record, not a setting. A mistake is corrected by a new row
-- only if the owner decides how, which is why nothing here offers that path.

CREATE INDEX IF NOT EXISTS hire_confirmations_company ON pharmalink.hire_confirmations(company_id, confirmed_at DESC);

GRANT SELECT ON pharmalink.hire_confirmations TO pharmalink_api;
GRANT INSERT(job_id, company_id, application_id, confirmed_by, first_month_salary, currency, fee_rate, terms_version)
  ON pharmalink.hire_confirmations TO pharmalink_api;

COMMIT;
