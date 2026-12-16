# Deploying the phase 2 API stack (and why the order matters)

`meds-hub-phase2-api` in account `243894880675`, us-east-1. Nothing in `.github/workflows` deploys
this stack: the only workflow that mentions this folder is `aws-modules.yml`, and it runs the tests.
Every deploy so far was a shell with AWS credentials, which is why the trap below has not fired yet.

## The trap: a stack update replaces every function's code with a placeholder

`template.yaml` cannot inline the real code, so five resources carry placeholder bodies:

| Resource | Placeholder in the template |
| --- | --- |
| `ApiFn` (`meds-hub-phase2-api`) | `exports.handler = async () => ({statusCode: 503, body: 'code not deployed yet'})` |
| `AuthorizerFn` (`meds-hub-phase2-authorizer`) | `isAuthorized: false` for every caller |
| `ConfigFn` (`meds-hub-phase2-config`) | static `{"authBackend":"both"}` |
| `ProgramAvailabilityFn` (`meds-hub-program-availability`) | `503 Program availability bundle not deployed` |
| `PreSignUpFn` (`meds-hub-signup-pre-signup`) | pass-through |

So **`update-stack` silently replaces the running code with placeholders.** If the authorizer is left on
its placeholder, every authenticated request answers 403 and CloudWatch logs `PLACEHOLDER code is
deployed`. The API still looks healthy: the routes exist, the stage is up, only the caller is refused.

A deploy is therefore one sequence, not two steps: update the stack, then push the real bundles for all
four code functions before anyone uses the API. Do not run the update in one shell and the code push
later.

## What a deploy needs

- AWS credentials that can `cloudformation:UpdateStack`, `iam:PassRole`, `lambda:UpdateFunctionCode`
  and `lambda:GetFunctionConfiguration`. The only GitHub OIDC role in the repo
  (`meds-hub-gh-amplify-deploy`) is Amplify-only, so there is no in-repo path today.
- The stack's current parameter values (below), and the official us-east-1 RDS CA PEM bundle, because
  `build.mjs` refuses to package `api` without `RDS_CA_FILE`.
- Node 22 and `npm ci` inside `infra/aws-phase2-api`.

Current parameters of the live stack, read 2026-12-16:

```
Enabled               true
DbHost                meds-hub-catalog-pg.c67cuq1oclrk.us-east-1.rds.amazonaws.com
DbName                meds-hub
Subnets               subnet-0929145afb845c7f5,subnet-0e0f406c13050c8fa
LambdaSecurityGroup   sg-04e22009f32eb4c4a
CognitoUserPoolId     us-east-1_RUj1pghUV
CognitoClientIds      7ut48afutvqug5tb0lckknkdr
AppwriteEndpoint      https://fra.cloud.appwrite.io/v1
AppwriteProject       6a54ac3a00272c02d6e0
AuthorizerCacheTtl    300
DbResourceId          db-GX4QLYLQ4WGH4VZ676XQRV7AQ
AuthMode              cognito (the stack's initial value and the authorizer's fallback; the live switch is
                      the SSM parameter /meds-hub/auth-backend, which can differ without a deploy)
ProgramServiceTokenArn (not printed here - it is a Secrets Manager ARN, read it, do not guess)
```

A consequence worth knowing before touching this: the authorizer's fallback is `cognito`, so if the SSM
switch cannot be read, only Cognito ID tokens are accepted. Appwrite JWTs are refused in that state, which
looks like "every signed-in user is logged out" and is not a handler bug.

## Pre-deploy check: the template may declare parameters the stack does not have

Observed 2026-12-16: the template declares `ProgramServiceTokenArn`, and the live stack has no such
parameter. Its parameters are exactly:

```
LambdaSecurityGroup AppwriteProject Enabled WebOrigins AuthorizerCacheTtl Subnets
CognitoUserPoolId DbHost DbName AppwriteEndpoint DbResourceId AuthMode CognitoClientIds
```

So the live stack predates that parameter, and an `update-stack` from the current template will demand a
value for it. The parameter feeds an IAM policy (`ProgramAvailabilityRole`), which is why an empty value does
not fail quietly: CloudFormation rejects the role with `Resource must be in ARN format or "*"`, which is how
this was found.

Run both checks before deploying, and stop if either surprises you:

```bash
# 1. Parameter drift: what the template wants vs what the stack has.
sed -n '/^Parameters:/,/^Conditions:/p' infra/aws-phase2-api/template.yaml | grep -oE '^  [A-Za-z][A-Za-z0-9]*' | tr -d ' '
aws cloudformation describe-stacks --stack-name meds-hub-phase2-api \
  --query 'Stacks[0].Parameters[].ParameterKey' --output text | tr '\t' '\n' | sort

# 2. Does the secret that parameter names actually exist?
aws secretsmanager list-secrets --query 'SecretList[].Name' --output text | tr '\t' '\n' | grep -i -e program -e token || echo 'NO MATCHING SECRET'
aws secretsmanager describe-secret --secret-id <the ARN or name> || echo 'SECRET DOES NOT EXIST'
```

If the secret does not exist, create it (or pass the ARN of the real one) before the stack update. Do not
pass a placeholder to production: the policy would be valid and the program-availability route would fail at
run time instead of at deploy time, which is the failure this check exists to prevent.

## The sequence

Run it from a shell with credentials, in this order, without stopping between 2 and 3.

