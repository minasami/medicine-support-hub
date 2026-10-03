# PharmaLink integration — draft, not release-ready

The uploaded prototype is adapted into the existing bilingual `/jobs` page and platform account. It adds a saved-profile checklist, an application and verification overview, and shared-skill evidence without scoring or ranking applicants.

## Backend implementation

`functions/pharmalink-api` contains two entry points, with different execution permissions and scopes:

| Function | Entrypoint | Execute | Dynamic key scopes |
| --- | --- | --- | --- |
| `pharmalink-public` | `src/public.js` | `any` | `documents.read` |
| `pharmalink-api` | `src/main.js` | `users` | `documents.read`, `documents.write` |

The public entrypoint accepts only published-job and verified-public-company reads, excludes expired jobs and jobs at no-longer-verified companies, and rejects mutations and private routes. It does not return recruiter account IDs.

The private entrypoint verifies an Appwrite JWT against `/account`; it does not trust a supplied actor ID, role, organization name, or local-storage membership. It supports profiles, employment records, verification requests, job publication, applications and human review. Writes use Appwrite transactions with commit/rollback. Duplicate applications and profiles use deterministic document IDs. Error responses never become successful empty arrays or local-only saves.

Employment plus its optional verification request are saved together as one record. Verified employment facts cannot currently be edited; editing requires a separate revoke-and-reverify workflow. Applications capture only the applicant's name, headline, professional type and cover note; the UI explains this disclosure before submission. A private profile is not exposed as a whole to employers.

## Storage and authority

The live `medicine_support_hub/professional_records` collection was provisioned with no client permissions and document security disabled. It is server-only. Its schema is versioned in `functions/pharmalink-api/schema.json`. No existing clinical collection permissions were changed.

Recruiting authority is granted only through the existing server-only `platform_permissions` registry:

- `user_id`: the exact Appwrite account ID.
- `organization_id`: the exact `$id` of a `company_profiles` document, not a slug or a client-created team ID.
- `role`: `CAREERS_RECRUITER` or `CAREERS_OWNER`.

The referenced company must also have `verification_status = verified` and `is_public = true`. Only a platform administrator should provision these records after checking company representation. No recruiting grants have been created by this implementation. Existing company claims, email addresses and local team membership are not automatically promoted into recruiting authority. Removing the grant or company verification removes access on subsequent requests. `/jobs` is the recruiting entrypoint; this change does not migrate the other company-workspace authorization mechanisms.

## Deployment status and release gates

The two new functions have NOT been created or deployed. Automatic approval review rejected production creation of the authenticated read/write function, requiring explicit approval of that security boundary. Function scopes are project-wide document scopes; the application-level allowlist and ownership checks constrain actual access. Both entrypoints must be deployed and tested before merging the frontend integration. No API keys are embedded in the client or source.

The frontend now calls these functions instead of the legacy `[]` interceptor for careers. Until deployment, it reports failure; the start page continues to label careers as in preparation. No completed launch is claimed.

After explicit deployment approval:

1. Deploy both functions with exactly the manifest execution permissions/scopes, no broader permissions. Do not reuse a legacy root key.
2. Verify guest catalog reads and guest denial from private operations. Verify direct collection reads/writes remain denied.
3. Using dedicated test accounts, exercise profile persistence, application submission/duplicate handling/withdrawal, employer review, self-review denial, cross-user and cross-company denial, grant revocation, company verification revocation and transaction conflicts.
4. Validate browser and Android session forwarding. Test Arabic/English and mobile layout.
5. Enable the careers guide only after live acceptance; then mark the PR ready for review.

The tests in `src/service.test.js` and `src/handlers.test.js` cover authorization, input validation, identity verification, restricted public access and rollback behavior with test repositories/transports. These do not replace live integration tests.

## Navigation and guided onboarding

`/start` offers five bilingual guides: medicine search, support, company access, EPTTS CSV preparation and staff access. The shared guide bar has previous/next instructions, minimize, close and restart. Validated session storage keeps only the guide ID, step and minimized flag. Guide progress does not submit business transactions or imply completion.

Entry points exist on the home page, desktop navigation, drawer, mobile Guide tab and shared Home/help row. EPTTS remains local validation with no EDA submission or guarantee of acceptance. Visual testing remains outstanding because the supplied cloud browser blocked the local preview address.

## Remaining prototype scope

Specialties, coverage, education, courses, benefit preferences, private document uploads, administrator reference lists, credits and premium entitlements remain out of this initial integration. They need persisted schemas and appropriate product rules.

The prototype assessment awards points for answer length; it is not an AI competency assessment. Demo passwords, synthetic employer reviews and arbitrary reputation weights are excluded. No Android release, Play upload, main-branch merge or clinical-permission migration is included.
