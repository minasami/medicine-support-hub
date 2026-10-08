# Partner availability and enquiry service

This service implements reviewed availability and representative records and a private company enquiry inbox. It includes private reply threads and company-managed enquiry status. It does not implement ordering or a complete Soul Pharma integration yet.

## Access and data

- Caller identity is obtained by validating an Appwrite session JWT against /account.
- partner_companies is a server-owned registry. Its document ID must match the company_profile_id used by the public company page. Fields: team_id, company_slug, display_name, status="verified". Do not populate it from client localStorage or self-submitted claims.
- The registry maps each verified company to a confirmed Appwrite team. Company submitters require confirmed membership in that exact team.
- Reviewers require confirmed membership in PARTNER_REVIEWER_TEAM_ID (default partner_reviewers). A submitter cannot review their own record.
- All five new collections use documentSecurity=true with empty collection permissions. Browser creates/updates are denied. Only the function creates and reviews records.
- Raw representative contacts and submissions remain private. list_public returns a redacted projection of approved records; email, phone, submitter and reviewer IDs are excluded.
- Messages are readable only by the sender and the registered company team. Reply records use the same private sender/company access. No patient records are exposed or linked by this service.
- observed_at is the time this availability report was submitted. It is not a verified inventory timestamp or a promise of current stock.
- Public reads return up to 50 entries per category; company inbox/pending lists return up to 25 per category. Company discovery supports the first 50 Appwrite teams. Public client requests share a 30-second cache; failed requests are evicted. Enquiry threads fetch the latest 50 replies in one bounded query, in chronological display order, on opening or manual refresh. No automatic polling or catalog scans are required.

## Prepare and enable

1. Run node scripts/provision-partner-service.mjs to inspect the dry-run schema.
2. With an explicit project/endpoint/server key, run the same script with --apply. It creates missing schemas, waits for attributes/indexes, and rejects unexpected permissions or incompatible existing fields. It never grants broad access to an existing collection.
3. Identify the existing verified Soul Pharma public company profile ID and the authorized company team. Populate partner_companies using a server/admin account. Do not invent an identity, representative, medicine portfolio, or approval.
4. Configure a separate reviewer team. Set PARTNER_REVIEWER_TEAM_ID on the function if different from the default.
5. Deploy only partner-service using scripts/deploy-appwrite-functions.mjs --only partner-service --ensure. autoDeploy=false keeps the function out of bulk deployments. Check runtime scopes documents.read, documents.write, teams.read; no API key belongs in the client.
6. Keep VITE_PARTNER_SERVICE_ENABLED unset until schema, registry, team membership and function deployment are ready. Enable it in a staging web/native build first.
7. Open /partner-workspace as the confirmed company member; submit a sample availability report and representative. Verify pending rows exist in Appwrite with private permissions.
8. Have a different reviewer call the function action review with kind availability or representative, record_id and status approved or rejected. This version exposes the review operation through the API; a reviewer dashboard is a follow-up.
9. Verify the public company page shows only approved redacted rows. Send an enquiry as another signed-in account; confirm receipt, company inbox visibility, and unrelated account denial.
10. Open /partner-enquiries/<receipt-id> as sender and company member; exchange replies, mark in progress/resolved, and confirm that a sender cannot change status and an unrelated account cannot read/reply. Verify resolved threads require company reopening before further replies.
11. Build Android with the same feature flag, run the same journey on a device, and then decide whether to release.

## Requests

POST actions: list_public {company_profile_id}; list_my_companies {}; submit_availability {company_profile_id, medicine_name, channel_type, channel_name, availability_status, geographic/contact/source fields}; submit_representative {company_profile_id, full_name, phone, geographic/contact fields}; list_pending {company_profile_id}; list_inbox {company_profile_id}; send_message {representative_id, subject, body}; review {kind, record_id, status}; get_thread {message_id}; reply {message_id, body}; set_enquiry_status {message_id, status: open|in_progress|resolved}.

Authenticated actions require an Appwrite-injected x-appwrite-user-jwt or a body.jwt created by the signed-in account. Submitted organization/sender/approval fields are ignored. POST is the only supported method. Review status conflicts return 409 after a record has already been reviewed; simultaneous review or status/reply requests require additional concurrency hardening before a large multi-reviewer rollout.

## Validation and remaining work

Run pnpm test:partner-service and pnpm test:partner-submission. A full workspace build/typecheck and live staging/device checks are required before enabling. Tests use isolated injected dependencies; they do not claim live database persistence.

Remaining: verified Soul Pharma registry/team setup; staging deployment; reviewer UI; availability expiry/reconfirmation; product-ID association; order routing; operational outcome reporting; concurrency control for review and enquiry operations; pagination beyond the bounded initial pilot.


Enquiry status is an operational conversation state, not proof of stock, payment, delivery, or a clinical outcome. Status changes are audited with the authenticated company member ID and server timestamp. Replies derive sender identity and role server-side; they are immutable for browser clients. Reply creation and status updates are separate operations, and the service never retries writes automatically.
