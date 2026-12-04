// Collection list resolution: loader-v2 config + (optional) schema-extractor output.
import fs from 'node:fs';

// Appwrite ids start with an alphanumeric; 63 chars max keeps them valid Postgres identifiers (and away from _import_runs).
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
export const MODES = new Set(['export', 'skip', 'aws']);

// Accepts the shapes the parallel aws/schema-extractor PR might emit: ["a", ...], [{id|collectionId|name}, ...],
// {collections: <either>}, or an object keyed by collection id.
export function idsFromSchemaFile(json) {
  const src = json && !Array.isArray(json) && json.collections ? json.collections : json;
  if (Array.isArray(src)) {
    return src.map((x) => (typeof x === 'string' ? x : x?.id ?? x?.collectionId ?? x?.collection ?? x?.name)).filter(Boolean);
  }
  if (src && typeof src === 'object') return Object.keys(src);
  return [];
}

export function resolveCollections({ config, schemaJson = null, only = null }) {
  const byId = new Map();
  for (const c of config.collections || []) byId.set(c.id, { mode: 'export', source: 'config', ...c });
  if (schemaJson) {
    for (const id of idsFromSchemaFile(schemaJson)) {
      if (!byId.has(id)) byId.set(id, { id, mode: config.defaultModeForUnknown || 'export', source: 'schema-extractor' });
    }
  }
  let list = [...byId.values()];
  if (only) { const want = new Set(only); list = list.filter((c) => want.has(c.id)); }
  for (const c of list) {
    if (!ID_RE.test(c.id)) throw new Error(`bad collection id ${JSON.stringify(c.id)}`);
    if (!MODES.has(c.mode)) throw new Error(`${c.id}: unknown mode ${c.mode}`);
  }
  return list.sort((a, b) => a.id.localeCompare(b.id));
}

export function loadSchemaFileIfPresent(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

// Repo rule: never do an uncapped full scan of medicines on Appwrite.
export function assertMedicinesRule(c, { allowMedicinesExport = false } = {}) {
  if (c.id !== 'medicines' || c.mode !== 'export') return;
  if (!allowMedicinesExport || !(Number(c.maxDocs) > 0)) {
    throw new Error('medicines: export from Appwrite needs both --allow-medicines-export and a positive maxDocs cap; use mode "aws" (phase-1 RDS copy) instead');
  }
}
