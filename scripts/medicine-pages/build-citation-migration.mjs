#!/usr/bin/env node
/**
 * Builds the SQL that sets egyptdwa_source_url on the rows the citation lookup matched.
 *
 * Writes to the path given by --out (default /tmp/generated.sql), which is the file the migrate-db workflow
 * hands to the meds-hub-migrate Lambda. One statement, one column:
 *   - only rows whose egyptdwa_source_url is currently empty are updated, so a second run changes nothing;
 *   - nothing else in the doc is touched, and updated_at is left alone because the catalog sync compares docs,
 *     not timestamps;
 *   - the block raises an exception unless every planned row ends up carrying its planned URL, so a silent
 *     no-op cannot pass as a success.
 *
 * Usage: node scripts/medicine-pages/build-citation-migration.mjs [--out /tmp/generated.sql]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const OUT = flag("out", "/tmp/generated.sql");
const PLAN = path.resolve("scripts/medicine-pages/data/citation-source-url-plan.json");

const plan = JSON.parse(readFileSync(PLAN, "utf8"));
const entries = plan.entries;
if (!Array.isArray(entries) || !entries.length) throw new Error("plan has no entries");

const seen = new Set();
const values = [];
for (const [, canonicalId, url] of entries) {
  const id = Number(canonicalId);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`bad canonical id: ${canonicalId}`);
  if (!/^https:\/\/egyptdwa\.com\/m\/\d+$/.test(url)) throw new Error(`bad url for ${id}: ${url}`);
  if (seen.has(id)) throw new Error(`duplicate canonical id: ${id}`);
  seen.add(id);
  values.push(`(${id}, '${url.replace(/'/g, "''")}')`);
}

const sql = `-- Citation source URLs: sets egyptdwa_source_url on the ${values.length} catalogue rows the exact-name
-- lookup matched (scripts/medicine-pages/data/citation-source-url-plan.json). One column, only where empty.
DO $citation$
DECLARE
  written integer;
  expected integer := ${values.length};
  carrying integer;
BEGIN
  CREATE TEMP TABLE _citation_plan (canonical_id bigint PRIMARY KEY, url text NOT NULL) ON COMMIT DROP;
  INSERT INTO _citation_plan (canonical_id, url) VALUES
${values.join(",\n")};

  UPDATE catalog."medicines" m
     SET doc = jsonb_set(m.doc, '{egyptdwa_source_url}', to_jsonb(p.url), true)
    FROM _citation_plan p
   WHERE m.doc->>'canonical_id' = p.canonical_id::text
     AND coalesce(m.doc->>'egyptdwa_source_url', '') = '';

  GET DIAGNOSTICS written = ROW_COUNT;

  SELECT count(*) INTO carrying
    FROM catalog."medicines" m
    JOIN _citation_plan p ON m.doc->>'canonical_id' = p.canonical_id::text
   WHERE m.doc->>'egyptdwa_source_url' = p.url;

  RAISE NOTICE 'citation rows updated this run: %, rows now carrying their planned url: % of %', written, carrying, expected;
  IF carrying <> expected THEN
    RAISE EXCEPTION 'citation postcondition failed: % of % rows carry their planned url', carrying, expected;
  END IF;
END
$citation$;
`;

writeFileSync(OUT, sql);
console.log(`wrote ${OUT}: ${values.length} rows, ${(sql.length / 1024).toFixed(0)} KiB`);
