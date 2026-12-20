/**
 * Node ESM resolver hook: lets `node --experimental-strip-types --test` load the app's TypeScript
 * modules as they are written for Vite — extensionless relative imports and the "@/..." alias.
 * Node's own resolver rejects both, which is why modules the app bundles happily could not be
 * unit-tested before.
 *
 * Only relative specifiers without an extension and "@/..." specifiers are touched, and only when a
 * matching .ts/.tsx file (or index.ts) exists. Everything else goes to Node's resolver unchanged.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EXT = /\.(m|c)?[jt]sx?$|\.json$/i;
const WEB_SRC = new URL("../../apps/web/src/", import.meta.url);

function firstExisting(baseHref) {
  for (const suffix of ["", ".ts", ".tsx", "/index.ts"]) {
    const href = baseHref + suffix;
    if (existsSync(fileURLToPath(href))) return href;
  }
  return null;
}

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    const hit = firstExisting(new URL(specifier.slice(2), WEB_SRC).href);
    if (hit) return next(hit, context);
  }
  if (specifier.startsWith(".") && !EXT.test(specifier) && context.parentURL) {
    const hit = firstExisting(new URL(specifier, context.parentURL).href);
    if (hit) return next(hit, context);
  }
  return next(specifier, context);
}
