# AWS Phase 2 API: Rx, profiles, contributions (us-east-1)

Review-only. Nothing here is deployed, no migration has run, no AWS resource exists for it, and the web defaults are unchanged.
It adds writes and non-catalog reads next to the phase 1 catalog API (`infra/aws-phase1`), on the same RDS instance.

## What is in this folder

| Path | What |
| --- | --- |
| `migrations/001-app-schema.sql` | Schema `app`: `user_profiles`, `user_trust`, `drug_contributions`, `pharmacies`, `pharmacy_members`, `prescriptions`, `prescription_items`, `orders`, `order_quotes`, `order_messages`. Forced RLS on every table, column-level grants, owner = Appwrite user `$id`. |
| `handler.mjs` | Route handler (HTTP API payload v2). One transaction per request with `msh.subject` set, then RLS. |
| `lambda/auth.mjs`, `lambda/authorizer.mjs` | Pluggable caller verification: Appwrite JWT now, Cognito JWT later, or both during a switch. |
| `lambda/db.mjs`, `lambda/api.mjs` | pg pool with RDS IAM auth token + verified TLS (bundled us-east-1 RDS CA), same as `infra/aws-pharmalink`. |
| `template.yaml` | Stack `meds-hub-phase2-api`: API Lambda (in the phase 1 private subnets), authorizer Lambda (outside the VPC), HTTP API, routes, logs. `Enabled=false` by default. |
| `build.mjs` | Local zip packaging only (`dist/api.zip`, `dist/authorizer.zip`). Never uploads. |
| `tests/` | Handler + real migration + RLS in PGlite; authorizer with mocked fetch / local RSA keys; handler with a mocked pg pool; template checks. |

## Routes (all behind the Lambda authorizer)

| Route | Who | Notes |
| --- | --- | --- |
| `GET /v2/profiles/me` / `PUT /v2/profiles/me` | caller | `{display_name}` only. `role` and `trust_score` are not writable. Same rules as the `/rest/v1/profiles` shim in `patient-auth.tsx`. |
| `GET /v2/trust/me` | caller | Own `user_trust` row, read-only. |
| `POST /v2/contributions` | caller | `pending`, `contributor_id` = caller, `trust_score_at_submit` from server-side `user_trust`. Identity/status/trust fields in the body are rejected (400). |
| `GET /v2/contributions/mine`, `GET /v2/contributions/{id}` | contributor | Others get 404. |
| `GET /v2/rx/prescriptions`, `GET /v2/rx/prescriptions/{id}` | owner | Prescription + items. |
| `POST /v2/rx/prescriptions/{id}/items`, `PATCH`/`DELETE /v2/rx/prescription-items/{itemId}` | owner | Manual items / edits (`PrescriptionReview.tsx`). |
| `GET /v2/rx/pharmacies` | signed-in | Active pharmacies (limit ≤100). |
| `POST /v2/rx/orders` | prescription owner | Port of `rx-order-service` `create_order`. |
| `GET /v2/rx/orders/{orderId}` | owner or pharmacy member | Adds `my_role` (`user`/`pharmacy`). |
| `PATCH /v2/rx/orders/{orderId}` | owner | `confirmed` (only from `quoted`) or `cancelled`. |
| `GET`/`POST /v2/rx/orders/{orderId}/quotes` | read: both; write: pharmacy member | Port of `pharmacy-update-quote` (versioned, supersedes, locks after confirm, system message). No push. |
| `GET`/`POST /v2/rx/orders/{orderId}/messages` | owner or pharmacy member | Port of `rx-order-service` `send_message`. Attachments refused until Storage moves (item 4). |

Responses are `{data}` in Appwrite document shape (`$id`, `$createdAt`, `$updatedAt` + attributes). Orders, prescriptions and
contributions the caller cannot see return 404, the same as a missing id.

## Network and cost (no NAT, no new paid resources)

Same pattern as phase 1 (`meds-hub-catalog-sync` outside the VPC, loader inside):

