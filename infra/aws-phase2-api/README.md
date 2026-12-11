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
| `dist/authorizer.zip` | Real authorizer code. `template.yaml` can only inline a placeholder, so **every** `update-stack` on `meds-hub-phase2-api` resets `meds-hub-phase2-authorizer` to it. After any stack update, push the code again: `aws lambda update-function-code --function-name meds-hub-phase2-authorizer --zip-file fileb://dist/authorizer.zip`. Symptom if you forget: every signed-in call returns 403 and CloudWatch logs `PLACEHOLDER code is deployed`. |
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

## Sign-up while no confirmation email can be delivered

The Cognito pool requires a confirmation code by email, and no mail can leave until a sending domain
is verified and SES production access is granted. Until then a new visitor can create an account and
never finish signing up, so the pool gets a PreSignUp trigger that confirms the account at sign-up.

- Code: `lambda/pre-signup.mjs` (pure, tested in `tests/pre-signup.test.mjs`) and
  `lambda/pre-signup-entry.mjs` (reads the switch). `build.mjs` packages `dist/pre-signup.zip`.
- Switch: SSM parameter `/meds-hub/signup-confirmation`, `auto` (confirm now) or `email` (Cognito
  sends the code). `auto` is the deployed default. Flipping back to verified email is one edit to
  that parameter - no rebuild, no web deploy.
- The trigger never sets `autoVerifyEmail`: the account is usable, the address stays unverified
  until something actually verifies it.
- Wiring: create the stack, then attach `PreSignUpFnArn` (stack output) as the user pool's PreSignUp
  trigger. Until it is attached, the pool behaves exactly as it does today.

## Applying `migrations/001-app-schema.sql`

Applied 2026-12-05 as the RDS master user through `meds-hub-catalog-loader` with `{"admin":true,"sql":...}`,
the same route `infra/aws-search-aliases/enable.sh` uses: deploy `meds-hub-catalog` with
`EnableSecretsEndpoint=true`, run the SQL, then set it back to `false` (the endpoint is deleted again,
so nothing is left billing).
**That door is closed now, and the secret is not the way in.** The master user `medshub_admin` is set up for
IAM database authentication, so its password is refused even when the RDS-managed secret has just been
rotated (verified 2026-12-11: rotation succeeded, the password was still rejected with `PAM authentication failed`).
The route that works, used for migrations 010 and 011 on 2026-12-11:

1. Create a temporary IAM role for `lambda.amazonaws.com` with `AWSLambdaVPCAccessExecutionRole` and a single
   `rds-db:connect` statement for `dbuser:<DbResourceId>/medshub_admin`.
2. Create a temporary function in the API VPC with that role, `DB_USER=medshub_admin` and the API's
   `DB_HOST`/`DB_NAME`, from `dist/migrate.zip` (`node build-migrate.mjs <files...>`). It signs an IAM token,
   connects, and runs each embedded file.
3. Invoke it once, read the reported steps, then delete the function, its log group and the role.

`app_owner` cannot authenticate this way (no IAM grant, no login), which is why the migration SQL's
`SET LOCAL ROLE app_owner` only works from the master connection: the master is a member of `app_owner`.


