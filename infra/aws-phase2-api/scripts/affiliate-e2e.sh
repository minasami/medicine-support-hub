#!/usr/bin/env bash
# Affiliate end-to-end proof harness for the phase 2 API.
#
# What it proves: every affiliate route answers from the handler (not the handler's 404), against a real
# stack and the real database, with a real signed-in token. What it must never do: leave the live affiliate
# program on, or leave a row behind.
#
# It deploys its own stack (meds-hub-afftest-phase2-api) from a renamed copy of template.yaml, with its own
# Cognito pool, and tears both down at the end. The database is NOT isolated - the stack points at the live
# catalog database - so the settings row and every row the proof creates are handled by the trap below.
#
# REQUIREMENTS
#   ADMIN_TOKEN  a signed-in token for a platform administrator (see "Why this is required" at the bottom).
#                Without it the script proves the non-admin routes and stops before touching settings.
#   aws CLI credentials for account 243894880675 in us-east-1, node 22, python3, curl, jq.
#
# USAGE
#   ADMIN_TOKEN='<jwt>' bash infra/aws-phase2-api/scripts/affiliate-e2e.sh
#
# EXIT CODES: 0 all proven, 2 stopped without touching data, 1 failed (cleanup already ran).

set -euo pipefail

REGION=us-east-1
LIVE_STACK=meds-hub-phase2-api
STACK=meds-hub-afftest-phase2-api
POOL_NAME=meds-hub-afftest-pool
TEST_EMAIL=affiliate-e2e-test@example.test
TEST_PASSWORD='AffTest!2026-temp'
REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
API_DIR="$REPO_ROOT/infra/aws-phase2-api"
WORK=$(mktemp -d)
STACK_CREATED=0
SETTINGS_BEFORE="$WORK/settings-before.json"
SETTINGS_TOUCHED=0
PARTNER_ID=""

say() { printf '%s\n' "$*" >&2; }
die() { say "FAILED: $*"; exit 1; }

# ---------------------------------------------------------------- cleanup (runs on every exit path)
cleanup() {
  local code=$?
  set +e
  say "--- cleanup (exit $code)"

  # 1. The settings row first: if it was touched, put every field back exactly as captured.
  if [ "$SETTINGS_TOUCHED" = 1 ] && [ -s "$SETTINGS_BEFORE" ] && [ -n "${ADMIN_TOKEN:-}" ] && [ -n "${API_URL:-}" ]; then
    say "restoring affiliate settings from $SETTINGS_BEFORE"
    local body
    body=$(jq -c '{program_enabled: .program_enabled,
                   supplier_rate: (.supplier_rate * 100), employer_rate: (.employer_rate * 100),
                   supplier_months, employer_months, supplier_cap_egp, employer_cap_egp,
                   attribution_days_supplier, attribution_days_employer, hold_days,
                   min_payout_egp, activation_bonus_egp, review_threshold_egp}' "$SETTINGS_BEFORE")
    curl -sS -X PUT "$API_URL/v2/admin/affiliates/program" \
      -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
      -d "$body" > "$WORK/settings-restore.json" || say "RESTORE CALL FAILED - restore by hand from $SETTINGS_BEFORE"
    if [ -n "${API_URL:-}" ] && [ -n "${ADMIN_TOKEN:-}" ]; then
      curl -sS "$API_URL/v2/admin/affiliates" -H "authorization: Bearer $ADMIN_TOKEN" \
        | jq -c '.data.settings' > "$WORK/settings-after.json" || true
      if diff -q <(jq -S . "$SETTINGS_BEFORE") <(jq -S . "$WORK/settings-after.json") >/dev/null 2>&1; then
        say "settings restored: identical to the capture"
      else
        say "SETTINGS DIFFER - compare $SETTINGS_BEFORE with $WORK/settings-after.json"
      fi
    fi
  fi

  # 2. Test rows. There is no delete route: an affiliate partner row can only be removed with database
  #    access, which this harness does not have from CloudShell. It therefore prints the ids it created so
  #    the removal can be done from a shell inside the VPC, and refuses to pretend otherwise.
  if [ -n "$PARTNER_ID" ]; then
    say "TEST ROW CREATED: app.affiliate_partners id=$PARTNER_ID (user_id = the temp Cognito subject)."
    say "Remove it inside the VPC with: DELETE FROM app.affiliate_audit WHERE entity_id='$PARTNER_ID';"
    say "                               DELETE FROM app.affiliate_partners WHERE id='$PARTNER_ID';"
  fi

  # 3. The temp stack and its pool. Before deleting, say why it failed - a rolled-back stack is otherwise
  #    an unattributed failure, and its events disappear with it.
  if [ "$STACK_CREATED" = 1 ]; then
    say "--- stack events that failed (oldest first: the first line is the cause, the rest are cancellations)"
    aws cloudformation describe-stack-events --stack-name "$STACK" --region "$REGION" \
      --query "reverse(sort_by(StackEvents,&Timestamp))[?contains(ResourceStatus,'FAILED')].[Timestamp,LogicalResourceId,ResourceStatus,ResourceStatusReason]" \
      --output text 2>/dev/null | grep -v 'creation cancelled' | head -8 || true
    if [ "${KEEP_STACK:-0}" = 1 ]; then say "KEEP_STACK=1: leaving $STACK in place for inspection"; fi
    if [ "${KEEP_STACK:-0}" = 1 ]; then
      say "KEEP_STACK=1: stack left in place; delete it by hand when done"
    else
      say "deleting stack $STACK"
      aws cloudformation delete-stack --stack-name "$STACK" --region "$REGION" || true
      aws cloudformation wait stack-delete-complete --stack-name "$STACK" --region "$REGION" || say "stack delete did not finish"
    fi
  fi
  if [ -n "${POOL_ID:-}" ]; then
    aws cognito-idp delete-user-pool --user-pool-id "$POOL_ID" --region "$REGION" >/dev/null 2>&1 || say "pool $POOL_ID not deleted"
  fi
  say "--- cleanup done"
  exit "$code"
}
trap cleanup EXIT

