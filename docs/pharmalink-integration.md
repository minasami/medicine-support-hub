# PharmaLink integration — draft, not release-ready

Source: the user-supplied `pharmalink-prototype.jsx`. This draft adapts its career overview, profile checklist and explainable skill overlap to the existing bilingual `/jobs` page. It reuses the platform account and existing jobs/profile/application shapes. There is no second login or duplicate jobs database.

## Included

- Saved-profile checklist, with no employment requirement for new graduates.
- Application counts by status and employment verification counts, explicitly limited to loaded records.
- Shared job/profile skill names, with missing profile entries described as missing evidence. No suitability score, ranking or application restriction.
- Existing applications, company review and employment-verification screens remain the integration points.
- An explicit failure for unimplemented professional Appwrite operations. The current `tryAppwriteFetch` default returns `[]` for these requests, including writes, causing false success messages. The guard runs before that interceptor and its catch/fallback, so no save is reported as successful.

## Release blocker

The professional tables and review RPCs exist in the Supabase migration `20260716190000_pharma_professional_network.sql`, but the current Appwrite client adapter has no handlers for them. The active app always has an Appwrite project ID. Therefore this draft shows a storage-unavailable error on `/jobs` and does not pretend the enhanced dashboard is live. Do not merge this draft as a completed PharmaLink launch.

Before release, implement and verify Appwrite storage and server operations for profiles, jobs, applications, employment records and verification requests. Map account IDs and organization membership to the authoritative company authorization source. Validate permissions on the server: applicants may edit their own records; recruiters may access only their authorized company's applications; verification may only be decided by the authorized employer. Changing verified employment facts must revoke verification. Job publication requires verified company authority. Do not grant broad read/write permissions just to make the UI work.

Replace the unsupported-operation guard only after those authenticated handlers exist. Exercise guest browsing, profile persistence across reload, submission, withdrawal, employer review, duplicate application handling, cross-company denial and cross-user denial using dedicated test accounts. Company verification and employee verification are separate facts.

## Remaining prototype scope

- Pharmaceutical specialties, coverage, education, courses and benefit preferences need agreed persisted schemas and edit controls.
- Document uploads need private storage, file validation and authorized downloads; prototype object URLs are temporary browser references.
- Admin reference lists need server-side admin authorization and persistence.
- Credits and premium settings need a defined billing/entitlement model before implementation.
- The prototype's assessment gives points for answer length; it does not perform AI evaluation. Keep any future interview practice explicitly ungraded until a valid assessment and review process exists.
- Do not import demo passwords, seeded identities, synthetic employer reviews, arbitrary reputation weights or invented verification timelines. Any reputation/endorsement feature needs consent, attribution and correction/dispute handling consistent with the existing professional trust charter.

No Android release, Play upload, Appwrite schema deployment or EPTTS change is part of this draft.

## Navigation and guided onboarding

The `/start` page offers five bilingual, goal-based guides: medicine search, support, company access, EPTTS CSV preparation and staff access. A contextual guide bar stays in the shared layout with previous/next instructions, minimize, close and restart. Session storage contains only the guide ID, step and minimized flag. Stored values are validated, and storage failure does not block the app. Guide progress is instructional; it does not infer business-task completion or submit anything.

Entry points: home-page invitation, desktop navigation, drawer, mobile Guide tab and shared Home/help row. The existing EPTTS workflow is linked directly and its local-only validation limitation is preserved. PharmaLink is marked as in preparation until backend integration is completed.

Validation: nine unit tests cover profile evidence, unsupported professional routes, corrupt guide state, resume/completion, untrusted persisted values, bilingual instructions and route existence. TypeScript and production build are checked separately. Browser visual/interaction testing could not run because the provided cloud browser blocked the local preview address; responsive, keyboard and RTL visual acceptance remain required before release.
