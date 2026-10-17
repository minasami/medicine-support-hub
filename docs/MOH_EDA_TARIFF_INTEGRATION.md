# Egyptian Ministry of Health / EDA official tariffs

## Context

In Egypt, **finished human medicine retail prices are set by the regulator** (historically MOHP ministerial decrees; today primarily the **Egyptian Drug Authority — EDA** under the Ministry of Health framework).

- Pricing framework: **Ministerial Decree 499/2012** (and subsequent EDA practice)
- Public UI label: **Official tariff price** (`current_price_egp` / `official_tariff_egp`)
- Market / pharmacy / EgyptDwa / DrugEye figures are **secondary observations**, not the legal ceiling by themselves

There is **no stable public bulk API** published by EDA for the full national price list. Integration therefore uses **operator-supplied tariff files** (CSV/XLSX exports) plus optional scheduled re-application against Appwrite.

---

## Field model (Appwrite `medicines`)

| Field | Meaning |
|-------|---------|
| `official_tariff_egp` | Latest known **MOH/EDA tariff** (EGP) |
| `current_price_egp` | Display price (prefer official tariff when present) |
| `price_source` | `moh_eda_tariff` \| `drugeye` \| `egyptdwa` \| `pharmacy_list` \| `company` |
| `tariff_updated_at` | ISO time of last official tariff write |
| `tariff_list_version` | Optional filename / circular id |
| `has_verified_dataset` | EDA-verified monograph / dataset (separate from price) |

**Rule:** default enrichment fills empty fields only (null, missing, or blank strings; zero is non-empty). An existing official tariff skips the row entirely. `--force` explicitly replaces tariff fields and display price; `--official-only` always excludes display price. Existing observed display prices and source labels are preserved by default, even when an empty official tariff is filled. Prefer `official_tariff_egp` for official-price presentation.

Only operator-supplied official files establish tariff provenance. A source label is an operator assertion, not authentication: verify the file's regulator origin before parsing. Never parse scraped prices as an official tariff.

Run `node scripts/ensure-moh-tariff-attributes.mjs --dry-run` to inspect, then `--write` to create missing attributes and wait for availability. Node >=20.12 loads root `.env` automatically without overriding exported environment variables. The API key needs attribute read/write access. `appwrite.json` currently declares functions only; the ensure script owns these optional medicine attributes:

- `official_tariff_egp` (double)
- `price_source` (string, 64)
- `tariff_updated_at` (string, 64; existing datetime accepted)
- `tariff_list_version` (string, 128)

---

## Pipeline

```bash
# 1) Parse a tariff export (CSV)
node scripts/parse-moh-eda-tariff.mjs \
  --input /path/to/eda-tariff.csv \
  --out scripts/reports/moh-eda-tariff.json

# 2) Export live medicines (for $id matching)
export APPWRITE_API_KEY=...
node scripts/export-appwrite-medicines.mjs

# 3) Dry-run
node scripts/enrich-appwrite-from-moh-tariff.mjs --dry-run

# 4) Apply (fill empty fields; review dry-run first)
node scripts/enrich-appwrite-from-moh-tariff.mjs --write --limit 500
```

### npm

```bash
pnpm run tariff:parse -- --input ./eda-tariff.csv
pnpm run tariff:enrich:dry
pnpm run tariff:enrich
```

---

## CSV column aliases accepted

English or Arabic headers, case-insensitive:

| Logical field | Example headers |
|---------------|-----------------|
| name_en | Trade Name, English Name, الاسم الانجليزي, Product Name |
| name_ar | Arabic Name, الاسم العربي, الاسم التجاري |
| scientific_name | Scientific Name, Generic, المادة الفعالة |
| price | Price, Tariff, السعر، السعر الرسمي, Public Price |
| manufacturer | Manufacturer, Company, الشركة |
| strength | Strength, التركيز |
| pack | Pack, العبوة |
| reg_no | Registration, Reg No, رقم التسجيل |

---

## Appwrite Function `eda-tariff-sync`

Path: `functions/eda-tariff-sync/`

| Mode | Body |
|------|------|
| Cron / schedule | `{}` (batch size from `TARIFF_CRON_LIMIT` only, capped at 500; body.limit ignored) |
| Force dry-run | `{ "dry_run": true }` |
| Caller-supplied URL | Disabled: the tariff file comes only from `TARIFF_JSON_URL` |
| Single product | Disabled: an official tariff JSON file is required |

**Dry-run by default.** The function only patches documents when `TARIFF_SYNC_WRITE=true` is set on the function; otherwise it reports `planned` rows and writes nothing. With no `TARIFF_JSON_URL` it stays idle.

