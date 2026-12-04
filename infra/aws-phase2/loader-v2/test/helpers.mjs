import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createLocalStore } from '../src/store.mjs';

// Synthetic test documents only (no real data). Shape follows Appwrite's system attributes.
export function synthDocs(n, prefix = 'doc') {
  return Array.from({ length: n }, (_, i) => ({
    $id: `${prefix}-${String(i + 1).padStart(5, '0')}`, $sequence: String(i + 1),
    $createdAt: '2026-01-01T00:00:00.000+00:00', $updatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000+00:00`,
    $permissions: ['read("user:test")'], value: i,
  }));
}
export function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loader-v2-'));
  return { dir, store: createLocalStore(dir) };
}
export const fixedNow = (iso) => () => new Date(iso);
