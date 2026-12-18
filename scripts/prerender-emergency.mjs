import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applySeoShell, SITE_ORIGIN, staticSeoForPath } from "./seo-prerender.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(repositoryRoot, "apps/web/dist/public");
const configuredSiteUrl =
  process.env.VITE_PUBLIC_SITE_URL?.trim() || SITE_ORIGIN;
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

const templateHtml = await readFile(path.join(outputDirectory, "index.html"), "utf8");
let html = applySeoShell(templateHtml, staticSeoForPath("/emergency"));
if (publicUrl.origin !== SITE_ORIGIN) {
  html = html.replaceAll(SITE_ORIGIN, publicUrl.origin);
}

const outputPath = path.join(outputDirectory, "emergency", "index.html");
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, html, "utf8");
console.log(`Prerendered /emergency SEO shell at ${path.relative(repositoryRoot, outputPath)}.`);
