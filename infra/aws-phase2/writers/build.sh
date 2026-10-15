#!/usr/bin/env bash
# Builds dist/<fn>.zip for each writer Lambda. No AWS calls.
set -euo pipefail
cd "$(dirname "$0")"; REPO=$(git rev-parse --show-toplevel)
rm -rf dist && mkdir -p dist
build() { # name, original function dir, file to copy as main.js (or counter.js)
  local n=$1 src=$2 file=$3 as=$4 d=dist/$1 extra=""
  mkdir -p "$d/lib"; cp $n/index.mjs "$d/"; cp lib/*.mjs "$d/lib/"
  case $n in
    eda-tariff-sync|drugeye-refresh) DEPS='"@aws-sdk/client-lambda": "^3.600.0"' ;;  # no DB driver: outside the VPC
    record-pair-interest) DEPS='"pg": "^8.12.0", "@aws-sdk/rds-signer": "^3.600.0"' ;;
    *) DEPS='"pg": "^8.12.0", "@aws-sdk/rds-signer": "^3.600.0", "node-appwrite": "file:./lib/node-appwrite"' ;;
  esac
  [ -n "$file" ] && cp "$REPO/functions/$src/src/$file" "$d/$as"
  cat > "$d/package.json" <<JSON
{ "name": "meds-hub-writer-$n", "private": true, "type": "module",
  "dependencies": { $DEPS } }
JSON
  [ -f $n/medicines-attributes.json ] && cp $n/medicines-attributes.json "$d/"
  [[ "$DEPS" == *node-appwrite* ]] && cp -r lib/node-appwrite "$d/lib/" && cp lib/db.mjs "$d/lib/node-appwrite/"
  (cd "$d" && npm install --omit=dev --no-audit --no-fund --silent --install-links && (command -v zip >/dev/null && zip -qr "../$n.zip" . || python3 -m zipfile -c "../$n.zip" .))
  echo "dist/$n.zip $(stat -c %s dist/$n.zip) bytes"
}
build record-pair-interest record-pair-interest counter.js counter.js
build rank-drugs rankDrugs main.js main.js
build detect-catalog-quality detectCatalogQuality main.js main.js
build eda-tariff-sync eda-tariff-sync main.js main.js
build drugeye-refresh drugeye-refresh main.js main.js
build catalog-gateway "" "" ""
