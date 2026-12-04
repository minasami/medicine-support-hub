# Loader v2: Appwrite → S3 → RDS (all collections)

One-off migration copy of **every** Appwrite collection, run **only after 2026-12-27 02:00 Cairo (2026-12-27T00:00Z)**,
when the Education-plan read cap resets. Nothing in this folder is deployed by its PR, and nothing here writes to Appwrite.

```
phase 0  plan     1 limit-1 list per collection  -> plan.json (read estimate vs budget; aborts if over)
phase 1  export   cursor-paged GETs              -> s3://meds-hub-storage-243894880675-us-east-1/appwrite-export/<runId>/<collection>/part-NNNNN.ndjson.gz
                                                    + state.json (resume) + manifest.json + checksums.sha256
phase 2  verify   re-hash every chunk            -> must report ok
phase 3  load     chunks -> appwrite_stage.<c> (UNLOGGED) -> merge -> appwrite_raw.<c> (RDS), counts checked
```

## Safety rails (all enforced in code, all covered by tests)
- **Date guard**: `plan` / `export` / `run` against the real API refuse to start before `2026-12-27T00:00:00Z` unless
  `--override-date-guard` is passed (Lambda: `"overrideDateGuard": true`). Use the override only with Mena's explicit OK.
  `--source fixtures` (offline mock) is always allowed.
- **Read budget**: phase 0 costs at most 1 read per exported collection (Appwrite bills per document returned, minimum 1).
  The estimate is `count (+1 if the last page comes back empty)` per collection. The run aborts if
  `estimate + --reads-already-used > --budget` (default **200,000**, about 11% of the 1.75M monthly cap; max allowed 1.75M).
  The exporter re-checks the remaining budget before every page, shrinks the page to what is left, and stops cleanly
  (state saved, exit 3) when nothing is left, so it can never spend more than the budget. Non-numeric or negative
  values for any of these numbers are rejected before the first Appwrite call.
- **Count floor**: Appwrite stops counting at 5,000 (`APP_LIMIT_COUNT`), so a total of exactly 5,000 means "5,000 or more".
  Such a collection aborts the plan unless you give `--count-hint <collection>=<N>` (or `countHint`/`maxDocs` in the config).
- **medicines rule**: `medicines` can never be exported from Appwrite without both `--allow-medicines-export` and a
  positive `maxDocs` cap. Default mode is `aws` (copy from the phase-1 RDS table).
- **Catalog tables**: the 10 phase-1 sync tables default to mode `aws`: zero Appwrite reads; the load step copies
  `catalog.<t>` → `appwrite_raw.<t>` inside RDS. Set a collection to `skip` to leave it out entirely.
- **429 / 5xx / network errors**: exponential backoff with full jitter (base 1 s, cap 60 s, 8 attempts) and `Retry-After`
  (seconds or HTTP-date, capped at 15 min) is honoured. Other 4xx fail fast.
- **Secrets**: `APPWRITE_API_KEY` comes from the environment (CLI) or an SSM SecureString (Lambda). It is never written to
  any file or log; error bodies are redacted.

## Collection list
`collections.config.json` (the 32 collections from the 2026-10-05 read-only inventory, with mode `export` / `aws` / `skip`).
If `infra/aws-phase2/schema/collections.json` exists (produced by the `aws/schema-extractor` PR), any collection listed
there but missing from the config is added with mode `export`. The file is optional; `--no-schema` ignores it,
`--schema <path>` points elsewhere. **Re-check the list against the Appwrite console after the reset** before the real run.

## Files written per run (`appwrite-export/<runId>/`)
| file | content |
|---|---|
| `plan.json` | per collection: Appwrite total, floor flag, expected, estimated reads; budget verdict and reasons |
| `state.json` | per collection: status, cursor (last `$id` written), next part number, exported, chunk list; reads used |
| `<collection>/part-NNNNN.ndjson.gz` | gzip NDJSON, one Appwrite document per line, `$id` order (default 5,000 docs/chunk) |
| `manifest.json` | per collection: expected vs exported, `match`, `capped`, max `$updatedAt`, chunks (`count`, `bytes`, `sha256`, `ndjsonSha256`) |
| `checksums.sha256` | `sha256sum -c` compatible list of all chunks + `manifest.json` |
| `load-result.json` | written by the load step: staged / merged / deleted / verified per collection |

## Where it runs (no new paid resources)
The box cannot write to S3 in us-east-1, and RDS has no public endpoint (private VPC, no NAT). So:
- **Export**: AWS CloudShell in us-east-1 (no charge), or the optional `lambda-export.mjs` (outside the VPC like
  `meds-hub-catalog-sync`; free tier). The Lambda stops ~60 s before its timeout with state saved and returns
  `{done:false}`; invoke it again with the same `runId` to resume.
- **Load**: `lambda-load.mjs` inside the phase-1 VPC (it reaches S3 through the existing free S3 gateway endpoint and RDS
  with an IAM auth token as role `appwrite_import`; no Secrets Manager endpoint needed after the one-time role setup).

