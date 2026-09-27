#!/usr/bin/env node
/**
 * Catalog refresh diff report. Run BEFORE publishing: compares what the export would publish with the
 * currently published (signed) snapshot. No cloud calls, no signing key needed.
 * Usage: node scripts/catalog-refresh-report.mjs <export.json> <catalogDir> <out.md> [out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { classifyCatalog, readPublishedSnapshot, EXCLUSION_REASONS } from './publish-local-catalog.mjs';

/** Generic template text found in imported records; counted (not changed) so reviewers can see data quality. */
export const PLACEHOLDERS = {
  scientific_name: ['Active Ingredient'], manufacturer: ['Pharmaceutical Industry'],
  drug_class: ['Therapeutic Category'], category: ['General Medicine'], route: ['Oral / Topical'],
};

export function buildReport(input, previous) {
  const { rows, excluded, total } = classifyCatalog(input, 'live_db');
  const byReason = Object.fromEntries(EXCLUSION_REASONS.map(r => [r, 0]));
  for (const e of excluded) byReason[e.reason] = (byReason[e.reason] || 0) + 1;
  const excludedByCanonical = new Map(excluded.filter(e => e.canonical_id != null).map(e => [e.canonical_id, e]));
  const before = new Map((previous?.medicines || []).map(r => [r.canonical_id, r]));
  const after = new Map(rows.map(r => [r.canonical_id, r]));
  const added = rows.filter(r => !before.has(r.canonical_id)).map(r => r.canonical_id);
  const removed = [...before.keys()].filter(id => !after.has(id)).map(id => ({
    canonical_id: id, name_en: before.get(id).name_en ?? null,
    reason: excludedByCanonical.has(id) ? [excludedByCanonical.get(id).reason, ...excludedByCanonical.get(id).flags].filter((v, i, a) => a.indexOf(v) === i).join(' + ') : 'not_in_export' }));
  const fieldChanges = {};
  let changed = 0;
  for (const [id, row] of after) {
    const old = before.get(id);
    if (!old || JSON.stringify(old) === JSON.stringify(row)) continue;
    changed++;
    for (const k of new Set([...Object.keys(old), ...Object.keys(row)])) {
      if (JSON.stringify(old[k]) !== JSON.stringify(row[k])) fieldChanges[k] = (fieldChanges[k] || 0) + 1;
    }
  }
  const placeholders = {};
  let rowsWithPlaceholder = 0;
  for (const row of rows) {
    let any = false;
    for (const [field, values] of Object.entries(PLACEHOLDERS)) {
      if (values.includes(row[field])) { placeholders[`${field} = "${row[field]}"`] = (placeholders[`${field} = "${row[field]}"`] || 0) + 1; any = true; }
    }
    if (any) rowsWithPlaceholder++;
  }
  const names = new Map();
  for (const row of rows) {
    const key = String(row.name_en || '').trim().toLowerCase();
    if (key) names.set(key, (names.get(key) || 0) + 1);
  }
  const published = new Set(rows.map(r => r.canonical_id));
  const liveRows = (Array.isArray(input) ? input : input.medicines).filter(x => published.has(Number(x.canonical_id)));
  const legacyNulls = { is_hidden: liveRows.filter(x => x.is_hidden === null).length,
    lifecycle_status: liveRows.filter(x => x.lifecycle_status === null).length };
  const sameNamePairs = [...names.values()].reduce((a, n) => a + (n * (n - 1)) / 2, 0);
  return {
    counts: { exported: total, published: rows.length, excluded: excluded.length,
      // Flag counts: a record can carry several flags (e.g. hidden AND merged); each is counted.
      hidden: excluded.filter(e => e.flags.includes('hidden')).length, merged: excluded.filter(e => e.flags.includes('merged')).length,
      withdrawn: excluded.filter(e => e.flags.includes('withdrawn')).length, archived: excluded.filter(e => e.flags.includes('archived')).length,
      invalid: excluded.filter(e => e.reason.startsWith('invalid_')).length, byReason },
    diff: { previousVersion: previous?.version ?? null, previousRows: before.size,
      added: added.length, removed: removed.length, changed, fieldChanges },
    placeholders: { rowsWithPlaceholder, byField: placeholders },
    sameNamePairs, legacyNulls, addedIds: added, removed, excluded,
  };
}