One thing the migration needs first: RDS's master user is not a superuser, so `CREATE SCHEMA app
AUTHORIZATION app_owner` fails with `must be able to SET ROLE "app_owner"` unless the master is a
member of that role. The sequence that works, once, before the migration:

```sql
CREATE ROLE app_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE app_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
GRANT app_owner TO current_user;   -- the master user, as it runs the statement
```

The migration's own role checks still pass afterwards: they look for members *of* `app_api` and
`app_owner`, and this adds a membership *in* `app_owner` for the master only.

## The other stack called `meds-hub-phase2`

There is a stack `meds-hub-phase2` in account 243894880675 (created 2026-10-11, before this one) that
is not this API and is not in this folder. Its description says "private encrypted storage bucket +
edge-api Lambda on the phase 1 HTTP API. No Rx data": an S3 bucket
`meds-hub-storage-243894880675-us-east-1`, its bucket policy, a KMS key, a Lambda `meds-hub-edge-api`,
and two routes `/edge` and `/edge/{proxy+}` on the phase 1 HTTP API. Outputs: `StorageBucketName` and
`EdgeBase`. It answers `GET /edge` today. It shares no route, function or table with
`meds-hub-phase2-api`, which is why the two can coexist; it is the bucket the storage switch would
point at. Nothing in the repo describes it, so treat it as unattributed work from an earlier session
until someone reads it: its Lambda runs as the phase 1 catalog API role rather than one of its own.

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

## Auth move: what is wired, what is unreachable, and the three things that unblock it

State after the 2026-12-04 evening work, on `main`:

| PR | Commit | What it does |
| --- | --- | --- |
| #446 | `d70b722` | Session read, sign-in and sign-out decide their source from the runtime switch (`appwrite`, `cognito`, `both`). `appwrite` is the old code path. |
| #447 | `c6172c8` | Sign-up and password reset go through the adapter. `cognito` uses the emailed 6-digit code (`ForgotPassword` / `ConfirmForgotPassword`); `both` keeps the Appwrite link. |
| #448 | `e0d569d` | Google sign-in through Cognito: hosted-UI `/oauth2/authorize`, the authorization-code exchange against `<domain>/oauth2/token`, and the `/auth/callback` route with a state check. |

All of it sits behind the same switch as `GET /config`. With the switch on `appwrite` (the default, and the only value deployed today) nothing in the app changes behaviour.

### What is wired but unreachable today

- **Reset and sign-up codes.** The calls are correct and unit-tested, but no email can be delivered: the SES account is in the sandbox with no verified identity, and the pool's recovery mechanism is `verified_email`. A user whose address was never verified cannot complete a code reset even once mail works.
- **Google sign-in.** The authorize URL, the code exchange and the callback all exist, but there is no Google identity provider on the pool, no hosted domain, and `VITE_COGNITO_DOMAIN` is unset. With no domain, `signInWithGoogle` sends the user to `/patient-auth?...&oauth=unavailable` and the callback refuses anything without a valid state.
- **The `/config` Lambda change** (the storage switch from #445) is merged but not deployed; the running Lambda still has the old code.

Nothing in these paths reports success it did not get: sign-up and the reset request raise `delivery_unavailable` and the screens say nothing was sent when Cognito returns no delivery destination.

### The three things that unblock it, and what each one unblocks

1. **An AWS credential that can update Lambda code.** Needs `lambda:UpdateFunctionCode` on `meds-hub-phase2-config` in account `243894880675` (us-east-1). The only GitHub OIDC role in the repo is `meds-hub-gh-amplify-deploy`, which is Amplify-only, so every Lambda push so far came from a shell with AWS CLI credentials. Unblocks: deploying the `/config` Lambda so the storage and auth switches can be flipped without a rebuild.
2. **SES: a verified sending identity plus production access.** Account `243894880675`, us-east-1: currently in the sandbox, 200 emails per 24h, 1 per second, zero verified identities. Needs a verified domain (or address) and a production-access request from the account owner. Unblocks: reset codes, sign-up confirmation codes, and the forced reset for imported users. Until then the only working sender is Cognito's built-in one at roughly 50 emails a day, which is enough for a pilot, not for the user base.
3. **The Google OAuth client id and secret, plus a hosted-domain prefix.** The pair lives in the Google Cloud project that owns the existing client; it is not in this repo and the Appwrite console that holds it is blocked. Two console changes go with it: add `https://<DomainPrefix>.auth.us-east-1.amazoncognito.com/oauth2/idpresponse` as an authorized redirect URI in Google, and set `CallbackUrls` on the stack to include `https://medicinesupport.app/auth/callback` (already the default, and now a route that exists). Unblocks: Google sign-in end to end, once `VITE_COGNITO_DOMAIN` is set to `https://<DomainPrefix>.auth.us-east-1.amazoncognito.com` at build time. Stack parameters: `GoogleClientId`, `GoogleClientSecret`, `DomainPrefix` in `infra/aws-auth/cognito.yaml`.

### Pool facts worth remembering

- `UsernameAttributes: [email]`, `AutoVerifiedAttributes: [email]`: a new account needs a confirmation code before first sign-in.
- `AccountRecoverySetting` is `verified_email` only.
- The schema has `email` and `custom:appwrite_id` only, so full name and phone stay in the profile row, not in Cognito.
- Imported users land in `RESET_REQUIRED`: the first sign-in throws `PasswordResetRequiredException` and the app sends them to the code reset flow.

