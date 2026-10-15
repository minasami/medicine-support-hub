#!/usr/bin/env bash
# Enable collaborative search aliases on AWS. PREPARED, NOT RUN by CI or agents; run by the owner step by step.
# Region us-east-1, profile meds-hub, phase-1 stack meds-hub-catalog (RDS meds-hub-catalog-pg, loader meds-hub-catalog-loader).
set -euo pipefail
export AWS_PROFILE=${AWS_PROFILE:-meds-hub} AWS_REGION=us-east-1 AWS_PAGER=''
cd "$(git rev-parse --show-toplevel)"
REPO=minasami/medicine-support-hub AMPLIFY_APP=d3lqo1ub8r4z29 AMPLIFY_BRANCH=main

# 0) Credentials must work before anything else.
aws sts get-caller-identity

# 1) Build the Lambda zips + seed SQL (local only).
(cd infra/aws-search-aliases && npm ci --no-audit --no-fund && node build.mjs)

# 2) Phase-1 network/DB facts.
res() { aws cloudformation describe-stack-resource --stack-name meds-hub-catalog --logical-resource-id "$1" --query StackResourceDetail.PhysicalResourceId --output text; }
SUBNETS="$(res SubnetA),$(res SubnetB)"; LAMBDA_SG=$(res LambdaSg)
DB_HOST=$(aws cloudformation describe-stacks --stack-name meds-hub-catalog --query "Stacks[0].Outputs[?OutputKey=='DbEndpoint'].OutputValue" --output text)
DB_RID=$(aws rds describe-db-instances --db-instance-identifier meds-hub-catalog-pg --query 'DBInstances[0].DbiResourceId' --output text)

# 3) Migrations 001 + 001b + approved seed, as the master user through the loader ({"admin":true,"sql":...}).
#    The loader reads the master secret, so the temporary Secrets Manager endpoint must be on (and off again after).
#    (deploy keeps every other parameter at its previous value; the template is the deployed one per PROGRESS.md.)
aws cloudformation deploy --stack-name meds-hub-catalog --template-file infra/aws-phase1/phase1.yaml --parameter-overrides EnableSecretsEndpoint=true
run_sql() { node -e 'const fs=require("fs");fs.writeFileSync("/tmp/sql.json",JSON.stringify({admin:true,sql:fs.readFileSync(process.argv[1],"utf8")}))' "$1"
  aws lambda invoke --function-name meds-hub-catalog-loader --cli-binary-format raw-in-base64-out --cli-read-timeout 300 --payload file:///tmp/sql.json /tmp/sql-out.json
  if grep -q errorMessage /tmp/sql-out.json; then cat /tmp/sql-out.json; exit 1; fi; }
run_sql infra/aws-search-aliases/migrations/001-search-aliases.sql
run_sql infra/aws-search-aliases/migrations/001b-search-api-role.sql
run_sql infra/aws-search-aliases/dist/seed-approved.sql
echo "select status, count(*) from search.aliases group by 1" > /tmp/check.sql && run_sql /tmp/check.sql && cat /tmp/sql-out.json   # expect approved = 9
aws cloudformation deploy --stack-name meds-hub-catalog --template-file infra/aws-phase1/phase1.yaml --parameter-overrides EnableSecretsEndpoint=false

# 4) Stack meds-hub-search-aliases with the user's choice: enabled + automatic approval + nightly schedule on.
aws cloudformation deploy --stack-name meds-hub-search-aliases --template-file infra/aws-search-aliases/template.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides SearchAliasesEnabled=true SearchAliasAutoApprove=true NightlyScheduleState=ENABLED \
    VpcSubnetIds="$SUBNETS" LambdaSecurityGroupId="$LAMBDA_SG" DbHost="$DB_HOST" DbResourceId="$DB_RID" \
  --tags project=meds-hub
for fn in api authorizer nightly; do
  name=meds-hub-search-aliases; [ "$fn" = api ] || name="$name-$fn"
  aws lambda update-function-code --function-name "$name" --zip-file "fileb://infra/aws-search-aliases/dist/$fn.zip" --architectures arm64 >/dev/null
  aws lambda wait function-updated --function-name "$name"
done
API_URL=$(aws cloudformation describe-stacks --stack-name meds-hub-search-aliases --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl -fsS "$API_URL/search-aliases/approved" | head -c 300; echo          # expect 9 entries
aws lambda invoke --function-name meds-hub-search-aliases-nightly /tmp/nightly.json && cat /tmp/nightly.json   # dry first run

# 5) Front-end flags. The web build runs in GitHub Actions. PREREQUISITE: apply deploy-amplify.vite-search.patch
#    (git apply infra/aws-search-aliases/deploy-amplify.vite-search.patch) and push it with a workflow-scoped token,
#    otherwise the build never sees these variables.
gh variable set VITE_SEARCH_ALIASES_ENABLED --body true -R "$REPO"
gh variable set VITE_SEARCH_ALIAS_API_URL --body "$API_URL" -R "$REPO"
#    Mirror into the Amplify branch env WITHOUT dropping existing variables (update-branch replaces the whole map).
CUR=$(aws amplify get-branch --app-id "$AMPLIFY_APP" --branch-name "$AMPLIFY_BRANCH" --query 'branch.environmentVariables' --output json)
NEW=$(jq -c --arg url "$API_URL" '(. // {}) + {VITE_SEARCH_ALIASES_ENABLED:"true", VITE_SEARCH_ALIAS_API_URL:$url}' <<<"$CUR")
diff <(jq -S . <<<"$CUR") <(jq -S . <<<"$NEW") || true                   # shows only the two added keys
aws amplify update-branch --app-id "$AMPLIFY_APP" --branch-name "$AMPLIFY_BRANCH" --environment-variables "$NEW" >/dev/null
gh workflow run deploy-amplify.yml -R "$REPO" --ref main               # rebuild with the flags on

# 6) Reviewers: give the pharmacist account the Appwrite Auth label "pharmacist" (or "platform_admin") in the Appwrite console.
#    Then review the queue at https://medicinesupport.app/admin/search-aliases.
# Roll back: SearchAliasesEnabled=false (stack update) + gh variable delete VITE_SEARCH_ALIASES_ENABLED + re-run deploy-amplify.yml.
