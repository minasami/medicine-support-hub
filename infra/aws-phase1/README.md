# AWS Phase 1: public catalog off Appwrite (us-east-1)

Stack `meds-hub-catalog` (`phase1.yaml`): private VPC (no NAT), RDS PostgreSQL 16 `db.t3.micro` single-AZ 20 GB gp3 (encrypted, TLS forced, IAM auth),
Lambda `meds-hub-catalog-api` (Node 22 arm64; Appwrite-compatible read-only GET subset), Lambda `meds-hub-catalog-loader`, HTTP API with CORS restricted to the test origins.
All resources tagged `project=meds-hub`.

- `api/` catalog API. Emulates Appwrite/MariaDB fulltext semantics (OR'ed words, last-word prefix, min token length 3, InnoDB stopwords, Arabic harakat ignored).
- `loader/`, `load.mjs`, `export/` one-off public-catalog export (Appwrite read-only) and load into RDS. `load-result.json` has the counts.
- `parity/parity.mjs <api-url>` compares identical queries against Appwrite (read-only, anonymous) and the AWS API.

Web: `VITE_CATALOG_API_ENDPOINT=https://<api>/v1` points the read-only catalog modules (`apps/web/src/lib/catalog-endpoint.ts`) at AWS.
Unset = unchanged (Appwrite). Auth, Rx, Teams, Storage and all writes still go to Appwrite.

Test build (Amplify app `meds-hub-web`, branch `aws-phase1`, manual deploy):
```
VITE_APPWRITE_ENDPOINT=https://appwrite.medicinesupport.app/v1 VITE_APPWRITE_PROJECT_ID=6a54ac3a00272c02d6e0 \
VITE_APPWRITE_DATABASE_ID=medicine_support_hub VITE_PUBLIC_SITE_URL=https://aws-phase1.d3lqo1ub8r4z29.amplifyapp.com \
VITE_CATALOG_API_ENDPOINT=https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1 VITE_LOCAL_CATALOG_ENABLED=false \
pnpm --filter @workspace/web build
```

## Catalog sync (Appwrite → RDS)
`sync/` = Lambda `meds-hub-catalog-sync` (not in the VPC). It runs every 15 min via EventBridge rule `meds-hub-catalog-sync-15m`.
It reads Appwrite with anonymous GETs (`$updatedAt >= watermark`) and calls the loader (`op: upsert`, idempotent: a row is only replaced when the doc changed and `$updatedAt` is not older).
It does a daily id reconcile for hard deletions; the loader refuses to delete if Appwrite returns <90% of the ids. Each run logs one JSON line (`msg: catalog-sync`) with per-table counts.
Manual run: `aws lambda invoke --function-name meds-hub-catalog-sync --payload '{"since":"2026-10-01T00:00:00Z","reconcile":true}' ...`

## Web deploy
`.github/workflows/deploy-amplify.yml` uses GitHub OIDC → role `meds-hub-gh-amplify-deploy` (stack `meds-hub-gh-deploy`, `gh-deploy.yaml`). It is limited to Amplify deployment actions on app `d3lqo1ub8r4z29`.

## Amplify app settings applied outside git (meds-hub-web)
- customHeaders: `amplify-custom-headers.yml`.
- SPA rewrite rule: `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|xml|webmanifest|html|wasm|br)$)([^.]+$)/>` → `/index.html` (200). `wasm` and `br` are needed for the brotli catalog parts and their decoder.
