-- 049: restore the write privileges the jobs routes need, at column level.
--
-- pharmalink_api had SELECT and nothing else on pharmalink.jobs and pharmalink.applications, so every write
-- route on the jobs board answered 403 before it could write: a candidate applying to a published posting, an
-- employer saving a draft, publishing, closing, reviewing or withdrawing. The 403 was a table privilege, not an
-- authorisation decision, which is why it looked like a broken sign-up.
--
-- Only the columns the handler actually writes are granted, per the module's no-broad-grants convention. The
-- audit triggers are SECURITY DEFINER and need nothing here.

GRANT INSERT (company_id, created_by, title, description, status) ON pharmalink.jobs TO pharmalink_api;
GRANT UPDATE (title, description, status) ON pharmalink.jobs TO pharmalink_api;

GRANT INSERT (job_id, company_id, applicant_id, cover_note, applicant_name, applicant_email, notify_state)
  ON pharmalink.applications TO pharmalink_api;
GRANT UPDATE (status, reviewed_by) ON pharmalink.applications TO pharmalink_api;
