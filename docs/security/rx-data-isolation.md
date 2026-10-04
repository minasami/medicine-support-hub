# Prescription / order data isolation

## Problem (verified 2026-10-04, read-only)
`prescriptions`, `prescription_items`, `orders`, `order_quotes`, `order_messages`,
`user_profiles` and `annotations` grant `read/create/update/delete("users")` at
collection level, so any signed-in user can list, edit or delete everyone's
prescriptions and orders. Every existing document has empty `$permissions`.
`ocr-prescription-parser`, `pharmacy-update-quote` and `submit-annotation` trusted
`user_id` / `pharmacy_id` / `pharmacist_id` from the request body.

## Access model (this PR)
Single policy source: `functions/ocr-prescription-parser/src/rx-access.js`
(byte-identical copies in each Rx function; a test enforces it).

| collection | collection level | per document |
|---|---|---|
| prescriptions, prescription_items, user_profiles | `create("users")` | owner read/update/delete |
| orders | `create("users")` | owner read/update/delete, `read("team:pharmacy_<pharmacy_id>")` |
| order_quotes, order_messages | `create("users")` | owner read, pharmacy team read (writes server-only) |
| annotations | `create("users")` | owner read/delete, `read("team:verified_pharmacists")` (votes server-only) |

* Caller identity = Appwrite JWT verified server-side (`x-appwrite-user-jwt`, or
  `body.jwt` checked via `GET /account`). Body ids are ignored.
* Pharmacy staff = members of Appwrite team `pharmacy_<pharmacyId>`. Pharmacy
  documents are user-writable, so `owner_user_id` is never used for access.
* Reviewers = members of team `verified_pharmacists` (`RX_REVIEWER_TEAM_ID`);
  self-asserted `user_profiles.role` is not trusted server-side.
* Orders and chat messages are created by the new `rx-order-service` function,
  because a browser session cannot grant read to a team it is not in.

## Production rollout (needs owner approval; nothing here has been run)
1. Merge the PR (the deploy-functions workflow deploys the function changes and
   creates `rx-order-service`). Ensure each Rx function's `APPWRITE_API_KEY` has
   `teams.read` (membership checks) in addition to documents/files scopes.
2. Create teams `pharmacy_<id>` for each live pharmacy and add its staff; create
   `verified_pharmacists` and add reviewers.
3. Dry run: `APPWRITE_API_KEY=... node scripts/rx-data-isolation-migration.mjs`
4. Apply: `... --apply --confirm-project 6a54ac3a00272c02d6e0` (document
   permissions first, then collection permissions).
5. Rollback: restore collection permissions to
   `read/create/update/delete("users")` (document permissions can stay).
