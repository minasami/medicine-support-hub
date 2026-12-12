# Auth migration: Appwrite Account to AWS

Design note for moving authentication off the blocked Appwrite project. Nothing here is built yet.

## What exists today

Authentication is Appwrite Account, and it is more centralised than the file count suggests.

- `apps/web/src/lib/auth.tsx` is the staff surface: `login(email, password)`, `loginWithGoogle()`, `activateSession(tokens)`, `logout()`, plus a `session` object. Sessions live in `localStorage` under `medicine_support_staff_session`.
- `apps/web/src/lib/patient-auth.tsx` is the patient surface, with a compatibility layer over Appwrite REST paths for `user_profiles` and organization membership.
- Everywhere else uses only three calls: `account.get()` (10 sites), `account.createJWT()` (7 sites, to call Appwrite Functions), and the push-target calls (`createPushTarget`, `updatePushTarget`, `deletePushTarget`).
- Server-side work runs as Appwrite Functions, invoked with `functions.createExecution` (delete-account, pharmacy quotes, b2b, company claims, and more).

So the blast radius of replacing auth is two modules plus the `createJWT` and `createExecution` call sites. The other 30-odd files import `databases` and `storage`, which is the Rx and storage migration, not this one.

## Target

- **Identity**: Amazon Cognito user pool, email + password, with Google as a federated identity provider so `loginWithGoogle` keeps working.
- **API auth**: API Gateway JWT authorizer on the existing HTTP API, so a Lambda can identify the caller without a second lookup.
- **Server work**: Appwrite Functions become Lambdas behind that authorizer.
- **Client**: one adapter module that keeps the current interface (`login`, `activateSession`, `logout`, `session`, `getCurrentUser`), selected by `VITE_AUTH_PROVIDER`. Unset means Appwrite, so rollback is an env change, not a revert.

Keeping the interface is the point. It is what makes this a two-module change instead of a 38-file rewrite.

## The hard part: passwords cannot come across

Appwrite does not expose password hashes, and Cognito's migration Lambda trigger only helps when you have hashes to verify against. We do not. So there is no silent migration: **every user signs in again and sets a new password.**

That is a product decision, not a technical one, and it should be Mena's:

1. **Forced reset with a notice** (recommended). Import the email addresses into the pool with no password, then send a "set your password" link. Everyone is locked out until they act, so this needs a heads-up email and a grace period before cutover.
2. **Dual run**. Keep Appwrite auth alive as long as it answers, and migrate each user at their next successful sign-in (capture the password at login and create the Cognito user then). This is gentler but needs Appwrite to stay reachable, which is exactly what we cannot rely on.

If Appwrite stays blocked, option 2 is not available and option 1 is the only path.

## Phases

- **2a, adapter only.** Add the auth provider interface and wire `auth.tsx` and `patient-auth.tsx` through it, still backed by Appwrite. No user-visible change. This is the piece that makes everything after it small.
- **2b, Cognito sign-in.** Create the user pool, Google IdP, app client, and the callback URLs (`medicinesupport.app`, `www`, and the Amplify preview). Implement the Cognito adapter. Test with staff accounts only.
- **2c, API authorizer.** Attach the JWT authorizer to the HTTP API and replace `account.createJWT` with the Cognito access token. Lambdas read `sub` from the token claims.
- **2d, functions to Lambdas.** Port the Functions that matter for signed-in users first: account deletion, then the pharmacy quote and b2b paths.
- **2e, cutover.** Staff first, then patients, with the notice and reset flow from the decision above.

## Risks and open questions

- **Token storage.** Today's session lives in `localStorage`, so XSS already means session theft. Cognito refresh tokens are longer-lived than an Appwrite session, so this gets slightly worse unless we move to an httpOnly cookie with a small BFF. Worth deciding before 2b, not after.
- **Google sign-in.** Federated identities in Cognito need their own client ID and secret and exact redirect URIs. Any user who only ever used Google needs the same reset notice.
- **Email delivery.** Cognito sends its own verification and reset mail unless we wire SES. The account already uses SendGrid for transactional mail; Cognito through SES is cleaner but needs the domain verified in SES in this region.
- **Push targets.** The three push calls move to SNS or stay on whatever push service is chosen. Out of scope for 2b, but they block push notifications until done.
- **Cost.** Cognito's free tier covers this user base comfortably; the cost is not a reason to avoid it.

## What this unblocks

Auth is the gate. Storage (stage 3) needs an identity to attach objects to, the Rx write path (stage 4) needs a caller identity, and company/B2B (stage 5) needs roles. Nothing else can be finished before this.
