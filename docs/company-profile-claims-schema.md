# Appwrite table: `company_profile_claims`

Database: `medicine_support_hub`  
Project: `6a54ac3a00272c02d6e0` (FRA)

Use **Create Table** → columns below (Classic SDK still uses collection/document APIs).

## Columns

| Column | Type | Size | Required | Default |
|--------|------|------|----------|--------|
| company_slug | string | 128 | yes | |
| company_name | string | 256 | yes | |
| proposed_company_name | string | 256 | no | |
| company_type | string | 64 | no | pharmaceutical_manufacturer |
| work_email | string | 256 | yes | |
| user_email | string | 256 | no | |
| user_id | string | 64 | no | |
| mobile_phone | string | 64 | no | |
| role_title | string | 128 | no | |
| website | string | 512 | no | |
| notes | string | 2000 | no | |
| status | string | 32 | yes | pending |
| is_approved | boolean | — | yes | false |
| verification_score | integer | — | no | 50 |
| requested_by | string | 256 | no | |
| reviewer_notes | string | 2000 | no | |
| reviewed_at | string | 64 | no | |
| automated_recommendation | string | 64 | no | ready_for_admin_review |
| risk_flags | string | 1000 | no | JSON array as string |
| proof_file_id | string | 36 | no | Appwrite Storage file id in bucket `company_claim_proofs` |
| proof_file_name | string | 256 | no | Original filename |
| workspace_organization_id | string | 64 | no | Appwrite team id from `companyBillingTeamId()` (`c` + slug + hash), shared with company billing |
| workspace_profile_id | string | 64 | no | `industry_company_profiles` document id |
| workspace_company_slug | string | 128 | no | Slug of the official profile |
| approval_email_sent_at | string | 64 | no | ISO time; optional |

## Proof bucket

Create Storage bucket `company_claim_proofs` (or set `VITE_APPWRITE_CLAIM_PROOF_BUCKET_ID`) with file security enabled, a 10 MB limit, and create permission for signed-in users. Do not grant bucket read to guests or `users`. The client creates the file readable, updatable and deletable by the claimant only. A browser session cannot grant roles it does not hold (Appwrite answers 401), so the `provision-company-workspace` function adds reviewer read after the claim is saved (`stamp_claim_access`, needs scopes `files.read` and `files.write`). The file is not public.

## Indexes

- `idx_work_email` — key on `work_email`
- `idx_status` — key on `status`
- `idx_company_slug` — key on `company_slug`

## Permissions

Collection permission: `create("users")` only. Document security: on.

Do not add collection `read("any")` or `read("users")`. With document security, Appwrite grants access when either the collection or the document allows it, so a collection read makes every pending claim (work email, phone, notes) public.

The web client creates a claim readable by the signed-in claimant only. Right after submit, the `provision-company-workspace` function action `stamp_claim_access` verifies the caller is the claimant and owns the proof file, then adds reviewer read and update to the claim and reviewer read to the proof file (never `any`, `users` or `guests`). Until that succeeds, reviewers cannot list the claim; the claim form shows a Retry button, and the action is safe to repeat. Reviewer roles are labels `admin` and `reviewer`, the Medicine Support Hub Management team `6a69695400002dade84d`, and the founder user ids in `apps/web/src/lib/claim-access.ts`. Appwrite label identifiers are alphanumeric, so `platform_admin` and `super_admin` are not permission roles.

## Document id convention

Client may pass `$id` as `claim_<timestamp>` or let Appwrite generate unique id.
