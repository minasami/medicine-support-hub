/** Read-only mapping audit. Never changes the source dataset or mapping file. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readPublishedSnapshot, verifyManifestSignature } from './publish-local-catalog.mjs';

export const normalizeIdentity = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const usable = value => Boolean(normalizeIdentity(value)) && !/^(active ingredient|pharmaceutical industry|unknown|general medicine)$/i.test(normalizeIdentity(value));
export function classifyMapping(source, target) {
  if (!source || !target) return { status: 'uncertain', reason: 'source or publishable target absent' };
  const a = normalizeIdentity(source.name_en), b = normalizeIdentity(target.name_en);
  if (!a || !b) return { status: 'uncertain', reason: 'missing full English product name' };
  if (a !== b) return { status: 'mismatch', reason: 'full product names disagree; no automatic remap' };
  for (const field of ['strength', 'dosage_form', 'manufacturer', 'barcode']) {
    if (usable(source[field]) && usable(target[field]) && normalizeIdentity(source[field]) !== normalizeIdentity(target[field])) {
      return { status: 'mismatch', reason: `${field} disagrees` };
    }
  }
  const corroborated = ['manufacturer', 'barcode'].some(field => usable(source[field]) && usable(target[field]) && normalizeIdentity(source[field]) === normalizeIdentity(target[field]));
  return corroborated ? { status: 'verified', reason: 'exact full name plus manufacturer or barcode; no conflicting pack fields' }
    : { status: 'uncertain', reason: 'same name alone does not verify product identity' };
}

export function auditMappings(mapping, statics, live) {
  const byStatic = new Map(statics.map(r => [String(r.canonical_id), r]));
  const byLive = new Map(live.map(r => [Number(r.canonical_id), r]));
  const entries = Object.entries(mapping.static_to_live).map(([staticId, liveId]) => {
    const source = byStatic.get(staticId), target = byLive.get(Number(liveId));
    return { staticId, liveId, sourceName: source?.name_en ?? null, targetName: target?.name_en ?? null,
      ...classifyMapping(source, target) };
  });
  // Name-only entries cannot distinguish pack variants. They are audited and remain disabled.
  const nameEntries = Object.entries(mapping.name_to_live || {}).map(([name, liveId]) => ({ name, liveId,
    status: 'uncertain', reason: 'name-only mapping has no source-product identity' }));
  return { entries, nameEntries };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const data = path.join(root, 'apps/web/public/data');
  const mapText = fs.readFileSync(path.join(data, 'static-to-live-id-map.json'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(data, 'catalog/manifest.json'), 'utf8'));
  if (!verifyManifestSignature(manifest)) throw new Error('Untrusted catalog manifest');
  const snapshot = readPublishedSnapshot(path.join(data, 'catalog'), manifest);
  const statics = JSON.parse(fs.readFileSync(path.join(data, 'egyptian-medicines-dataset.json'), 'utf8')).medicines;
  const result = auditMappings(JSON.parse(mapText), statics, snapshot.medicines);
  const counts = Object.fromEntries(['verified', 'mismatch', 'uncertain'].map(s => [s, result.entries.filter(e => e.status === s).length]));
  const report = { schemaVersion: 1, catalogVersion: manifest.version,
    mapSha256: createHash('sha256').update(mapText).digest('hex'), counts,
    scope: 'All static-ID entries and all name-only entries. Compared to the signature/checksum-verified published snapshot; no live database writes.',
    caveat: 'Mismatch means the mapping fails strict identity criteria; it is suppressed, never automatically corrected. Name-only entries are uncertain. This audit does not approve the legacy-null visibility policy.', ...result };
  fs.mkdirSync(path.join(root, 'docs/catalog'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/catalog/mapping-audit.json'), JSON.stringify(report, null, 2) + '\n');
  // Runtime starts fail-closed: even candidates passing this audit need a separately reviewed activation.
  console.log(JSON.stringify({ ...counts, staticMappings: result.entries.length, nameOnlyUncertain: result.nameEntries.length,
    mapping10899: result.entries.find(e => e.staticId === '10899') }, null, 2));
}