- **API Lambda inside the VPC** (phase 1 private subnets + `LambdaSg`, which `DbSg` already allows on 5432). It only talks to RDS, so it needs no internet, no NAT and no interface endpoint. RDS IAM tokens are signed locally (no AWS API call). RDS stays private, as decided in phase 1.
- **Authorizer Lambda outside the VPC.** It needs the internet to reach Appwrite `/account` (or the Cognito JWKS) and has no database permission. That split is what avoids a NAT gateway (~$33/month) or VPC interface endpoints.
- Free-tier shaped: arm64, 256 MB / 128 MB, HTTP API, 14-day logs, stage throttling 10 rps / burst 20. No reserved concurrency (new accounts can have a 10-concurrency limit that reserved concurrency would break). New stack, nothing changes in `meds-hub-catalog`.
- Load on `db.t3.micro`: pool max 2 per execution environment, statement timeout 10 s.

## Auth: how the caller is verified today

`AUTH_MODE=appwrite` (default). The browser sends `Authorization: Bearer <Appwrite JWT>` from `account.createJWT()`.
The authorizer calls `GET <APPWRITE_ENDPOINT>/account` with `X-Appwrite-JWT` and passes only `{authProvider, authSubject=$id}` to the API.
Labels, prefs and teams from Appwrite are ignored; pharmacy access comes only from `app.pharmacy_members`.

**This costs Appwrite calls.** Appwrite JWTs are HS256 with a project secret we do not hold, so they cannot be checked offline. Per
uncached request: one `/account` call from the authorizer, and the browser's `createJWT` call (reused for 10 minutes in
`apps/web/src/lib/aws-phase2/client-core.ts`, one in-flight call shared). `AuthorizerCacheTtl` (default 300 s, max 900) caches the
allow per token, so a busy session costs about one `/account` call per 5 minutes. Whether `/account` counts against the
current Appwrite read cap is **not verified** (the code only shows it is not a database document read). It needs Appwrite to be up.

## Auth plan proposal: Cognito (free tier) vs keeping Appwrite Auth for now

| | Keep Appwrite Auth (now) | Cognito user pool (Lite tier) |
| --- | --- | --- |
| Cost | $0 extra on AWS. Appwrite plan unchanged. | Lite and Essentials include 10,000 MAU/month free, with no expiry (AWS pricing page). Above that Lite is $0.0055/MAU. SAML/OIDC federation only 50 MAU free. Not needed here. |
| Appwrite dependency | Every AWS call depends on Appwrite `/account` + `createJWT`. If Appwrite is down or capped, AWS modules fail closed. | None at runtime. JWTs verified offline against JWKS (one fetch per cold start). |
| Work | Done in this PR. | Pool + app client + hosted or custom sign-in UI, password reset email, Google sign-in (OAuth is used today: `native-oauth.ts`, `oauth-link.ts`), mobile deep links, account deletion. |
| Sessions | Appwrite cookies/sessions unchanged. | New tokens and refresh flow in web + Capacitor app. Everyone signs in again once. |
| Email | Appwrite sends it. | Cognito's built-in sender has a small daily quota, so production needs SES. SES is paid per message (small at this scale, but not $0). |

**Migration path for existing users (if Cognito):**
1. Export users after the Dec 27 unlock: id, email, name, verification flags, Google identities (Users API; loader v2 item 1 can add it).
2. Password hashes: Appwrite stores Argon2 hashes. **Cognito cannot import password hashes** (CSV import creates users who must reset their password). Two options:
   - *Lazy migration* (recommended): Cognito **user migration Lambda trigger**. On a user's first Cognito sign-in, the trigger checks the password by creating an Appwrite email/password session for that email. If that works, Cognito creates the user with that password and `custom:appwrite_id=<Appwrite $id>`. Each first login costs one Appwrite call. Users who never come back stay on Appwrite and need a reset later. The trigger needs the password sign-in flow that sends the password (USER_PASSWORD_AUTH); check this against current Cognito docs before building it.
   - *Bulk import + forced reset*: no Appwrite dependency, but every password user must reset by email.
3. Google users: Google as a Cognito social IdP; link by verified email to the imported user and set `custom:appwrite_id`.
4. Ownership never changes: rows stay keyed by the Appwrite `$id`. The authorizer maps `custom:appwrite_id` (or `sub` for brand-new users) to `authSubject`, so no table needs rewriting.
5. Switch: `AuthMode=appwrite,cognito` (both accepted) → move the web client to Cognito tokens → `AuthMode=cognito`. Rollback is `AuthMode=appwrite`.

