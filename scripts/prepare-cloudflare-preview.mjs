import { cp, mkdir, readdir, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'apps/web/dist/public');
const destination = path.join(root, '.cloudflare-preview/static');
await stat(path.join(source, 'index.html'));
async function validate(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed: ${file}`);
    if (entry.isDirectory()) await validate(file);
    else if ((await stat(file)).size > 25 * 1024 * 1024) throw new Error(`Asset exceeds 25 MiB: ${file}`);
  }
}
await validate(source);
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true });
// Legacy Pages catch-all rewrites would hide missing data and API errors.
await rm(path.join(destination, '_redirects'), { force: true });
console.log('Cloudflare preview assets prepared; source build unchanged.');