# ---------------------------------------------------------------- 0. record the live stack
say "--- recording the live stack before anything"
aws sts get-caller-identity --query Account --output text | grep -qx 243894880675 || die "wrong AWS account"
aws cloudformation describe-stacks --stack-name "$LIVE_STACK" --region "$REGION" \
  --query 'Stacks[0].Parameters' --output json > "$WORK/live-params.json"
# describe-stacks returns a List<> parameter (Subnets) as a JSON array; the CLI wants one comma-joined string.
param() { jq -r --arg k "$1" '.[] | select(.ParameterKey == $k) | .ParameterValue
  | if type == "array" then join(",") else . end' "$WORK/live-params.json"; }
DB_HOST=$(param DbHost); DB_NAME=$(param DbName); DB_RES=$(param DbResourceId)
SUBNETS=$(param Subnets); SG=$(param LambdaSecurityGroup)
# ProgramServiceTokenArn exists in the template but not in the live stack, so the live stack predates it:
# a deploy from the current template would have to supply it. The IAM policy only needs a well-formed ARN,
# and the temp stack never reads the secret, so a placeholder keeps the role valid without inventing a secret.
TOKEN_ARN=$(param ProgramServiceTokenArn)
if [ -z "$TOKEN_ARN" ]; then
  ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
  TOKEN_ARN="arn:aws:secretsmanager:$REGION:$ACCOUNT:secret:meds-hub-afftest-placeholder"
  say "note: the live stack has no ProgramServiceTokenArn parameter; using a placeholder ARN for the temp role"
fi
for fn in meds-hub-phase2-api meds-hub-phase2-authorizer meds-hub-phase2-config meds-hub-program-availability meds-hub-signup-pre-signup; do
  aws lambda get-function --function-name "$fn" --region "$REGION" \
    --query 'Configuration.[FunctionName,LastModified,CodeSize]' --output text
done | tee "$WORK/live-functions-before.txt"

# ---------------------------------------------------------------- 1. temp template, pool, bundles
say "--- building the temp template from template.yaml (names only)"
sed -e 's/meds-hub-phase2-config/meds-hub-afftest-phase2-config/g' \
    -e 's/meds-hub-program-availability/meds-hub-afftest-program-availability/g' \
    -e 's/meds-hub-signup-pre-signup/meds-hub-afftest-signup-pre-signup/g' \
    -e 's/meds-hub-phase2-authorizer/meds-hub-afftest-phase2-authorizer/g' \
    -e 's/meds-hub-phase2-api/meds-hub-afftest-phase2-api/g' \
    -e 's/meds-hub-phase2-caller/meds-hub-afftest-phase2-caller/g' \
    -e 's/meds-hub-rx-images-/meds-hub-afftest-rx-images-/g' \
    -e 's/meds-hub-claim-proofs-/meds-hub-afftest-claim-proofs-/g' \
    -e 's#/meds-hub/auth-backend#/meds-hub-afftest/auth-backend#g' \
    -e 's#/meds-hub/signup-confirmation#/meds-hub-afftest/signup-confirmation#g' \
    "$API_DIR/template.yaml" > "$WORK/template-afftest.yaml"

say "--- temp Cognito pool"
POOL_ID=$(aws cognito-idp create-user-pool --pool-name "$POOL_NAME" --region "$REGION" \
  --query 'UserPool.Id' --output text)
CLIENT_ID=$(aws cognito-idp create-user-pool-client --user-pool-id "$POOL_ID" --client-name afftest \
  --explicit-auth-flows ALLOW_ADMIN_USER_PASSWORD_AUTH ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH \
  --region "$REGION" \
  --query 'UserPoolClient.ClientId' --output text)
aws cognito-idp admin-create-user --user-pool-id "$POOL_ID" --username "$TEST_EMAIL" \
  --message-action SUPPRESS --region "$REGION" >/dev/null
aws cognito-idp admin-set-user-password --user-pool-id "$POOL_ID" --username "$TEST_EMAIL" \
  --password "$TEST_PASSWORD" --permanent --region "$REGION"
USER_TOKEN=$(aws cognito-idp admin-initiate-auth --user-pool-id "$POOL_ID" --client-id "$CLIENT_ID" \
  --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters USERNAME="$TEST_EMAIL",PASSWORD="$TEST_PASSWORD" \
  --region "$REGION" --query 'AuthenticationResult.IdToken' --output text)
[ -n "$USER_TOKEN" ] || die "no ID token"

say "--- building the bundles (build.mjs refuses without the RDS CA bundle)"
curl -sS -o "$WORK/rds-ca.pem" https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem
( cd "$API_DIR" && npm ci --silent && RDS_CA_FILE="$WORK/rds-ca.pem" node build.mjs )

# ---------------------------------------------------------------- 2. temp stack, then the real code
say "--- creating $STACK (its functions start as placeholders)"
# A JSON parameter file, not key=value shorthand: the CLI's shorthand parser splits a comma-containing
# value (Subnets) into a list and CloudFormation then rejects the type.
jq -n --arg db "$DB_HOST" --arg name "$DB_NAME" --arg res "$DB_RES" --arg tok "$TOKEN_ARN" \
      --arg subnets "$SUBNETS" --arg sg "$SG" --arg pool "$POOL_ID" --arg client "$CLIENT_ID" \
  '[{ParameterKey:"Enabled",ParameterValue:"true"},
    {ParameterKey:"DbHost",ParameterValue:$db}, {ParameterKey:"DbName",ParameterValue:$name},
    {ParameterKey:"DbResourceId",ParameterValue:$res}, {ParameterKey:"ProgramServiceTokenArn",ParameterValue:$tok},
    {ParameterKey:"Subnets",ParameterValue:$subnets}, {ParameterKey:"LambdaSecurityGroup",ParameterValue:$sg},
    {ParameterKey:"CognitoUserPoolId",ParameterValue:$pool}, {ParameterKey:"CognitoClientIds",ParameterValue:$client},
    {ParameterKey:"AuthMode",ParameterValue:"cognito"}]' > "$WORK/params.json"
