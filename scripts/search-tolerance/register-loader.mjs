// Resolves the app's extensionless TS imports ("../lib/x", "@/lib/x") for node --experimental-strip-types.
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
const SRC = new URL('../../apps/web/src/', import.meta.url).pathname;
const tryExt = (base, ctx, next) => {
  for (const ext of ['.ts', '.tsx', '.mjs', '.js', '/index.ts']) {
    if (existsSync(base + ext)) return next(pathToFileURL(base + ext).href, ctx);
  }
  return null;
};
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('@/') && ctx.parentURL) { const r = tryExt(SRC + spec.slice(2), ctx, next); if (r) return r; }
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.[cm]?[jt]sx?$/.test(spec) && ctx.parentURL) {
    const r = tryExt(fileURLToPath(new URL(spec, ctx.parentURL)), ctx, next); if (r) return r;
  }
  return next(spec, ctx);
}
