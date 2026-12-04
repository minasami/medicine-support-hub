# Appwrite schema extractor (AWS migration, phase 2)

Appwrite reads are locked until **2026-12-27 02:00 Cairo**, and the collection list is not in the console until then.
This tool derives a **draft** of every collection's attributes from the repository alone, so the RDS DDL and the phase 2 API can be written before the console unlocks. Nothing here is confirmed against live data.

It reads source files only. No network, no Appwrite SDK, no repo code is imported or executed (the pure helper expressions in provision scripts, such as `s("name", 36, true)`, are evaluated inside an empty `node:vm` context, and anything that touches `process`, `import`, `await`, `fetch`, etc. is rejected). The only subprocess is `git ls-files`.

## Files

| file | what |
|---|---|
| `extract-schema.mjs` + `lib/` | the extractor (Node >= 22, no dependencies) |
| `collections.json` | **output**: per-collection attributes (name, inferred type, required-ness, source `file:line` refs, confidence), indexes, usage |
| `collections.md` | **output**: human-readable summary of the same |
| `ddl-draft.sql` | **output**: Postgres DDL draft generated from `collections.json` (see below) |
| `extract-schema.test.mjs` | tests (`node --test infra/aws-phase2/schema/extract-schema.test.mjs`) |

## Usage

```
node infra/aws-phase2/schema/extract-schema.mjs            # scan the repo, rewrite collections.json, collections.md, ddl-draft.sql
node infra/aws-phase2/schema/extract-schema.mjs --check    # exit 1 if the committed outputs are stale (no files written)
node infra/aws-phase2/schema/extract-schema.mjs --ddl      # collections.json -> ddl-draft.sql only
node infra/aws-phase2/schema/extract-schema.mjs --ddl --schema my_schema --strict-not-null --stdout
node infra/aws-phase2/schema/extract-schema.mjs --compare console-export.json   # diff against the real schema (after Dec 27)
```

Options: `--root DIR` (repo root, default: the repo containing this script), `--out-dir DIR`, `--appwrite-json FILE` (use an `appwrite.json` that contains `collections`/`tables`, for example one pulled with the Appwrite CLI).

## Where the evidence comes from (highest to lowest confidence)

1. `appwrite.json` `collections[]` / `tables[]` (strongest; the repo's own file currently declares **functions only**, no collections).
2. **declared**: attribute and index lists written as data in `scripts/provision-*.mjs` (`attrs: [s(...)]`, `ensureCollection("id", "name", [...], [...])`, `{ key, type, size, required }` loops, tuple lists) and direct `create<Type>Attribute(db, "collection", "key", ...)` calls. Collection id constants, env-var defaults (`process.env.X || "id"`), `OBJ.key` maps and relative / `@/` imports are resolved.
3. **documented**: column tables in `docs/*schema*.md` (hand-written, may have drifted). They only enrich collections that code also references.
4. **inferred-medium**: object keys written by `createDocument` / `updateDocument` / `upsertDocument` (and the `Row` / `TablesDB` equivalents) with the type of the value (literal, `toISOString()`, `JSON.stringify`, ...). Spreads, local payload variables and builder functions that `return { ... }` are followed.
5. **inferred-low**: fields only seen in `Query.*` calls.
6. **unknown**: no usable evidence. Type is `unknown` (becomes `jsonb` in the DDL draft).

Required-ness is `true`/`false` only for declared / documented attributes. For inferred attributes it is always `"unknown"`, never guessed. Numbers inferred from code are `number` (integer vs double cannot be told from a literal).

Conflicts (for example a declared integer that code writes as a string, or two scripts declaring different sizes) are recorded on the attribute as `conflicts`; the declaration is never overwritten.

## DDL draft (`--ddl`)

`ddl-draft.sql` is **a draft to be confirmed against the console after Dec 27**. It is not applied anywhere and must not be applied as-is. Conventions:

- one table per collection in schema `msh_draft` (change with `--schema`), named after the collection id;
- system columns `_id` (Appwrite `$id`, primary key), `_seq`, `_created_at`, `_updated_at`, `_permissions` (jsonb) and `_extra` (jsonb, catch-all for attributes not mapped yet; the loader should put `doc - mapped keys` there);
- Appwrite -> Postgres: `string/email/url/ip/enum` -> `text`, `integer` -> `bigint`, `double` -> `double precision`, `boolean` -> `boolean`, `datetime` -> `timestamptz` (inferred datetimes stay `text` until confirmed), arrays -> `type[]`, inferred `number` -> `numeric`, unknown -> `jsonb`;
- columns are nullable by default (the Appwrite `required` flag is shown in a comment) so a load cannot fail on a row we have not seen; `--strict-not-null` adds `NOT NULL` for declared-required attributes;
- declared `key` / `unique` indexes become `CREATE [UNIQUE] INDEX`; `fulltext` indexes are emitted as a commented GIN suggestion; no foreign keys (Appwrite has none).

## After the console unlocks (Dec 27)

1. Export the real schema (Appwrite CLI `appwrite pull collections`, or console export) to a JSON file with `collections[].attributes[]`.
2. `node infra/aws-phase2/schema/extract-schema.mjs --compare that-file.json`: lists collections only in the console, attributes missing from or extra in the repo, and type / required / size mismatches.
3. Fix the DDL (or regenerate with `--appwrite-json that-file.json`, which makes the console schema the strongest source), then review.

## Known limits

See "Known gaps" in the PR description and the "Parse gaps" / "Dynamic collection references" sections at the end of `collections.md`.