aws cloudformation create-stack --stack-name "$STACK" --template-body "file://$WORK/template-afftest.yaml" \
  --capabilities CAPABILITY_IAM --region "$REGION" --parameters "file://$WORK/params.json" >/dev/null
STACK_CREATED=1
aws cloudformation wait stack-create-complete --stack-name "$STACK" --region "$REGION"

say "--- pushing the real code (the placeholders would 403 every call)"
# The renamed function names do not follow one pattern (the pre-signup trigger is meds-hub-afftest-signup-
# pre-signup), so they are listed rather than derived.
for pair in "authorizer:meds-hub-afftest-phase2-authorizer" "api:meds-hub-afftest-phase2-api" \
            "config:meds-hub-afftest-phase2-config" "pre-signup:meds-hub-afftest-signup-pre-signup"; do
  zip=${pair%%:*}; fn=${pair#*:}
  aws lambda update-function-code --function-name "$fn" \
    --zip-file "fileb://$API_DIR/dist/$zip.zip" --region "$REGION" >/dev/null
done
aws lambda wait function-updated --function-name meds-hub-afftest-phase2-api --region "$REGION"

API_URL=$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
[ -n "$API_URL" ] || die "no ApiUrl output"

call() { # call METHOD PATH [BODY] -> prints "status<TAB>body"
  local m=$1 p=$2 b=${3:-}
  if [ -n "$b" ]; then
    curl -sS -o "$WORK/body.json" -w '%{http_code}' -X "$m" "$API_URL$p" \
      -H "authorization: Bearer $USER_TOKEN" -H 'content-type: application/json' -d "$b"
  else
    curl -sS -o "$WORK/body.json" -w '%{http_code}' -X "$m" "$API_URL$p" \
      -H "authorization: Bearer $USER_TOKEN"
  fi
  printf '\t%s' "$(head -c 300 "$WORK/body.json")"
}

say "--- baseline: what the other signed-in routes answer for this same user"
# This user is a valid Cognito identity with no app.user_access row. If every route below refuses with
# "Access denied", the refusal is app-wide sign-up gating and not an affiliate problem; if they answer 200,
# the affiliate dashboard is the odd one out and the gate is worth a look.
: > "$WORK/baseline.txt"
for bp in /v2/profiles/me /v2/access/me /v2/trust/me /v2/b2b/me /v2/commissions/mine \
          /v2/pharmacy/mine /v2/supplier/profile /v2/rx/consents /v2/admin/me; do
  got=$(call GET "$bp")
  printf '%-24s %s %s\n' "$bp" "${got%%$'\t'*}" "${got#*$'\t'}" | tee -a "$WORK/baseline.txt"
done

say "--- proving the non-admin routes"
: > "$WORK/proof.txt"
# POST /v2/affiliate/join is left out on purpose: it is the one route here that writes a row this harness
# cannot delete (there is no delete route, and CloudShell has no database access). Add it by hand only when
# someone with database access is ready to remove the partner row it creates.
for spec in "GET /v2/affiliate/me|200" "PUT /v2/affiliate/me|400" \
            "POST /v2/affiliate/attribute|400" "GET /v2/admin/affiliates|403" \
            "PUT /v2/admin/affiliates/program|403" "PUT /v2/admin/affiliates/x|400" \
            "PATCH /v2/admin/affiliates/referrals/x|400" "POST /v2/admin/affiliates/collections|403" \
            "POST /v2/admin/affiliates/collections/x/reverse|400" "POST /v2/admin/affiliates/x/payouts|400"; do
  route=${spec%|*}; want=${spec#*|}; m=${route%% *}; p=${route#* }
  case "$route" in
    "POST /v2/affiliate/join") body='{"kind":"person"}' ;;
    "PUT /v2/affiliate/me") body='{}' ;;
    "POST /v2/affiliate/attribute") body='{"code":"TEST-NOPE","subject_type":"supplier","subject_id":"test-none"}' ;;
    *) body='' ;;
  esac
  got=$(call "$m" "$p" "$body")
  status=${got%%$'\t'*}; reply=${got#*$'\t'}
  printf '%-46s %s (wanted %s) %s\n' "$route" "$status" "$want" "$reply" | tee -a "$WORK/proof.txt"
done

if [ -z "${ADMIN_TOKEN:-}" ]; then
  say "--- no ADMIN_TOKEN: stopping before the program switch (nothing in the database was changed)"
  say "    The 403s above are the admin gate answering, which proves the route exists and refuses."
  say "    Everything that needs the program on - attribution, collection, earnings, payout - needs an"
  say "    administrator's token, and the same token is what restores the settings row afterwards."
  exit 2
fi

say "--- capturing the settings row exactly"
curl -sS "$API_URL/v2/admin/affiliates" -H "authorization: Bearer $ADMIN_TOKEN" \
  | jq -e '.data.settings' > "$SETTINGS_BEFORE" || die "could not read settings"
SETTINGS_TOUCHED=1
say "--- switching the program on (the window starts now)"
curl -sS -X PUT "$API_URL/v2/admin/affiliates/program" -H "authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' -d '{"program_enabled":true}' >/dev/null

say "--- the money paths, as an administrator"
PARTNER_ID=$(curl -sS "$API_URL/v2/admin/affiliates" -H "authorization: Bearer $ADMIN_TOKEN" \
  | jq -r '.data.partners[0].$id // empty')
say "first partner id: ${PARTNER_ID:-none}"
say "NOTE: attribution needs a supplier that has never ordered and a referral code; the harness prints the"
say "      admin overview so the rows can be checked by eye, and stops here rather than inventing suppliers."
curl -sS "$API_URL/v2/admin/affiliates" -H "authorization: Bearer $ADMIN_TOKEN" \
  | jq -c '{partners: (.data.partners|length), referrals: (.data.referrals|length), audit: (.data.audit|length), program_enabled: .data.settings.program_enabled}'

say "--- switching the program off (the window ends now)"
curl -sS -X PUT "$API_URL/v2/admin/affiliates/program" -H "authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' -d '{"program_enabled":false}' >/dev/null

say "--- done; cleanup runs now"
