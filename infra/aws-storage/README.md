# AWS storage: S3 + presigned URLs instead of Appwrite Storage (us-east-1)

Review-only. Nothing here has been deployed, applied, or run against AWS or Appwrite. The AWS account's bucket `meds-hub-storage-243894880675-us-east-1` is the target.

| Path | What |
|---|---|
| `lambda/index.mjs` | `meds-hub-storage-api` Lambda (HTTP API v2): presigned PUT/GET, delete, public-image redirect. No dependencies, no database, not in the VPC. |
| `lib/registry.mjs` | Appwrite bucket id -> S3 prefix, access class, size/type limits (the single source of truth, also pinned by a web test). |
| `lib/verifiers.mjs` | Pluggable request-identity verifiers: `appwrite` (default), `cognito`. |
| `lib/sigv4.mjs` | SigV4 signer (presign + header auth), verified against AWS documentation vectors and aws-sdk v3. |
| `migrate/migrate-appwrite-files.mjs` | One-off file migration, to run **after 2026-12-27 02:00 Cairo**. |
| `template.yaml` | CloudFormation: Lambda + role + HTTP API (CORS, throttle). No bucket, VPC, NAT, CloudFront or KMS key. |
| `bucket-config/` | Reference settings for the existing bucket (Block Public Access, TLS-only policy, CORS). |
| `tests/` | `npm test` (mocks only). Web adapter test: `apps/web/src/lib/storage-adapter.test.ts`. |

## 1. Appwrite buckets found in the repo (no Appwrite call was made)
Derived from `apps/web/src/**` and `functions/*/src`. The live list is unknown until the console unlocks (only `prescription-images` and `6a6b3968000d4e677161` are known from the 2026-10-11 Phase 2 inventory notes). The migration discovers the real list first.

| Appwrite bucket | S3 prefix | Read | Limits (server-enforced) | Where used | Appwrite function reads it? |
|---|---|---|---|---|---|
| `prescription-images` | `rx/prescription-images/` | owner (+admin) | 10 MB, jpeg/png/webp/gif/heic/heif | PrescriptionUpload, OrderChat, barcode-scan | **yes** (ocr-prescription-parser, rx-order-service, delete-account) |
| `medical_documents` | `docs/medical-documents/` | owner (+admin) | 10 MB, images + pdf | `appwrite-storage.ts` default (psp/ngo directory attachments); callers save the returned URL in records | no, but **held** on Appwrite in the web toggle (see section 4) |
| `company_documents` | `company/documents/` | public redirect | 2 MB, images only | company-profile-update-form (logo URL is stored on the profile) | no |
| `company_product_images` | `company/product-images/` | public redirect | 2 MB, jpeg/png/webp/gif | company-product-listing (`image_url` stored on the product) | no |
| `company_claim_proofs` | `company/claim-proofs/` | owner (+admin) | 10 MB, pdf/png/jpg/docx + extension check | company-claim-proof.ts | **yes** (provision-company-workspace re-stamps file permissions) |
| `pl_licences` | `pharmalink/licences/` | owner (+admin) | upload disabled (no web uploader exists) | pharmalink-service reads it by id | **yes** |
| `6a6b3968000d4e677161` | `legacy/6a6b3968000d4e677161/` | owner (+admin) | upload disabled | none (0 files on 2026-10-11) | no |
| any other bucket found by the migration | `legacy/<bucketId>/` | owner (+admin) | upload disabled | | unknown |

Not Appwrite: `company-verification-documents` and `medicine-data-submissions` are legacy Supabase Storage paths (`/storage/v1/object/...` in admin-industry-contributions / medicine-data-contribution-hub). Out of scope. The `logos` bucket in `public-site.test.ts` is only a test URL string.

