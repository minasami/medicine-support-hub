# Auth cutover: what changes if the Appwrite block is lifted

Status: plan only, written Dec 4 while the Appwrite projects are blocked. Nothing here is deployed.

## The question this answers

Appwrite support says the block stays while the organization is on the Education plan, and that upgrading to Pro (USD 40/month for both projects) lifts the block and makes the data exportable, with users carried over "with their passwords intact".

If that upgrade is paid for, the forced-reset assumption in `DATA-MOVE-PLAN.md` stops being the primary path. This document records what actually changes, and what still does not work.

## What Pro unlocks (documented)

- The block is lifted on both projects, so the app's reads stop returning `general_resource_blocked` and the data becomes exportable.
- Database backups become available on Pro, with a daily backup policy: <https://appwrite.io/docs/products/databases/backups>
- The Users API is usable with an API key, enough to list every user with their id, email, name and verification state: <https://appwrite.io/docs/products/auth/users>

## What it does not unlock

Password hashes are not part of either route. The Users API manages users; it does not return stored password material, and a Pro backup is a database backup that restores into Appwrite. So "passwords intact" holds for an Appwrite-to-Appwrite move, not for a move into Cognito.

That decides the shape of the migration: hashes cannot be bulk-imported into Cognito, and the plan must not assume they can.

## The route that does preserve passwords

Amazon Cognito has a Migrate user Lambda trigger: on a user's first sign-in, Cognito calls the Lambda with the submitted username and password, the Lambda checks them against the old directory, and returns the user's attributes for Cognito to store. Source: <https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-import-using-lambda.html>

Applied here:

1. Keep the Appwrite project reachable for a cutover window (the Pro month).
2. The Lambda verifies the password by asking Appwrite to create a session with the submitted credentials. Success means the password was right; no hash ever leaves Appwrite.
3. On success the Lambda returns the user's attributes; Cognito creates the user with the password the user just typed.
4. Users who sign in during the window keep their password and never see a reset.
5. Users who do not sign in during the window fall back to the reset flow already built in #447, which is honest when no mail can be sent.

Two constraints from the AWS documentation that touch client code:

- the app client must enable `USER_PASSWORD_AUTH` or `ADMIN_USER_PASSWORD_AUTH`, because Cognito needs the plaintext password to hand to the Lambda; the default `USER_SRP_AUTH` flow hides it from the function.
- the Lambda needs outbound access to the Appwrite endpoint and an Appwrite key scoped to the verification call.

## What this changes in DATA-MOVE-PLAN.md

| Area | Forced reset (today) | If Pro is paid |
| --- | --- | --- |
| Users | bulk import plus forced email reset for everyone | migrate on first sign-in; reset only for users who never return in the window |
| Password hashes | unavailable, not needed | still unavailable, not needed |
| Mail (SES) | reset mail needs a verified identity and production access | still needed, but only for the fallback path |
| Documents, files, teams | export blocked | exportable; the mapping in `DATA-MOVE-PLAN.md` stands |
| Cutover window | none, nothing to cut over from | one Pro month, extendable |

## Open questions before anyone commits to a cutover date

- What does the trigger do for a user with MFA enabled? The documented trigger covers password sign-in, and an MFA step in the old system has no equivalent in the new one without extra work. This is the one that can silently lock people out.
- Does Appwrite's Account API accept session-create calls from a Lambda at the rate a launch produces, and what are its limits?
- How do disabled or unverified Appwrite accounts behave when the trigger fires?
- Does the Pro month have to cover the tail of users who sign in late?

None of these are answered by the support reply, and each one changes how long the Appwrite subscription has to stay live.