```bash
set -euo pipefail
STACK=meds-hub-phase2-api
cd infra/aws-phase2-api

# 0. Record what is running now, so a rollback has something to go back to.
aws cloudformation describe-stacks --stack-name $STACK --query 'Stacks[0].Parameters' --output json > /tmp/stack-params-before.json
for fn in meds-hub-phase2-api meds-hub-phase2-authorizer meds-hub-phase2-config meds-hub-program-availability meds-hub-signup-pre-signup; do
  aws lambda get-function --function-name $fn --query 'Configuration.[FunctionName,LastModified,CodeSize,Version]' --output text
  aws lambda publish-version --function-name $fn --query 'Version' --output text   # a named version to roll back to
done

# 1. Build the bundles (api, authorizer, config, pre-signup).
export RDS_CA_FILE=/path/to/us-east-1-bundle.pem
npm ci && node build.mjs
ls -l dist/*.zip

# 2. Update the stack. Every function's code becomes a placeholder here.
aws cloudformation deploy --stack-name $STACK --template-file template.yaml \
  --parameter-overrides Enabled=true DbHost=... DbName=meds-hub DbResourceId=... \
    ProgramServiceTokenArn=... Subnets=subnet-...,subnet-... LambdaSecurityGroup=sg-... \
    CognitoUserPoolId=... CognitoClientIds=... AuthMode=cognito \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset

# 3. Push the real code for every function the template placeholder replaced. Same shell, immediately.
aws lambda update-function-code --function-name meds-hub-phase2-authorizer --zip-file fileb://dist/authorizer.zip
aws lambda update-function-code --function-name meds-hub-phase2-api --zip-file fileb://dist/api.zip
aws lambda update-function-code --function-name meds-hub-phase2-config --zip-file fileb://dist/config.zip
aws lambda update-function-code --function-name meds-hub-signup-pre-signup --zip-file fileb://dist/pre-signup.zip
aws lambda wait function-updated --function-name meds-hub-phase2-api
aws lambda wait function-updated --function-name meds-hub-phase2-authorizer
```

## Verification: prove the authorizer is live, not placeholder

A 200 on a public route proves nothing; the authorizer only runs on authenticated routes.

```bash
# 1. The placeholder is a few hundred bytes. The real bundle is much larger.
aws lambda get-function --function-name meds-hub-phase2-authorizer --query 'Configuration.[LastModified,CodeSize]' --output text

# 2. Note what a 401 does NOT prove: the placeholder authorizer also denies, so an unauthenticated
#    401 looks identical either way. Only a request carrying a real token separates them.

# 3. A request with a real signed-in token must reach the handler. On a build that has the affiliate
#    layer, GET /v2/affiliate/me answers 200 with {"data":{"partner":null,...}} for a user who has not
#    joined; on a build without it, the body is {"error":"Route not found"}.
curl -s -H "authorization: Bearer $TOKEN" "$API_URL/v2/affiliate/me"

# 4. No PLACEHOLDER line in the authorizer's log group since the deploy - this, with CodeSize, is the
#    evidence that the real verifier is running.
aws logs filter-log-events --log-group-name /aws/lambda/meds-hub-phase2-authorizer \
  --filter-pattern 'PLACEHOLDER' --start-time $(( $(date +%s) * 1000 - 900000 )) --query 'events[].message'
```

## Rollback

Every function has a version from step 0. Roll the authorizer back first, then the API:

```bash
aws lambda update-alias --function-name meds-hub-phase2-authorizer --name live --function-version <prev>   # if an alias is in use
# or, with no alias: re-push the previous bundle
aws lambda update-function-code --function-name meds-hub-phase2-authorizer --zip-file fileb://authorizer-previous.zip
```

The stack itself can be rolled back with `aws cloudformation rollback-stack --stack-name meds-hub-phase2-api`,
but that restores the template's placeholders again, so the code push in step 3 has to follow it.

## Closing the trap properly

Give the deploy job a role that can `cloudformation:UpdateStack` on this stack plus
`lambda:UpdateFunctionCode` on exactly these five functions, and make the workflow one job that runs
steps 2 and 3 together. Until then, this file is the procedure, and the sequence must not be split.

## The affiliate end-to-end proof (uses the live database)

The stack takes `DbHost`/`DbName` as parameters and they point at the live catalog database, so a temp
stack has no database isolation: `app.affiliate_settings` is one row shared with production. Proving the
money paths therefore means switching the live program on for the length of the run, under these rules:

1. Before touching anything, dump the settings row exactly:
   `SELECT to_jsonb(s) FROM app.affiliate_settings s;` to a file, and diff it field by field when restoring.
   Restoring means writing the captured values back, not setting `program_enabled=false`.
2. Every row created carries a test marker that cannot be mistaken for a person: partner codes and
   names prefixed `TEST-`, emails at `@example.test`, subjects named `test-...`.
3. No money moves. A payout row may be recorded to exercise `affiliate_pay`; nothing is sent, transferred
   or triggered.
4. Before and after, the same counts:
   `SELECT (SELECT count(*) FROM app.affiliate_partners), (SELECT count(*) FROM app.affiliate_referrals), (SELECT count(*) FROM app.affiliate_collections), (SELECT count(*) FROM app.affiliate_earnings), (SELECT count(*) FROM app.affiliate_payouts), (SELECT count(*) FROM app.affiliate_audit);`
   The two readings must be identical, and the test rows must be deleted in dependency order
   (earnings → payouts → collections → referrals → partners), with the audit rows for those ids removed too.
5. If a run dies partway, the first action of the next one is restoring the settings row and deleting the
   test rows - before any report.
6. The window when the program is on gets reported in the run where it happens.

`app.affiliate_audit` is append-only by design; deleting the test rows' audit entries is the one place
this procedure writes to it, and it must be done by id, only for the ids the proof created.

## A function that exists only in production

A function whose definition exists only in production is a function nobody has reviewed, and this one
decides whether money leaves. If it happens again on a money path, stop before touching it: capture the
live definition, read it, and report it before anything is written into a migration.
`042-affiliate-pay-review-override.sql` is the record of the one time it did, and its header says where
that definition came from.
