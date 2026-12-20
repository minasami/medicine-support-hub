#!/usr/bin/env bash
# Verifies the clinical classification backfill against the live database.
#
# Reads the counts through the catalogue loader's read-only sql entry (it runs in the VPC and
# signs its own IAM token) and fails if they are not exactly the expected values. Every count is
# printed whether the check passes or fails, so the workflow run log is the record.
#
# Used as the optional "generate" command of .github/workflows/migrate-db.yml, which requires the
# command to leave SQL at /tmp/generated.sql. This script writes a no-op file there: the point of
# the run is the read-back, and the dispatch is a dry run, so nothing is ever applied.
set -euo pipefail

FN=meds-hub-catalog-loader

invoke() {  # $1 = sql, $2 = output file
  python3 - "$1" <<'PY' > /tmp/payload.json
import json, sys
print(json.dumps({"sql": sys.argv[1]}))
PY
  aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out \
    --payload file:///tmp/payload.json "$2" > /dev/null
}

invoke "select clinical_class, clinical_eligible, count(*) as n from catalog.medicines group by 1,2" /tmp/classes.json
invoke "select backlog_reason, count(*) as n from catalog.clinical_backlog group by 1" /tmp/backlog.json

echo "class counts:"
jq -c 'sort_by(.clinical_class, .clinical_eligible)[]' /tmp/classes.json || true
echo "backlog counts:"
jq -c 'sort_by(.backlog_reason)[]' /tmp/backlog.json || true

EXPECTED_CLASSES='[{"clinical_class":"medicine","clinical_eligible":false,"n":4414},{"clinical_class":"medicine","clinical_eligible":true,"n":19194},{"clinical_class":"not_medicine","clinical_eligible":false,"n":34603},{"clinical_class":"unclassified","clinical_eligible":false,"n":27709}]'
EXPECTED_BACKLOG='[{"backlog_reason":"medicine_needs_ingredient","n":4414},{"backlog_reason":"never_classified","n":27709}]'

if ! jq -e --argjson want "$EXPECTED_CLASSES" 'sort_by(.clinical_class, .clinical_eligible) | map(.n |= tonumber) == $want' /tmp/classes.json > /dev/null; then
  echo "MISMATCH: class counts differ from the expected values above"
  exit 1
fi
if ! jq -e --argjson want "$EXPECTED_BACKLOG" 'sort_by(.backlog_reason) | map(.n |= tonumber) == $want' /tmp/backlog.json > /dev/null; then
  echo "MISMATCH: backlog counts differ from the expected values above"
  exit 1
fi

echo "clinical backfill verified: 85,920 rows classified, 19,194 eligible, 4,414 in the queue"
echo "-- read-back only, nothing to apply" > /tmp/generated.sql