For the Lambda bundle, copy `../schema/collections.json` (if present) to `schema/collections.json` inside the zip.
Neither Lambda exists yet. Creating them is a deploy step for Mena to approve; nothing here creates them.
Permissions they need: export: `s3:GetObject`/`PutObject` on `arn:aws:s3:::meds-hub-storage-243894880675-us-east-1/appwrite-export/*`,
`ssm:GetParameter` on the key parameter (+ `kms:Decrypt` for the AWS-managed key). Load: `s3:GetObject`/`PutObject` on the same
prefix, `rds-db:connect` for `dbuser:<resource-id>/appwrite_import`, VPC access (same subnets/SG as `meds-hub-catalog-loader`).

## Runbook (after 2026-12-27 02:00 Cairo, with Mena's go-ahead)
0. Freeze admin bulk edits for the window. Note the reads already used this cycle from the Appwrite console
   (Usage, Database reads); the phase-1 sync, if re-enabled, also spends reads.
1. Install deps once (CloudShell): `cd infra/aws-phase2/loader-v2 && npm install --omit=dev`.
2. Read-only key: create an Appwrite API key with **only** `databases.read` (short expiry), then
   `read -rs APPWRITE_API_KEY && export APPWRITE_API_KEY` (do not paste it into a command line or a file).
3. Plan (costs ≤ 1 read per exported collection):
   `node cli.mjs plan --run-id 20261227-full --reads-already-used <N> [--budget 200000] [--count-hint search_logs=12345]`
   Read the printed estimate and `plan.json`. Exit code 2 = rejected (reasons printed). Fix and re-plan with a new run id.
4. Export: `node cli.mjs export --run-id 20261227-full --state-mirror ./state-mirror`
   Exit 3 = stopped early (budget or deadline): fix the cause and run the same command again; it resumes from `state.json`.
5. Verify: `node cli.mjs verify --run-id 20261227-full` → must print `"ok": true`. Optional: `aws s3 sync` the prefix
   locally and run `sha256sum -c checksums.sha256`.
6. One-time DB role (admin): run `IMPORT_ROLE_SQL` from `src/db.mjs` through an admin session.
7. Load: invoke the load Lambda with `{"runId":"20261227-full"}` (or `node cli.mjs load --run-id ...` with `DATABASE_URL`
   from a host that can reach RDS). Check `load-result.json`: every collection `verified: true`, `countMatch: true`.
   A collection whose plan count differs from the exported count (documents created or deleted in between) is reported as
   failed; re-export it, or load with `--accept-count-drift` / `{"acceptCountDrift": true}` once you have checked why.
   `{"mirror": true}` additionally deletes rows in `appwrite_raw.<c>` that are no longer in the export (never for capped collections).
8. Revoke the Appwrite key. Keep the S3 prefix until the cutover is signed off.

A run id can be planned once; `plan` refuses a run id that already has `state.json` (resume it with `export`).
Re-running is safe: chunks are deterministic per cursor, the merge keeps the newer `updated_at`, and `_import_runs` records every load.

## Commands
```
node cli.mjs plan    --run-id <id> [--budget N] [--reads-already-used N] [--count-hint c=N ...] [--only a,b] [--page-size 500]
node cli.mjs export  --run-id <id> [--chunk-docs 5000] [--state-mirror <dir>]
node cli.mjs run     (plan + export in one go)
node cli.mjs verify  --run-id <id>
node cli.mjs status  --run-id <id>
node cli.mjs load    --run-id <id> [--only a,b] [--mirror] [--accept-count-drift]   (needs DATABASE_URL or Lambda env)
Common: --store s3|local (default s3) --bucket <b> --local-dir <dir> --config <file> --schema <file> --no-schema
        --source appwrite|fixtures --fixtures <dir> --api documents|tablesdb --override-date-guard --allow-medicines-export
```
Env: `APPWRITE_API_KEY` (required for the real API), `APPWRITE_ENDPOINT` (default `https://fra.cloud.appwrite.io/v1`),
`APPWRITE_PROJECT_ID` (default `6a54ac3a00272c02d6e0`), `APPWRITE_DATABASE_ID` (default `medicine_support_hub`).
Load: `DB_HOST`, `DB_NAME` (default `medshub`), `IMPORT_DB_USER` (default `appwrite_import`), optional `RDS_CA_BUNDLE`
(path to the AWS RDS CA bundle; without it TLS is used without certificate verification, the same as the phase-1 loader).

## Tests
`node --test infra/aws-phase2/loader-v2/test/*.test.mjs` (no install needed; mocked Appwrite client and mocked fetch).
Covers: date guard, 429/5xx backoff + Retry-After, key redaction, plan budget and count floor, medicines rule, resume after
a crash, budget stop/resume, Lambda deadline stop/resume, chunk checksums and tamper detection, CLI end to end with fixtures.
The real-SQL load test (stage → merge → verify, idempotent re-run, mirror delete) runs on PGlite when
`PGLITE_MODULE=/abs/path/node_modules/@electric-sql/pglite/dist/index.js` is set; it is skipped otherwise.

## Landing schema
`appwrite_raw.<collection>(id text PK, seq bigint, created_at, updated_at timestamptz, perms jsonb, doc jsonb, import_run, imported_at)`:
the same row shape as the phase-1 `catalog.<t>` tables. Typed phase-2 tables (aws/phase2-api) are filled from here, so this
loader does not depend on that DDL being final. `appwrite_raw._import_runs` keeps one row per (run, collection).
