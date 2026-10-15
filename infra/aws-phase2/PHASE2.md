# Phase 2 — functions, Rx, storage (MedS Hub, Appwrite → AWS us-east-1)
Started 2026-10-11 00:02 Cairo time. Branch `aws/phase2` (from `aws/phase1`, PR #274).

## Status at a glance
| Step | Status |
|---|---|
| 1 Inventory (Appwrite, read-only) | DONE |
| 2 Private encrypted versioned S3 bucket + copy non-Rx files | **Deployed 10-11** (`meds-hub-storage-243894880675-us-east-1`); SSE-KMS, versioning, BPA ×4 and tags verified via Cloud Control. Copy: 0 non-Rx files in Appwrite, so nothing copied. Object listing is blocked from the box (VPC endpoint policy) |
| 3 Port simple stateless functions to Lambda | edge-api **deployed 10-11** at `/edge/*` (`meds-hub-edge-api`); deployed output matches the original handler on 17/17 samples; /catalog/ping against RDS OK |
| 4 Rx schema + migration (no real data) | Drafted; RLS tested on a local Postgres 17 with synthetic rows, 18/18 pass (pharmacies/user_trust added 10-11). Copy plan below needs approval |
| 5 Branch + draft PR | Done |

## (Resolved 2026-10-11 23:33) former blocker
`aws sts get-caller-identity --profile meds-hub` → "Your session has expired. Please reauthenticate using 'aws login'" (2026-10-11 ~00:05 Cairo). This was already noted on 2026-10-07. Nothing was created in AWS during this pass. The user needs to run `aws login --profile meds-hub` on a desktop. After that, deploy with the commands in "Deploy (after re-login)".

## 1. Inventory (Appwrite project 6a54ac3a00272c02d6e0, fra; read 2026-10-11 ~00:10 Cairo, Appwrite MCP, read-only)
### Storage
| Bucket | Files | Class | Settings | Maps to |
|---|---|---|---|---|
| `6a6b3968000d4e677161` "medicine-support-hub" | **0** | non-Rx | encryption on, fileSecurity off, no bucket permissions | `meds-hub-storage-<acct>-us-east-1` (phase2.yaml): SSE-KMS (CMK, rotation on), versioning, all Block Public Access settings on, TLS-only, BucketOwnerEnforced |
| `prescription-images` | **2** (both 2026-09-13; one ~2.0 MB jpeg) | **Rx** | encryption on, fileSecurity on, bucket `create("users")`, per-file owner read/update/delete | Separate Rx bucket + separate CMK, presigned URLs after an ownership check. **NOT created, NOT copied** (needs approval) |
Note: the bucket id is `6a6b…`, not `medicine-support-hub` (inventory.md used the name). An Rx object **file name contains a patient's real name** (WhatsApp image name). The Rx plan uses opaque S3 keys and does not carry the original file name over.

### Functions (17, all enabled; same list as inventory.md)
| function | stateless? | Phase 2 target |
|---|---|---|
| edge-api | **yes** (health/version/expand; ping is a read-only count) | **Ported**: Lambda `EdgeFn` at `ANY /edge/{proxy+}` on the phase 1 API |
| record-pair-interest | no (increments pair_interest) | **Ported 10-15 (code only, flag off)**: `writers/record-pair-interest`, atomic `jsonb_set(+1)` / `INSERT … ON CONFLICT` |
| adaptive-signal-aggregator | no (3 collections that don't exist in the dump) | **Unused - not ported (10-15).** Deployed on Appwrite but 0 executions ever; no schedule, no events; `VITE_ADAPTIVE_FUNCTION_URL` unset (client beacon is a no-op); its 3 collections (`adaptive_signal_daily`, `adaptive_alias_candidates`, `adaptive_alias_decisions`) don't exist; no API key. Code kept in `functions/adaptive-signal-aggregator`; revisit at a few thousand active users |
| rankDrugs, detectCatalogQuality | no (catalog writes, crons) | **Ported 10-15 (code only, flag off)**: unmodified handler + Postgres-backed node-appwrite shim; Scheduler created DISABLED |
| eda-tariff-sync, drugeye-refresh | no (catalog writes via raw Appwrite REST, external fetch) | **Ported 10-15 (code only, flag off)**: non-VPC Lambdas + REST adapter → in-VPC catalog gateway (user decision: no NAT) |
| firecrawl-image-enricher | **yes** (returns image URLs, no DB write) | not a writer; port with the stateless set |
| processContribution, sendPush, order-status-webhook | no (event/Messaging) | Phase 2b / Phase 4 (push) |
| ocr-prescription-parser, submit-annotation, pharmacy-update-quote, rx-order-service, delete-account | no, **Rx** | after the Rx schema is approved; they need verified-JWT auth (D3) |
| retrainModel | stub | drop |
Only one function is truly stateless. The task asked for 2–3, but porting a writer (e.g. record-pair-interest) means writing to the AWS catalog DB, which forks pair_interest from Appwrite while the app still writes there. That was not done without a decision (D-P2-3).

### Rx collections (counts from the 2026-10-05 dry-run; not re-read row by row in this pass)
prescriptions 8, prescription_items 9, annotations 8, orders 1, order_quotes 2, order_messages 3, user_profiles 0. rowSecurity is on, with owner-only ACLs; pharmacies get access through team ACLs. 5 orphan rows each in prescriptions, prescription_items and annotations.

## Privacy requirements (Egypt PDPL, Law 151/2020: health data is "sensitive personal data")
- Encryption at rest: RDS storage encryption (KMS) on the instance; Rx S3 bucket SSE-KMS with its **own** CMK (key policy limited to the Rx Lambda role + root); key rotation on.
- Encryption in transit: TLS-only bucket policies; Postgres `rds.force_ssl=1`.
- Private access: no public buckets (all BPA settings on), no direct client DB access, files served only by short-lived (≤5 min) presigned GETs after an ownership check; the DB stays in private subnets.
- Least privilege: a separate `rx_app` DB role (SELECT/INSERT/UPDATE only, no DELETE/TRUNCATE), RLS FORCEd on every Rx table, and a separate Lambda role for Rx functions (not the catalog ApiRole). Deletion goes through the delete-account flow only.
- Data minimisation: opaque object keys (no patient names), drop `image_url`, don't migrate test/orphan rows unless needed.
- Auditability: CloudTrail data events on the Rx bucket; 30-day log retention, with no Rx payloads in logs.
- Processors: Gemini (OCR) stays an external processor; disclose it in the privacy policy. Cross-border transfer (Egypt → US region) needs a legal basis/consent under PDPL; confirm with the user (D-P2-5).

## 2. Storage bucket
- `phase2.yaml` resources: `StorageKey` (KMS CMK, rotation), `StorageBucket` (versioned, SSE-KMS + bucket key, BPA ×4, ownership enforced, 90-day noncurrent expiry, tags project=meds-hub, data-class=non-rx, Retain), `StorageBucketPolicy` (deny non-TLS, deny non-KMS puts). cfn-lint passes.
- Copy: Appwrite reports `total: 0` files in the only non-Rx bucket, so the expected S3 object count is 0 and there are no checksums to compare. After deploy, verify with `aws s3api list-object-versions` (expect empty) and `get-bucket-encryption/-versioning/-public-access-block`.

## 3. edge-api → Lambda
- `edge/index.mjs` copies the routing and bodies from `functions/edge-api/src/main.js`. Differences: `/version` reports us-east-1/Lambda instead of fra/node-18; `/catalog/ping` counts the phase 1 RDS `catalog.medicines` (capped at 5000, like Appwrite's total); a 500 response no longer echoes the exception text.
- `parity/edge-parity.mjs` runs the **unmodified original handler** (node-appwrite stubbed, so Appwrite isn't called) and the port on 17 sample requests: **17/17 match** (ts dropped; /version compares keys only).
- Not verified: the live Appwrite deployment (invoking it creates an execution record in Appwrite; skipped under the no-writes rule), `/catalog/ping` against RDS, and the deployed Lambda.

## 4. Rx schema (draft) — `migrations/010-rx-schema.sql`, tests `migrations/010-rx-policy-tests.sql`
- Fixes to `out-dump/schema.sql`: it **does not parse**, because `-- comment,` swallows the column commas; annotations has a duplicate `created_at` column; orders, quotes and messages only had owner policies, so pharmacies were locked out.
- Model: `owner_id NOT NULL` + FKs; `teams`, `team_members` and `pharmacy_teams` replace Appwrite Teams; `SET LOCAL app.user_id` per transaction, taken from the verified JWT; team membership is looked up in the DB.
- 2026-10-11: added `rx.pharmacies` and `rx.user_trust` as server-managed tables (rx_app SELECT only), mirroring Appwrite's 2026-10-05 tightening to read(any) (PR #272), so clients can't hijack pharmacy owner/notify ids or self-flag is_pharmacist.
- Tested on a local throwaway Postgres 17 with synthetic users only: **18/18** (was 15/15). Covered: owner isolation, cross-patient denial, assigned-pharmacy read/quote/message, other-pharmacy denial, forged owner insert denied, no context → no rows, app role can't DELETE.
- Known follow-ups: column-level UPDATE grants so a pharmacy can't change orders.owner_id/prescription_id; a separate delete role for delete-account; Cognito id mapping (Phase 3).

### Rx copy plan (PROPOSED — needs approval; nothing copied)
1. Pre-reqs: AWS re-login; approve D-P2-1..5; deploy `010-rx-schema.sql` on the phase 1 RDS (check that encryption at rest is on; if it isn't, it needs a snapshot→encrypted restore first); create the Rx bucket + CMK (separate stack).
2. Freeze Rx writes in the app (maintenance banner on Rx screens, ~30 min, evening Cairo time).
3. Export with a 1-hour read-only Appwrite key scoped to the Rx tables + `files.read`; stream directly into RDS/S3 from a Lambda inside the VPC (no Rx data on laptops or the box disk); map `owner_id` from row ACLs; skip or assign the 5×3 orphans per D-P2-2; rename files to `rx/<owner_id>/<uuid>.<ext>` and set `image_key`.
4. Verify: row counts per table, per-row SHA-256 of the canonical JSON, file MD5 vs Appwrite `signature`, and the RLS test suite on real ids (counts only, no content printed).
5. Keep Appwrite read-only as rollback for 2 weeks; then delete the Appwrite Rx data (separate approval).
Estimated effort: 0.5 day + 30 min freeze.

## Decisions needed
- D-P2-0: run `aws login --profile meds-hub` (blocks all deploys).
- D-P2-1: approve the Rx copy plan above (and the window).
- D-P2-2: orphan Rx rows (5×3): delete (recommended) or migrate unassigned.
- D-P2-3: port writer functions now (record-pair-interest etc. writing to the AWS DB, dual-write/fork risk) or wait for the catalog-write freeze.
- D-P2-4: is the existing `msh-prescriptions-243894880675` bucket / `msh_prescriptions` table holding anything? (Couldn't check: session expired.) Recommend not reusing them (no versioning; unknown contents); use a new Rx bucket.
- D-P2-5: PDPL cross-border transfer basis for hosting Rx data in us-east-1 (consent text / privacy policy update).

## Cost delta (monthly, us-east-1)
- Built today: **$0** (nothing deployed).
- When phase2.yaml is deployed: KMS CMK $1.00 + S3 (empty) ~$0 + edge Lambda/API requests ~$0 (free tier) + logs ~$0 → **≈ +$1/mo**.
- Rx later: second CMK +$1, Rx tables on the existing RDS +$0, CloudTrail S3 data events ~$0 at this volume → **≈ +$2/mo total**, within FAST-TRACK's +$2–5 estimate.

## Deploy (after re-login)
```
cd infra/aws-phase2/edge && npm ci --omit=dev && zip -qr ../edge.zip . && \
aws s3 cp ../edge.zip s3://meds-hub-artifacts-artifacts-81rsgtkofblu/phase2/edge.zip --profile meds-hub
aws cloudformation deploy --profile meds-hub --region us-east-1 --stack-name meds-hub-phase2 \
  --template-file infra/aws-phase2/phase2.yaml --tags project=meds-hub \
  --parameter-overrides ApiRoleArn=… LambdaSgId=… SubnetIds=… DbHost=… DbUser=…
curl -s $API/edge/health; curl -s "$API/edge/search/expand?q=Panadol"; curl -s $API/edge/catalog/ping
```

## Deployment 2026-10-11 23:33–23:40 Cairo
- Stack `meds-hub-phase2` CREATE_COMPLETE: StorageKey, StorageBucket, StorageBucketPolicy, EdgeFn, EdgeLogs, EdgeIntegration, EdgeRoute(+Root), EdgePerm. The template now creates the Lambda with a placeholder and pushes the code with update-function-code (the box can't write to S3).
- Bucket (read back via `aws cloudcontrol get-resource`):
  - SSE-KMS with CMK daf659a9… (customer-managed, rotation on), bucket key on, SSE-C blocked.
  - Versioning Enabled; all four Block Public Access settings true; BucketOwnerEnforced; 90-day noncurrent expiry.
  - Tags project=meds-hub, data-class=non-rx; TLS-only and KMS-only bucket policy present.
- **Bucket empty: not verified by listing.** `s3api list-object-versions` from the box is denied by the network's VPC endpoint policy. The bucket is new, nothing was uploaded, and the Appwrite source has 0 files. Run `aws s3api list-object-versions --bucket meds-hub-storage-243894880675-us-east-1` from a desktop to confirm.
- edge-api: `node parity/edge-parity.mjs https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/edge` → **17/17**. /health 200 (~70 ms); /version reports us-east-1 / AWS_Lambda_nodejs22.x. /catalog/ping → `{"ok":true,"catalog":"up","sampleTotal":5000}` (cold 5.3 s with IAM token + TLS, warm 0.10–0.21 s). OPTIONS 204 is answered by the API's CORS config.
- Phase 1 re-checked after the deploy: parity 47/48 + 1 EXT, smoke test passes.
- Actual cost delta: KMS CMK $1.00/mo (prorated from 10-11). S3 $0 (empty). Lambda, API requests and logs are within free tier/cents. **≈ +$1/mo.** No billing or plan changes.

## Platform changes since the AWS work began (checked 2026-10-11 ~13:55 Cairo)
- main: only 4 bot price-snapshot commits (mcp-server data). Merged main→aws/phase1→aws/phase2 with merge commits.
- Appwrite: no column/index/table/function/bucket changes since the 10-05 export; table permissions tightened on 10-05 (see infra/aws-phase1/PROGRESS.md). Rx draft extended for pharmacies/user_trust; phase 1 needs no change.
- Local checks on aws/phase2: typecheck, CI tests (7, 2, 13+33, 1, 2), i18n, function syntax, build all pass; edge parity 17/17; Rx RLS 18/18.
- AWS session still expired at ~13:58 Cairo, so nothing deployed.

## Progress log
- 00:02 started; read FAST-TRACK.md, phase 1 infra, inventory.md.
- 00:05 AWS session expired → AWS steps blocked; continuing with reversible work.
- 00:10 Appwrite read: 2 buckets (non-Rx 0 files, Rx 2 files), 17 functions.
- 00:25 Rx schema + RLS tests 15/15 on local PG17 (synthetic).
- 00:35 edge-api Lambda port, parity 17/17 local; phase2.yaml linted.
- 10-11 13:50 merged main; Appwrite drift check (permissions only); Rx draft +pharmacies/user_trust, RLS 18/18; local CI green; AWS still expired.
- 10-11 23:40 deployed meds-hub-phase2 + edge Lambda; redeployed phase 1 API code; parity 47/48+1 EXT, edge 17/17 deployed.

## 2026-10-15 07:35–08:10 Cairo: writer functions ported (code + IaC + tests; NOT deployed)
Branch `aws/phase2-writers` (stacked on `aws/phase2`). D-P2-3 is resolved as "port now, keep dark": every writer is behind
`WRITES_ENABLED` (default `false`; anything other than the exact string `true` returns 503 before any DB access), so
**Appwrite stays the sole writer**. Nothing was deployed, applied to RDS, or written to Appwrite.
- `writers/record-pair-interest`: same request contract (imports the original `validateEvent`), same deterministic doc id;
  the increment is one atomic statement on `catalog.pair_interest` (matches pair_key first so Appwrite-id legacy rows are kept).
- `writers/rank-drugs`, `writers/detect-catalog-quality`: the unmodified Appwrite handlers, with `node-appwrite` resolved to
  `writers/lib/node-appwrite` (list/get/create/update over the phase 1 `catalog."<col>"` jsonb layout; equal, ≥, order,
  limit, cursorAfter keyset). It refuses Rx collections (403) and anything outside `WRITER_COLLECTIONS` (404).
- `writers/migrations/011-catalog-writer.sql` (NOT applied): `catalog_writer` role (IAM), SELECT/INSERT/UPDATE on
  medicines, catalog_quality_flags, pair_interest, search_logs only; no DELETE, no Rx; `catalog.writer_seq` starting at 1e12.
- `writers/writers.yaml` (cfn-lint clean, NOT deployed): WriterRole (rds-db:connect as catalog_writer only), 3 Lambdas in
  the phase 1 VPC, 30-day logs, Scheduler at Appwrite's crons (03:00 / 04:30 UTC) with State DISABLED unless
  WritesEnabled=true. **No API route** (adding `POST /writers/record-pair-interest` is a cut-over step).
- Tests (`writers/test`, local throwaway Postgres 17, runs as `catalog_writer`; 300 public catalog rows from the dump + synthetic pair keys; no Rx data):
  **6/6 pass**: flag off → 503 and zero writes for all 3 functions (4 flag values each); writer role denied on an Rx table and on DELETE;
  shim refuses Rx/unlisted collections; pair-interest validation + 30 concurrent increments (new and legacy rows) all kept;
  rankDrugs and detectCatalogQuality: response and written rows identical to the original handler run against an in-memory
  Appwrite stand-in (timestamps masked, floats to 6 dp; 300 medicines updated / 48 flags created on both sides).
  Also: original `counter.test.js` 3/3; original `detect.test.js` 1/1 run against the built Lambda package.
- **Not verified:** against live Appwrite (would need executions = writes), on AWS (not deployed), the in-memory stand-in is a
  reference implementation of Appwrite query semantics, not Appwrite itself.
- **Before enabling (cut-over):** the 15-min Appwrite→RDS sync upserts any row whose Appwrite `$updatedAt` is newer, so
  AWS writes would be overwritten (and Appwrite would never see them) while both run. Enable only together with turning the
  sync off for medicines/catalog_quality_flags/pair_interest and pointing the app at the new route. `search_logs` is not synced
  (rankDrugs popularity = 0 on AWS until search logging moves).
- adaptive-signal-aggregator: **unused - not ported** (0 executions ever, no schedule/events, `VITE_ADAPTIVE_FUNCTION_URL`
  unset, its 3 collections absent, no API key). Code kept; revisit at a few thousand active users.
- Left: processContribution (touches Rx `annotations` + Users API → after Rx approval/Cognito), sendPush,
  order-status-webhook (Phase 2b/4), Rx functions (legal/PDPL).

## 2026-10-15 ~08:20–08:45 Cairo: eda-tariff-sync + drugeye-refresh outside the VPC (code + IaC + tests; NOT deployed)
User decision: run them as non-VPC Lambdas (internet egress, no NAT gateway).
**DB write path chosen: synchronous lambda:Invoke of an in-VPC "catalog gateway" Lambda.** Options considered:
- RDS Data API: **not available**. It supports Aurora only, and `meds-hub-catalog-pg` is a plain RDS for PostgreSQL 16.9 db.t3.micro
  instance (phase1.yaml). Moving to Aurora is a billing/plan change, so it was not considered further.
- Making RDS public, or an RDS Proxy with a public endpoint: rejected. RDS stays private.
- In-VPC gateway (chosen): the scrapers' IAM role (`ScraperRole`) can **only** `lambda:InvokeFunction` on the gateway ARN, with no
  rds-db:connect, no VPC and no secrets. The gateway has no route and no function URL, and connects as `catalog_writer`. It allows
  list/get/update on `medicines` only (no create or delete; other collections 404, Rx 404), caps list limit at 200, and returns 400
  for unknown attributes, using the Appwrite medicines attribute list from the dump. That 400 is needed for parity: both functions retry
  without optional fields when Appwrite returns 400 (drugeye sends `price_updated_at`, which is not a medicines column). Gated by
  WRITES_ENABLED.
- Appwrite REST adapter (`writers/lib/appwrite-rest-adapter.mjs`): the unmodified handlers get `APPWRITE_ENDPOINT` set to a
  sentinel URL. Their fetches to it become `{op, collection, id, queries, data}` gateway calls, and every other fetch (DrugEye, tariff
  JSON) goes to the network. No Appwrite key exists in the AWS functions.
- IaC (`writers.yaml`, cfn-lint clean, not deployed): GatewayFn (VPC, WriterRole), ScraperRole, EdaTariffFn and DrugEyeFn (no VpcConfig),
  30-day logs. eda-tariff-sync schedule cron(0 2 * * ? *) UTC (same as Appwrite), created **DISABLED**. drugeye-refresh has no
  schedule (it has none on Appwrite). `TARIFF_JSON_URL` is unset, so the eda cron answers "idle", as it does on Appwrite when unset.
- Tests (`writers/test/scrapers.test.mjs`): **6/6**. Combined suite (`npm test`): **12/12**. Local throwaway Postgres 17; fixture
  DrugEye form and result HTML plus fixture tariff JSON served from 127.0.0.1; lambda:Invoke replaced by an in-process call to the built
  gateway, with JSON serialisation as over the wire. The reference side is the unmodified Appwrite handler against a fake Appwrite REST
  server that rejects unknown attributes with 400, like Appwrite.
  - Flag off: the scrapers and the gateway return 503, with zero outbound fetches and zero row changes.
  - Gateway narrowness checks as listed above.
  - Parity, same response and same medicines rows: eda cron (2 rows patched), eda single document (1 row), drugeye cron (2 rows,
    including the 400 retry path), drugeye single + force_price (1 row).
- Read-only smoke fetch of the DrugEye form page from the box: **timed out after 20 s** (no response). Live reachability and the
  current page layout are **not verified**. The fixtures follow the parser's expected layout and are synthetic.
- Not verified: anything on AWS (not deployed), live DrugEye/EDA sources, live Appwrite.
- Cost when deployed: non-VPC Lambdas need no NAT (saves ~$33/mo vs the NAT option). Gateway and scraper invocations at a cron
  or daily scale fall within the Lambda free tier, and logs cost cents. **≈ +$0/mo.** Nothing deployed today: **$0**.
