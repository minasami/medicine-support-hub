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
