#!/usr/bin/env node
/**
 * Builds the SQL for the duplicate collapse: hide one row per duplicate group, and record every price the
 * catalogue holds for a group whose rows disagree, on the row that survives.
 *
 * Two things only:
 *   - is_hidden = true on the rows named in data/duplicate-collapse.json. Nothing is deleted.
 *   - price_history on the four keepers whose group has more than one recorded price: the amounts stay
 *     visible instead of the cheaper one being asserted as the price.
 *
 * Usage: node scripts/medicine-pages/build-duplicate-migration.mjs [--out /tmp/generated.sql]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const OUT = flag("out", "/tmp/generated.sql");
const DATA = path.resolve("scripts/medicine-pages/data/duplicate-collapse.json");

const data = JSON.parse(readFileSync(DATA, "utf8"));
const groups = data.groups;
if (!Array.isArray(groups) || !groups.length) throw new Error("no groups");

const hide = [...new Set(groups.flatMap((g) => g.hide))].map(Number).sort((a, b) => a - b);
const histories = groups
  .filter((g) => g.recorded_prices.length > 1)
  .map((g) => ({
    keep: Number(g.keep),
    history: g.recorded_prices.map((p) => ({ price: p.price, rows: p.rows.map(Number) })),
  }));

const hideList = hide.map((id) => `'${id}'`).join(", ");
const historyUpdates = histories
  .map(({ keep, history }) => {
    const json = JSON.stringify(history).replace(/'/g, "''");
    return `  UPDATE catalog."medicines" m
     SET doc = jsonb_set(m.doc, '{price_history}', '${json}'::jsonb, true)
   WHERE m.doc->>'canonical_id' = '${keep}';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN RAISE EXCEPTION 'price history for ${keep}: % rows matched', changed; END IF;
  history_written := history_written + changed;`;
  })
  .join("\n\n");

const sql = `-- Duplicate collapse: hide the extra row in each of the ${groups.length} groups that share a barcode
-- (scripts/medicine-pages/data/duplicate-collapse.json), and record both recorded prices on the four keepers
-- whose group disagrees on price. Nothing is deleted; is_hidden is the only status change.
DO $duplicate$
DECLARE
  hidden integer;
  changed integer;
  history_written integer := 0;
  expected_hidden integer := ${hide.length};
  expected_history integer := ${histories.length};
BEGIN
  UPDATE catalog."medicines" m
     SET doc = jsonb_set(m.doc, '{is_hidden}', to_jsonb(true), true)
   WHERE m.doc->>'canonical_id' IN (${hideList});
  GET DIAGNOSTICS hidden = ROW_COUNT;
  IF hidden <> expected_hidden THEN
    RAISE EXCEPTION 'hidden % rows, expected %', hidden, expected_hidden;
  END IF;

${historyUpdates}

  IF history_written <> expected_history THEN
    RAISE EXCEPTION 'price history written on % rows, expected %', history_written, expected_history;
  END IF;

  RAISE NOTICE 'duplicates hidden: %, price histories recorded: %', hidden, history_written;
END
$duplicate$;
`;

writeFileSync(OUT, sql);
console.log(`wrote ${OUT}: ${hide.length} hidden, ${histories.length} price histories`);
