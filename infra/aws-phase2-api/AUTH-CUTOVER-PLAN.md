# Auth cutover: the route we are not taking

Status: record of a rejected option. This is not the plan. The plan is the forced-reset path in `DATA-MOVE-PLAN.md`.

## Decision

On Dec 4 the Appwrite projects were blocked for commercial use on the Education plan. Support offered one route back: upgrade to Pro at USD 40/month, which would lift the block and make the data exportable.

The owner decided not to pay. So:

- the block stays, and nothing is exportable from that project;
- the old accounts, collections and files are gone for our purposes;
- anyone who comes back signs up again on the new stack;
- password preservation is not available, because it required the old auth service to stay reachable during cutover.

This document exists so that nobody re-opens the question without the facts.

## Why the tempting route does not work anyway

The support reply suggested users could be carried over "with their passwords intact". That is true for a move between two projects of the same service, not for a move onto AWS:

- the users API of that service manages users but does not return stored password material;
- a Pro backup is a database backup that restores back into that service;
- so there were never hashes to import into Cognito.

The only password-preserving shape was a Cognito Migrate user Lambda trigger that verifies a password against the old auth service at first sign-in (<https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-import-using-lambda.html>). That needs the old service reachable for the whole cutover window, and it will not be. Even with the upgrade it had open gaps: the documented trigger covers password sign-in, so MFA-enabled accounts had no equivalent path, and the Account API rate limits at launch volume were unknown.

## What the real plan is

- New accounts on Cognito, created by signing up again (#447 covers sign-up and reset, and is honest when no mail can be sent).
- Anyone returning from the old system signs up fresh; there is no account linkage to preserve, because no record of those accounts is reachable.
- The reset flow stays as it is: it is a normal account flow now, not a migration tool.
- Everything else - documents, files, teams, functions - lands on AWS per `DATA-MOVE-PLAN.md`.

## What this costs us

- Returning users lose their history unless they re-enter it.
- Support has to explain "sign up again" rather than "your password still works".
- Any feature that assumed an existing user id from the old system must not assume it exists.