S3 key = prefix + file id. Migrated files keep their Appwrite file id, so DB rows that store ids (`prescriptions.image_id`, `order_messages.attachments`, claim `proof_file_id`) keep resolving. New uploads get a random UUID. The original file name is never in the key or the manifest (an Rx file name can contain a patient's real name).

## 2. Bucket settings: private by default
The bucket is **not defined in phase 1**. It exists from `infra/aws-phase2/phase2.yaml` on branch `aws/phase2` (not on main): SSE-KMS with a CMK, versioning, all four Block Public Access settings, ownership enforced, TLS-only and KMS-only-PUT policy. `bucket-config/*.json` restate those settings so they are reviewable on main (a test pins them: BPA all true, policy has only Deny statements, CORS has exact origins). Nothing grants public access, ever: public images (logos, product photos) are served through a Lambda 302 to a 5 minute presigned URL, not through a public bucket or CloudFront.

The only bucket change this feature needs is **CORS** (the browser PUTs/GETs the presigned URL directly). Not applied by this PR; to apply (owner/ops, mutating):
```
aws s3api put-bucket-cors --bucket meds-hub-storage-243894880675-us-east-1 --cors-configuration file://infra/aws-storage/bucket-config/cors.json
```
If phase2.yaml was not what created the bucket, also apply `public-access-block.json` (`put-public-access-block`) and `bucket-policy.json` (`put-bucket-policy`) and confirm with `get-public-access-block`.

## 3. API
Base: stack output `StorageApiEndpoint` (own HTTP API, so it does not depend on the phase 2 API; its four routes can be mounted on that API later by pointing the routes at the same Lambda).

| Route | Auth | Result |
|---|---|---|
| `POST /storage/v1/uploads` `{bucket,size,contentType,extension?}` (only the extension is sent, never the file name; claim proofs require it) | verified session | `{fileId, upload:{method:"PUT", url, headers}, expiresIn:300, maxBytes}`. Size, type and owner are **signed** into the URL: S3 itself rejects another size, type or owner tag. |
| `GET /storage/v1/files/{bucket}/{fileId}` | verified session; owner or admin | `{url, expiresIn:300, size, contentType}` (presigned GET). Missing and not-yours both answer 404. |
| `DELETE /storage/v1/files/{bucket}/{fileId}` | owner or admin | 204 (signed S3 DELETE). |
| `GET /storage/v1/public/{bucket}/{fileId}` | none; **public-class buckets only** | 302 to a 5 minute presigned GET (`cache-control: public, max-age=120`). Private buckets answer 404. |

Ownership lives in S3 object metadata `x-amz-meta-owner` (set from the verified identity, never from the body). No database, so the Lambda stays outside the VPC (it needs internet to validate the session) and no NAT is needed.

### Auth plug-in point
`lib/verifiers.mjs` contract: `async (headers) => {provider, subject, owner} | null` (null = 401, fail closed).
- `AUTH_MODE=appwrite` (default): validates the Appwrite session JWT at `<endpoint>/account`, the same boundary as `infra/aws-core/lambda/auth.mjs`, and additionally refuses anonymous sessions (no email and no phone).
- `AUTH_MODE=cognito`: offline RS256 verification against the user-pool JWKS (issuer, expiry, nbf, client id/audience, `token_use`); forced JWKS refreshes are rate-limited to one per minute. Tested with generated keys.
- `owner` defaults to `subject`. The phase 2 API can swap in its own verifier and set `owner` to the shared user id (`core.resolve_user`) so a later auth change does not orphan files. Migrated files get `owner = the Appwrite user id`.
- Admin reads (claim reviewers, support) use `STORAGE_ADMIN_SUBJECTS="appwrite:<id>,..."` as a stop-gap. Replace with the phase 2 role table.

## 4. Web toggle
```
VITE_STORAGE_BACKEND=appwrite|aws            # default appwrite
VITE_STORAGE_BACKEND_OVERRIDES=bucket=aws,other=appwrite   # optional, wins over the global value
VITE_STORAGE_API_ENDPOINT=https://<api-id>.execute-api.us-east-1.amazonaws.com
```
With `aws`, **held** buckets stay on Appwrite until named in `OVERRIDES`: `prescription-images`, `company_claim_proofs`, `pl_licences` (Appwrite functions still read them by id; e.g. `ocr-prescription-parser` fetches the image from Appwrite, so Rx OCR would break) and `medical_documents` (callers save the returned URL in records and open it as a plain link, which a private bucket cannot serve; its viewers need switching to `getFileView` first). `aws` without an endpoint throws (it never falls back silently). Call sites switched to the adapter: `appwrite-storage.ts`, `company-product-listing`, `company-claim-proof`, `PrescriptionUpload`, `OrderChat`, `barcode-scan`. With the default the SDK calls are identical to before.

## 5. File migration (run after 2026-12-27 02:00 Cairo)
```
node infra/aws-storage/migrate/migrate-appwrite-files.mjs --print-plan                  # offline; always allowed
APPWRITE_API_KEY=... node infra/aws-storage/migrate/migrate-appwrite-files.mjs --max-reads 400            # count only
APPWRITE_API_KEY=... AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... [AWS_SESSION_TOKEN=...] \
  node infra/aws-storage/migrate/migrate-appwrite-files.mjs --max-reads 400 --execute
```
- Discovery: the real bucket list (`GET /storage/buckets`) is authoritative, so registry buckets that do not exist cost no probe reads, buckets not in the registry go to `legacy/<bucketId>/`, and a resume does not read the list again. `--bucket a,b` restricts every step (estimate, listing, copying) to those buckets.
- Guard: refuses to make any Appwrite request before `2026-12-27T00:00:00Z` (= 02:00 Cairo, UTC+2) unless `--override-date-guard`.
- Counted reads first: 1 bucket-list read + 1 `limit(1)` read per bucket gives each bucket's total; estimate = `ceil(files/100)` list pages + 1 download per file. If counting reads + estimate exceed `--max-reads`, it stops **before copying anything**. Every request attempt (retries included) is counted, and the run stops at the budget. `--max-reads` is mandatory.
- 429 / 5xx / dropped connections or bodies: honours `Retry-After` (seconds or HTTP-date, cap 120 s), else exponential backoff with jitter; after `--max-retries` (6) it stops with exit 3 instead of hammering. A 4xx on one download (e.g. deleted after listing) is recorded for that file and the run continues. S3 PUTs retry transient 5xx/network errors (not an Appwrite read). Requests have timeouts. State is checkpointed after every file (every 20 above 500 files); re-run with the same `--state-dir` to resume (done files are not read again, listing is not repeated).
- Only GET calls to Appwrite (key needs `buckets.read` + `files.read`). The key is read from the environment and never written to state, manifest or logs.
- Each file: download, check size against `sizeOriginal`, sha256, `PUT` to S3 (SigV4 payload hash, so S3 verifies the bytes) with `x-amz-meta-owner` derived from the Appwrite permissions (the single user holding `delete("user:X")`/`write`, else `_unowned` = admin-only; a user who only had read access must not become an owner, because owners can delete), `x-amz-meta-sha256`.
- Output: `storage-manifest.json` (per-bucket totals/migrated/failed/bytes; per-file key, size, sha256, owner, content type, original permissions, no file names) and `storage-manifest.json.sha256`.
- Exit codes: 0 ok, 1 some file failed, 2 usage/guard, 3 rate-limited, 4 budget.
- Run it from a machine that can reach S3 us-east-1 (a GitHub runner or a desktop). The agent box cannot PUT to S3.
- After it finishes: compare `appwriteTotal` with `migrated` per bucket, spot-check a few sha256 values, then (separately, with approval) enable the web toggle per bucket.

## 6. Deploy outline (not executed; needs the owner's go-ahead)
1. `cd infra/aws-storage && zip -r /tmp/storage-api.zip lambda lib`
2. `aws cloudformation deploy --template-file template.yaml --stack-name meds-hub-storage --capabilities CAPABILITY_IAM --parameter-overrides StorageKeyArn=<phase2 StorageKey ARN> AdminSubjects=appwrite:<id>`
3. `aws lambda update-function-code --function-name meds-hub-storage-api --zip-file fileb:///tmp/storage-api.zip`
4. Apply the bucket CORS (section 2). Smoke test with a real file: request an upload URL, PUT it with `curl`, GET it back, and confirm a different user gets 404.
5. Set `VITE_STORAGE_*` in the Amplify build env (off until step 4 passes).

## 7. Rollback
Per bucket: remove it from `VITE_STORAGE_BACKEND_OVERRIDES`/set `VITE_STORAGE_BACKEND=appwrite` and rebuild. New files uploaded to S3 while on `aws` stay in S3 (Appwrite does not know them), so roll back before users upload, or re-copy S3->Appwrite for that window. The migration never writes to or deletes from Appwrite, so Appwrite remains the source until it is shut down.

## 8. Cost design
Lambda (128 MB arm64) and HTTP API within free tiers at this volume; S3 storage is a few MB; presigning is local (no AWS call), only owner checks make one S3 HEAD. No NAT, VPC, CloudFront, extra KMS key or provisioned capacity. HTTP API is throttled at 10 req/s (burst 20) as an abuse brake. KMS request charges (CMK from phase 2) are cents at this volume.

## 9. Known gaps
- Not run against real S3 or Appwrite. Checked offline only: signatures match the AWS documentation vectors and aws-sdk v3 byte for byte, including a signed `content-length` PUT, but S3 acceptance of the signed `content-length`/`x-amz-meta-owner` headers is **unverified** until the smoke test in section 6.
- Team-based access is not modelled: pharmacy teams reading Rx images and claim reviewers rely on `STORAGE_ADMIN_SUBJECTS` or on the phase 2 API. The migration manifest keeps each file's original Appwrite permissions so those ACLs can be rebuilt.
- Rx files: the Appwrite functions (ocr-prescription-parser, rx-order-service, delete-account, submit-annotation, pharmalink-service, provision-company-workspace) still use Appwrite Storage and are untouched here. Until they are ported, the Rx, claim-proof and licence buckets must stay on Appwrite in the web toggle. A separate Rx bucket with its own CMK (PHASE2.md) is not implemented; the registry uses prefixes in the one bucket as requested.
- Account deletion: the DELETE route removes the current version only. With bucket versioning on, old versions persist 90 days (phase2 lifecycle); a purge of versions for deletion requests needs `s3:DeleteObjectVersion` and is not implemented.
- No malware scanning, no content sniffing beyond the declared type allow-list (no SVG/HTML allowed), no per-user upload quota (only API throttling: 10 req/s default, 25 req/s for the public image route), no cleanup of orphaned uploads. Any signed-in (non-anonymous) user can upload to the two public image buckets (2 MB images), as with Appwrite's `read(any)` product images today; role gating needs the phase 2 role table.
- Migrated files whose Appwrite permissions name no single deleting user (read-only grants, team grants) become `_unowned` = admin-only until the manifest's `permissions` are used to rebuild ACLs.
- The Appwrite read cap's unit for Storage requests is unknown; the budget counts every HTTP request to Appwrite (conservative).
- `company_documents` is treated as public logos (its URL is stored on profiles); if the live bucket held private PDFs, they need a different class. `medical_documents` URLs saved in directory requests were Appwrite view links; with `aws` they become API references that need a signed-in viewer.
- `infra/aws-storage` tests are not wired into `.github/workflows/aws-modules.yml` (it loops over a fixed directory list; cfn-lint already picks up `template.yaml`). Adding `infra/aws-storage` to that loop and `pnpm test:aws-storage` to ci.yml is a one-line follow-up each, left out on purpose (no workflow edits).
- `HeadObject` answers 403 for a missing key (the role has no `s3:ListBucket`), so a KMS/IAM misconfiguration also looks like a 404 to the client; the Lambda logs a `storage-api s3 head 403` warning to make that visible.
