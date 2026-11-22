import { promises as fs } from "node:fs";
import path from "node:path";
import { applySeoShell, notFoundShellSeo, prerenderPublicSeo } from "./seo-prerender.mjs";

const repositoryRoot = process.cwd();
const appSourcePath = path.join(repositoryRoot, "apps/web/src/app-router.tsx");
const outputDirectory = path.join(repositoryRoot, "apps/web/dist/public");
const indexPath = path.join(outputDirectory, "index.html");
const legacyPublicOrigin = "https://medicine-support-hub.vercel.app";
const rewritableExtensions = new Set([
  ".html",
  ".js",
  ".json",
  ".txt",
  ".xml",
  ".webmanifest",
  ".svg",
]);

function normalizePublicSiteUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== "https:") {
    throw new Error("VITE_PUBLIC_SITE_URL must use HTTPS.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(
      "VITE_PUBLIC_SITE_URL must be a clean public origin without credentials, query, or hash.",
    );
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

async function rewritePublicOrigin(directory, publicSiteUrl) {
  let rewrittenFiles = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      rewrittenFiles += await rewritePublicOrigin(entryPath, publicSiteUrl);
      continue;
    }
    if (!rewritableExtensions.has(path.extname(entry.name))) continue;
    const original = await fs.readFile(entryPath, "utf8");
    if (!original.includes(legacyPublicOrigin)) continue;
    await fs.writeFile(
      entryPath,
      original.replaceAll(legacyPublicOrigin, publicSiteUrl),
      "utf8",
    );
    rewrittenFiles += 1;
  }
  return rewrittenFiles;
}

const configuredPublicSiteUrl =
  process.env.VITE_PUBLIC_SITE_URL?.trim() || "https://medicinesupport.app";
const rewrittenFiles = await rewritePublicOrigin(
  outputDirectory,
  normalizePublicSiteUrl(configuredPublicSiteUrl),
);

const [appSource, indexHtml] = await Promise.all([
  fs.readFile(appSourcePath, "utf8"),
  fs.readFile(indexPath, "utf8"),
]);

const seo = await prerenderPublicSeo({
  outputDirectory,
  templateHtml: indexHtml,
  routerSource: appSource,
  fetchLive: true,
});

// The Appwrite preview is currently static, so Vercel's server-side integration
// status endpoint is unavailable. Serve a safe, non-secret status response so
// the control center can still load its Supabase-backed settings and queues.
const integrationStatusDirectory = path.join(
  outputDirectory,
  "api",
  "admin-integrations",
);
await fs.mkdir(integrationStatusDirectory, { recursive: true });
await fs.writeFile(
  path.join(integrationStatusDirectory, "index.html"),
  JSON.stringify({
    google_document_ai: {
      configured: false,
      provider: "unavailable_on_appwrite_static_preview",
    },
    firecrawl: {
      configured: false,
      automatic_sync_ready: false,
      api_version: "v2",
    },
    image_search: { configured: false },
    cron: { configured: false },
    service_role: { configured: false },
    security: {
      secrets_exposed_to_browser: false,
      automatic_publication: false,
      human_review_required: true,
    },
  }),
  "utf8",
);

// Appwrite Sites does not provide Vercel-style path rewrites. Write a noindex
// 404 document with root-absolute assets so missing nested paths do not inherit
// the home canonical or document-relative ./manifest hrefs.
await fs.writeFile(
  path.join(outputDirectory, "404.html"),
  applySeoShell(indexHtml, notFoundShellSeo()),
  "utf8",
);

console.log(
  `Prepared Appwrite static output: ${seo.staticRoutes} static SEO shells, ${seo.products} product pages (cap ${seo.productLimit}), ${seo.companies} company pages (cap ${seo.companyLimit}), ${seo.alternatives} alternatives pages (cap ${seo.alternativesLimit}, ${seo.alternativesSeedRecords || 0} real-INN seeds from ${seo.alternativesSeedScanned || 0} scanned rows, ${seo.alternativesIngredientQueries || 0} ingredient queries, ${seo.alternativesExpanded || 0} siblings, ${seo.appwriteReads || 0} Appwrite reads), sitemaps [${seo.sitemaps.files.join(", ")}], rewrote ${rewrittenFiles} public-origin files, added an Appwrite-safe integration status, and created 404.html.`,
);
