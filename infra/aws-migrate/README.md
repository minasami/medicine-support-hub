# aws-migrate - the repeatable migration runner

Applies named, reviewed migration files to RDS through one dedicated Lambda, and reports on the objects
those files actually name.

## Why this exists

Migrations 001-050 reached the database by hand. Before 5 Dec 2026 they went through the catalog loader's
`{"admin":true,"sql":...}` door, which the master user's move to IAM-only authentication closed. After that,
someone created a throwaway Lambda per batch (a temporary role with one `rds-db:connect` grant, a function
built from `dist/migrate.zip`, invoked once, then deleted with its role and log group). Twice the repo was
written *afterwards* to match what was already in production - migrations 041 and 042 exist only to capture
objects that "only existed in production".

Nothing recorded which files had run. That is the gap this closes: one function that stays, one workflow that
says exactly what was applied and what it touched.

## What is here

| File | What it does |
|---|---|
| `template.yaml` | The stack: `meds-hub-migrate`, its role with a single `rds-db:connect` grant for the IAM master user, and a log group. Code comes from S3, never from an inline stub. |
| `build.mjs` | Bundles `lambda/migrate.mjs` with the named migration files embedded, plus the RDS CA bundle, into `dist/migrate.zip`. Refuses a CA file that is not a PEM. |
| `lambda/migrate.mjs` | Signs an IAM token, connects, applies each embedded file in order, then reads back the objects those files name. Accepts no SQL at invoke time. |
| `lib/readback.mjs` | Parses the objects out of the SQL (tables, functions, views, indexes, policies) and checks each one in the database afterwards. |
| `test/local-run.mjs` | The non-production proof: the same files, the same readback, against embedded PostgreSQL (PGlite). No AWS, no credentials. |
| `.github/workflows/migrate-db.yml` | Manual workflow: assumes an OIDC role, builds the zip, updates the function, invokes it, fails on any FAILED step or missing object. |

## A separate stack, on purpose

The function is not added to `meds-hub-phase2-api`. That template inlines placeholder code for all five of its
functions, so a stack update there replaces working code with the placeholders - and because the authorizer is
one of the five, every signed-in call would 403 until it was pushed back. A new stack touches nothing that
already runs.

## The readback, and why it was rewritten

The old runner ended with a fixed query about `app.company_claims` no matter which files it had been given. It
would report on tables it never touched and say nothing about the ones it did. A runner that lies is worse than
no runner.

`lib/readback.mjs` reads the objects out of the SQL about to run and checks those, and only those, afterwards:
each table with its RLS and forced-RLS flags, each function, view, index and policy. Anything it expected and
did not find lands in `missing`, and the workflow fails on a non-empty `missing`.

It found a real gap on its first run: an unqualified index name takes the schema of the table it is on, not
`public`, so `create index ... on pharmalink.supplier_price_rows` was being looked for in `public` and reported
missing. Fixed, and `048-supplier-price-lists.sql` now reads back green.

## Proving it without touching production

```bash
cd infra/aws-migrate
npm ci
node test/local-run.mjs \
  infra/aws-pharmalink/migrations/051-public-price-comparison.sql \
  infra/aws-pharmalink/migrations/052-reference-price-seed.sql
```

Run on 17 Dec 2026 against PGlite, both files applied and read back clean:

- `051-public-price-comparison.sql`: `pharmalink.public_price_comparison` exists, nothing missing.
- `052-reference-price-seed.sql`: applies clean; it inserts rows, so it names no object and the readback is
  correctly empty.
- `048-supplier-price-lists.sql` as a control: two tables with RLS and forced RLS, two functions, two indexes,
  two `owner_read` policies, nothing missing.

## Building the zip

```bash
RDS_CA_FILE=/path/to/global-bundle.pem node build.mjs \
  infra/aws-pharmalink/migrations/051-public-price-comparison.sql
```

`global-bundle.pem` comes from https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem. The workflow
downloads it; the build refuses anything that is not a PEM.

## What is not verified, and will fail loudly rather than quietly

- **The role's permissions.** The workflow requires a repository variable `MIGRATE_ROLE_ARN` and does not fall
  back to another role. It needs `lambda:UpdateFunctionCode`, `lambda:InvokeFunction` and `rds-db:connect` on
  `dbuser:<DbResourceId>/medshub_admin`. Whether an existing role already has those is unknown from here; no
  agent in this environment can read IAM policies. If the variable is unset the job stops at the first step with
  a message saying so, rather than failing deep inside the VPC.
- **Whether the function can reach the database.** It runs in the API's private subnets and security group, and
  the runner signs an IAM token, so the pieces should line up - but the first real run is the proof, and a
  connection failure is reported as `error` with the message, not swallowed.
- **The first deploy of the stack.** `Code` points at `s3://<ArtifactBucket>/<ArtifactKey>`, so that object has
  to exist before the stack is created. Upload any zip from `build.mjs` first; afterwards the workflow keeps
  that key current.

## Applying a migration, once the stack exists

Actions -> "Migrate database" -> Run workflow, with the files in order and `APPLY` typed into the confirm box.
Anything else runs as a dry run, which reports the objects the set *would* create without writing. The job
fails if any file reports FAILED or any expected object is missing.
