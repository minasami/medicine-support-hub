import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  INDEXABLE_STATIC_ROUTES,
  SITE_ORIGIN,
  applySeoShell,
  htmlOutputPath,
  normalizePublicPath,
  staticSeoForPath,
} from "./seo-prerender.mjs";

/**
 * Prerender the public static pages: one document per URL, with its own title, description and
 * self-canonical, written where the site serves it.
 *
 * Why this exists. These pages are rendered by the app, so the file the origin holds for /about is
 * the app's index.html, whose title and canonical belong to the home page. A crawler that does not
 * run JavaScript - which is most of them, at least on the first pass - sees 35 copies of the home
 * page at 35 different URLs. Google can render JavaScript, but it does so later, less reliably, and
 * a URL whose raw document points its canonical at another URL has told the crawler which one to
 * keep.
 *
 * The documents themselves are the built app: this rewrites only the head tags applySeoShell owns
 * (title, description, robots, canonical, Open Graph, Twitter, JSON-LD) and leaves boot, GTM and the
 * module scripts untouched, so the page still starts the app and navigation still works.
 *
 * Serving is a separate layer: Amplify answers an extension-less URL with the SPA catch-all before
 * it will look at /<path>/index.html, so the clean URL needs an explicit rewrite. Those rewrites are
 * written by hand in infra/aws-phase1/static-page-rules.json, and this script fails the build if
 * that file and INDEXABLE_STATIC_ROUTES disagree - a prerendered page nobody can reach, or a rule
 * pointing at a document that was never written, are both silent failures at build time.
 */
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDirectory = path.join(repositoryRoot, "apps/web/dist/public");
const templatePath = path.join(publicDirectory, "index.html");

const configuredSiteUrl = process.env.VITE_PUBLIC_SITE_URL?.trim() || "https://medshub.tech";
const publicUrl = new URL(configuredSiteUrl);
if (
  publicUrl.protocol !== "https:" ||
  publicUrl.username ||
  publicUrl.password ||
  publicUrl.search ||
  publicUrl.hash ||
  publicUrl.pathname.replace(/\/+$/, "")
) {
  throw new Error("VITE_PUBLIC_SITE_URL must be a clean HTTPS origin.");
}

const template = await readFile(templatePath, "utf8");
if (!template.includes("<html")) {
  throw new Error(`${templatePath} is not a full HTML document; run vite build first.`);
}

const rulePath = path.join(repositoryRoot, "infra/aws-phase1/static-page-rules.json");
const rules = JSON.parse(await readFile(rulePath, "utf8"));
const ruledRoutes = new Set(
  (Array.isArray(rules) ? rules : []).map((rule) => normalizePublicPath(String(rule?.source ?? ""))),
);
const missingRules = INDEXABLE_STATIC_ROUTES.map(normalizePublicPath).filter(
  (route) => route !== "/" && !ruledRoutes.has(route),
);
if (missingRules.length) {
  throw new Error(
    `${rulePath} has no rewrite for: ${missingRules.join(", ")}. The page would be prerendered and never served.`,
  );
}

const documents = [];
for (const route of INDEXABLE_STATIC_ROUTES) {
  const key = normalizePublicPath(route);
  const seo = staticSeoForPath(key);
  let html = applySeoShell(template, seo);
  // applySeoShell writes absolute URLs from the module's own origin; the public site is whatever
  // this build is pointed at. Same substitution the emergency prerender makes.
  if (publicUrl.origin !== SITE_ORIGIN) html = html.replaceAll(SITE_ORIGIN, publicUrl.origin);
  const outputPath = htmlOutputPath(publicDirectory, key);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, "utf8");
  documents.push({ path: key, title: seo.title, canonicalPath: seo.canonicalPath || key });
}

console.log(
  `Prerendered ${documents.length} static page(s) under ${path.relative(repositoryRoot, publicDirectory)} ` +
    `(home included; ${documents.length - 1} rewritten from the app shell).`,
);