**Recommendation:** keep Appwrite Auth for now (`AuthMode=appwrite`). This PR already works with it, it costs no AWS money, and it does not force
every user to sign in again in the same window as the data move. Plan Cognito Lite as the next step, after Dec 27: the user
export becomes possible then, and the per-request Appwrite dependency is the main risk left. Use lazy migration so nobody has to
reset a password. The authorizer is already pluggable, so that switch is a config change plus the client sign-in work.

## Web switches (all default `appwrite`)

`apps/web/src/lib/aws-phase2/backends.ts`:

```dotenv
VITE_PHASE2_API_URL=            # stack output ApiUrl, e.g. https://<id>.execute-api.us-east-1.amazonaws.com
VITE_RX_BACKEND=appwrite        # aws: PrescriptionReview, PharmacyPicker, OrderTracking, OrderChat, PharmacyQuoteEditor
VITE_PROFILES_BACKEND=appwrite  # aws: /rest/v1/profiles shim in patient-auth.tsx
VITE_CONTRIBUTIONS_BACKEND=appwrite  # aws: barcode-wiki contribution submit + own trust score
```

A module uses AWS only if its switch is exactly `aws` and `VITE_PHASE2_API_URL` is a valid https URL. To roll a module back, unset its
switch and rebuild. With nothing set, every code path makes the same Appwrite calls as before; the browser run shows this. Do not
set `VITE_RX_BACKEND=aws` in production before the Rx pieces still on Appwrite are moved too (upload/OCR, annotations, attachments, push).
Otherwise a new prescription is created in Appwrite and is not visible on AWS.

## Order of operations (after approval; nothing here is done)

1. Apply `migrations/001-app-schema.sql` as the RDS admin (phase 1 has IAM auth on; `app_api` gets `rds_iam`).
2. `RDS_CA_FILE=<us-east-1 bundle> npm run build`, create stack `meds-hub-phase2-api` with `Enabled=false`, and push the zips with `update-function-code` (as in phase 1).
3. Load the data (loader v2, item 1): orphan Rx rows skipped, Appwrite team `pharmacy_<id>` memberships go to `app.pharmacy_members`, and unknown attributes go to `extra`. Do not wait for a read window: the Appwrite project is blocked outright (console: "access has been restricted", both projects, 2026-12-04), so the export already in S3/RDS is the only copy and no date brings reads back.
4. `Enabled=true`, smoke test with one test account, then switch one module at a time in a preview build. The cutover/rollback notes are item 5.

## Local verification

```sh
cd infra/aws-phase2-api && npm ci && npm test
cfn-lint template.yaml
node --experimental-strip-types --test apps/web/src/lib/aws-phase2/*.test.ts   # from the repo root
```

## Deploying the config Lambda: what it needs

`GET /config` (function `meds-hub-phase2-config`) is the runtime switch for auth and storage. The
code is packaged locally by `build.mjs` (`dist/config.zip`, never uploads anything) and pushed with
`aws lambda update-function-code`. That push needs an AWS credential in the shell doing it:

- `lambda:UpdateFunctionCode` on `meds-hub-phase2-config`
- nothing else - the function reads its switches from SSM parameters that already exist or are
  created in the console (`/meds-hub/auth-backend`, `/meds-hub/storage-config`)

There is no in-repo path for this today. The only GitHub OIDC role is `meds-hub-gh-amplify-deploy`
(stack `meds-hub-gh-deploy`, `infra/aws-phase1/gh-deploy.yaml`) and it is limited to Amplify
deployment actions on app `d3lqo1ub8r4z29`; every Lambda code push in this repo so far was done from
a shell with AWS CLI credentials (see `infra/aws-search-aliases/enable.sh` and
`infra/aws-phase1/PROGRESS.md`). To close the gap, either grant the OIDC role
`lambda:UpdateFunctionCode` scoped to the phase-2 functions, or supply a deploy credential to the
shell. Until then a config change is code-merged and inert: the Lambda keeps serving its previous
code, and `/config` keeps returning the last value it knew.