**Env:** `APPWRITE_API_KEY`, `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `APPWRITE_MEDICINES_COLLECTION_ID`, `TARIFF_JSON_URL` (unset = idle), `TARIFF_SYNC_WRITE` (`true` to write), optional `TARIFF_CRON_LIMIT`, `TARIFF_ROTATION_SECONDS`, `TARIFF_THROTTLE_MS`.

Suggested schedule: `0 3 * * *` (daily 03:00 UTC) after you publish a refreshed `moh-eda-tariff.json` to a URL or Appwrite Storage.

---

## Priority vs other enrichers

| Source | Authority |
|--------|-----------|
| MOH/EDA tariff file | **Highest** for `official_tariff_egp` / display tariff |
| Company-verified update | High (company portal) |
| DrugEye | Medium (observed) |
| EgyptDwa / pharmacy lists | Medium–low (retail snapshots) |

EgyptDwa and pharmacy scripts should **not** overwrite `official_tariff_egp`. They may fill `current_price_egp` only when official tariff is empty (already the pattern for empty-only fills).

---

## Legal / ops notes

- Tariff circulars change; re-run parse + enrich after each official list release.
- Do not scrape EDA portals aggressively; use official downloads or licensed data feeds when available.
- `has_verified_dataset` remains independent (monograph quality), not automatic from price alone.

## Offline fixture and real-file drop-in

The fixture contains synthetic products and prices, **not official medicine prices**. Always parse it with `--fixture`; both CLI and scheduled function refuse marked fixtures in write mode.

```bash
node scripts/parse-moh-eda-tariff.mjs --fixture --input scripts/fixtures/moh-eda-tariff.csv --out /tmp/moh-eda-fixture.json
node scripts/enrich-appwrite-from-moh-tariff.mjs --dry-run --data /tmp/moh-eda-fixture.json --export scripts/fixtures/moh-eda-medicines.json --report /tmp/moh-eda-dry-run.json
node scripts/test-moh-tariff.mjs
```

Expected: 5 scanned, 3 matched, 2 unmatched, 2 planned, 1 skipped, 0 patched. The existing tariff stays unchanged; the observed display price and source stay unchanged; negative prices and ambiguous medicine names cannot produce updates.

For real data, place a verified regulator CSV outside version control, replace `--input` with its path, omit `--fixture`, and use `--version <circular-id>` (maximum 128 characters). Export current medicines, run schema ensure, dry-run, review the report, then use `--write`. Do not use fixture exports for production. No full official CSV is bundled.

Matching requires a unique exact normalized English/Arabic name and agreement on every supplied strength, pack, and registration number. Missing catalog identity fields, duplicate tariff matches, and ambiguous names are skipped for operator review; fuzzy matching is disabled. The exporter preserves tariff and identity fields and still reads anonymously (it does not load `.env`). Writes re-read each live document before building the patch; run with other price writers paused because read-then-patch is not atomic. Schema errors fail without a display-only retry. Reports with write errors exit nonzero.

The scheduled function is also fill-only, rejects manual prices and fixture files, and requires exact unique matches. Deploy its updated code before resuming an existing scheduled deployment; repository changes do not update the deployed function automatically.

### Live identity and scheduled progress safeguards

Before any CLI PATCH, the live document must still have the export's document ID,
canonical ID, English/Arabic names, strength, dosage form/form, pack and registration
number. The original matching name key(s) and supplied identity fields are rechecked.
Changed identities are skipped and recorded in `samples.identity_mismatches`, even
with `--force`. Re-export and review changes before retrying. Refresh old exports
that did not include form fields. This is still read-then-write, not a transaction;
keep other identity/price writers paused during an approved import.

The scheduled function selects a time-based rotating page instead of the first
page every time. `TARIFF_ROTATION_SECONDS` defaults to `86400` (one UTC day), matching
the suggested daily schedule. The page is `floor(epoch_seconds / rotation_seconds)
mod ceil(product_count / limit)`. Each consecutive time slot visits the next page;
it wraps after a full cycle, including a partial last page. Keep input ordering,
limit and rotation interval stable through a cycle. For an hourly schedule set
`TARIFF_ROTATION_SECONDS=3600`; run at least once per slot to avoid missed pages.
Repeated calls within a slot retry that same page; downtime/missed slots are revisited
on the next cycle. The initial page is time-derived, not necessarily zero. There is
no checkpoint database or dry-run state write. Reports include `offset`, `total`
and `rotation_seconds`. Large files need a suitable schedule/limit for timely coverage.

Any row read/PATCH failures now return HTTP 502 and `success:false` with
`status:partial_failure`, `scanned`, `patched`, `planned`, `skipped`, `unmatched` and
`errors` counts. Successful rows remain applied; the operation is not atomic across
rows. A clean batch returns HTTP 200. The existing write switches, fixture rejection
and environment-only source URL remain unchanged.

`node scripts/test-moh-tariff.mjs` also runs the new offline live-identity, rotating
window and failed-PATCH regression cases. Every simulated write is intercepted by
a mock; tests do not contact Appwrite.

Tariff-to-live strength, pack, registration and form comparisons use the same name
normalization as candidate matching (for example, `500 mg` matches `500-mg`).
Export-to-live identity comparisons remain strict about punctuation; a changed
live strength or form is still skipped. Request `body.limit` is ignored, so public
function callers cannot change the operator-configured batch size or rotation.