export function renderMarkdown(r, { exportedAt, authenticatedTotal = process.env.CATALOG_AUTHENTICATED_TOTAL,
  authenticatedSource = process.env.CATALOG_AUTHENTICATED_TOTAL_SOURCE } = {}) {
  const c = r.counts, d = r.diff;
  const authTotal = authenticatedTotal == null || authenticatedTotal === '' ? null : Number(authenticatedTotal);
  const notVisible = authTotal == null
    ? '**UNKNOWN** (not measured by this job). The export reads anonymously, so it cannot see or count records whose permissions hide them from anonymous users. The collection is configured `read("any")` with document security off, so none are expected, but this job does not verify that.'
    : `**${authTotal - c.exported}** (authenticated total ${authTotal} vs ${c.exported} exported anonymously${authenticatedSource ? `; ${authenticatedSource}` : ''}).`;
  const lines = [
    '# Catalog refresh report', '',
    `Export: ${exportedAt || 'unknown'} (Appwrite \`medicines\`, anonymous public read). Previous snapshot: \`${d.previousVersion || 'none'}\` (${d.previousRows} rows).`, '',
    '## Records not visible to this export', '', notVisible, '',
    '## Counts (records exported, then excluded after inspecting visibility fields)', '', '| | rows |', '|---|---:|',
    `| exported | ${c.exported} |`, `| **published** | **${c.published}** |`, `| excluded (total records) | ${c.excluded} |`,
    '| _flags on excluded records (one record can carry several):_ | |',
    `| hidden (is_hidden = true) | ${c.hidden} |`, `| merged (merged_into_id / merged_into_canonical_id set) | ${c.merged} |`,
    `| withdrawn (lifecycle_status) | ${c.withdrawn} |`, `| archived (lifecycle_status) | ${c.archived} |`, `| invalid (all invalid_* below) | ${c.invalid} |`,
    ...Object.entries(c.byReason).filter(([k]) => k.startsWith('invalid_')).map(([k, v]) => `| &nbsp;&nbsp;${k} | ${v} |`), '',
    '## Change vs current snapshot', '', '| | rows |', '|---|---:|',
    `| added | ${d.added} |`, `| removed | ${d.removed} |`, `| changed | ${d.changed} |`, '',
    Object.keys(d.fieldChanges).length ? `Changed fields: ${Object.entries(d.fieldChanges).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}` : 'No field changes.', '',
    '## Visibility policy', '',
    'A record is published only if every visibility signal says public. Missing or ambiguous values are **excluded, never included by default**; a record without the visibility keys fails the export and the publish.',
    '- `is_hidden`: `false` is public and `true` means hidden. `null` is public **only** for records created before the attribute was added (2026-09-15 07:47 UTC). Appwrite does not backfill defaults, so `null` there means the flag was never set, and hiding always writes `true`. `null` on any later record, or any other value, is excluded as `invalid_ambiguous_is_hidden`.',
    '- A value in `merged_into_id` or `merged_into_canonical_id` means merged, so excluded.',
    '- `lifecycle_status = published` is public. `withdrawn` and `archived` are excluded. `null` is public only for imported records (`source_kind` null) created before the attribute was added (2026-09-13 11:00 UTC). `null` on a contributed record, or any other value, is excluded as `invalid_lifecycle_status`.',
    '- Records with an invalid `canonical_id` or no name are excluded.',
    `- Legacy nulls relied on in this export: is_hidden null ${r.legacyNulls.is_hidden}, lifecycle_status null ${r.legacyNulls.lifecycle_status} (all created before the attributes existed).`,
    `- Same-name records are **not** merged or dropped (same name is not the same product): ${r.sameNamePairs} same-name pairs remain among published rows.`, '',
    '## Placeholder text in published rows (counted, not changed)', '',
    `${r.placeholders.rowsWithPlaceholder} published rows contain at least one generic placeholder value.`, '', '| field = value | rows |', '|---|---:|',
    ...Object.entries(r.placeholders.byField).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`), '',
    `## Removed from the catalog (${r.removed.length})`, '', '| canonical_id | name | reason |', '|---:|---|---|',
    ...r.removed.map(x => `| ${x.canonical_id} | ${String(x.name_en ?? '').replace(/\|/g, '/')} | ${x.reason} |`), '',
    `## Added (${r.addedIds.length})`, '', r.addedIds.length ? r.addedIds.join(', ') : 'none', '',
    `## All excluded records (${r.excluded.length})`, '', '| document | canonical_id | name | reason |', '|---|---:|---|---|',
    ...r.excluded.map(x => `| ${x.id} | ${x.canonical_id ?? ''} | ${String(x.name_en ?? '').replace(/\|/g, '/')} | ${[x.reason, ...x.flags].filter((v, i, a) => a.indexOf(v) === i).join(' + ')}${x.lifecycle_status ? ` (lifecycle ${x.lifecycle_status})` : ''}${x.merged_into_canonical_id != null ? ` (merged into ${x.merged_into_canonical_id})` : ''} |`), '',
  ];
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [exportPath, catalogDir, outMd, outJson] = process.argv.slice(2);
  if (!exportPath || !catalogDir || !outMd) throw new Error('Usage: catalog-refresh-report.mjs <export.json> <catalogDir> <out.md> [out.json]');
  const input = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  let previous = null;
  const manifestPath = path.join(catalogDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) previous = readPublishedSnapshot(catalogDir, JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
  const report = buildReport(input, previous);
  fs.mkdirSync(path.dirname(outMd), { recursive: true });
  fs.writeFileSync(outMd, renderMarkdown(report, { exportedAt: input.exported_at }));
  if (outJson) fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ counts: report.counts, diff: { ...report.diff, fieldChanges: undefined }, placeholders: report.placeholders.rowsWithPlaceholder, sameNamePairs: report.sameNamePairs }, null, 2));
}
