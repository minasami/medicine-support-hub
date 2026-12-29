#!/usr/bin/env node
/**
 * Post-build proof that the emergency screen ships no clinical text.
 *
 * The screen is a directory of official sources, so there should be nothing clinical in it at all.
 * This keeps that true: it holds the sentences the retired first-aid draft used to contain, scans
 * every shipped file under apps/web/dist/public, and fails the build if any of them reappears.
 *
 * It also proves the build-side exclusion still works: `vite.config.ts` aliases the (empty)
 * clinical module to a stub in every build, so even if someone adds wording there it cannot reach
 * the output.
 *
 *   node --experimental-strip-types scripts/emergency-bundle-check.mjs [distDir]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(process.argv[2] || join(HERE, "..", "apps", "web", "dist", "public"));
const TEXT_EXT = /\.(js|mjs|css|html|json|txt|webmanifest|map)$/i;

/**
 * Distinctive sentences from the retired clinical draft (protocol steps, poisoning list, risk
 * statements). None of these may appear in a build again. Kept here, in the build tooling, so the
 * app itself carries no clinical text.
 */
export const RETIRED_CLINICAL_PHRASES = [
  "نزيف شديد لا يتوقف",
  "شيء عالق في الحلق ولا يستطيع الكلام أو التنفس",
  "شخص لا يستجيب ولا يرد على صوتك",
  "تشنج: الجسم يتصلب أو يرتجف بعنف",
  "تورم في الوجه أو الشفتين أو الحلق مع صعوبة في التنفس",
  "لا تجعله يتقيأ، ولا تحاول إحداث قيء بأي طريقة.",
  "لا ترفع الضغط لتتفقد الجرح.",
  "كرّر: خمس ضربات على الظهر ثم خمس ضغطات",
  "اضغط بكل قوتك على منتصف صدره",
  "قد تسبب اضطرابًا خطيرًا في ضربات القلب",
  "كمية كبيرة منه تتلف الكبد",
  "اتصل بـ123 الآن ولا تنتظر",
];

/** \uXXXX (and surrogate pairs) back to real characters, so escapes cannot hide a string. */
export function decodeEscapes(text) {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function listTextFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listTextFiles(full));
    else if (TEXT_EXT.test(entry)) out.push(full);
  }
  return out;
}

/** @returns {{file: string, phrase: string}[]} */
export function findClinicalLeaks(dir, phrases = RETIRED_CLINICAL_PHRASES) {
  const leaks = [];
  for (const file of listTextFiles(dir)) {
    const raw = readFileSync(file, "utf8");
    const text = raw.includes("\\u") ? decodeEscapes(raw) : raw;
    for (const phrase of phrases) {
      if (text.includes(phrase)) leaks.push({ file, phrase });
    }
  }
  return leaks;
}

/**
 * The emergency documents must not carry analytics at all: no Google Tag Manager snippet, no consent
 * loader. Checked on the prerendered files, because those are what a visitor is served.
 */
export function findAnalyticsLeaks(dir) {
  const leaks = [];
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      const emergencyPage = /(^|[\\/])(emergency|poisoning)([\\/]|$)/.test(full.replace(DIST, "")) && entry === "index.html";
      if (!emergencyPage) continue;
      const html = readFileSync(full, "utf8");
      for (const marker of ["googletagmanager", "GTM-WLV5JX7C", "__mshLoadAnalytics"]) {
        if (html.includes(marker)) leaks.push({ file: full, marker });
      }
    }
  };
  walk(dir);
  return leaks;
}

/**
 * The offline copy the phone keeps.
 *
 * The Android app ships `apps/web/dist/public` as its own copy of the site (`webDir` in
 * capacitor.config.js), so every document in this directory is on the phone before any network
 * exists. A document missing here is missing in the app - which is the one place the page matters
 * most, because a phone with no signal is exactly where someone reaches for it.
 *
 * The emergency sitemap is the list of pages, so a governorate added to the directory cannot be
 * added to the pages and quietly left out of the copy the app carries.
 *
 * @returns {{missing: string[], unchecked: string[]}}
 */
export function findMissingOfflineDocuments(dir) {
  const missing = [];
  const unchecked = [];
  const sitemapPath = join(dir, "sitemaps", "emergency.xml");
  if (!statSync(join(dir), { throwIfNoEntry: false })) return { missing: [sitemapPath], unchecked: [] };
  const sitemap = readFileSync(sitemapPath, "utf8");
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) =>
    new URL(match[1].trim()).pathname,
  );
  if (paths.length < 2) return { missing: [sitemapPath], unchecked: [] };
  for (const routePath of paths) {
    const relative = `${routePath.replace(/^\/+|\/+$/g, "")}/index.html`;
    const file = join(dir, ...relative.split("/"));
    if (!statSync(file, { throwIfNoEntry: false })) {
      missing.push(file);
      continue;
    }
    const html = readFileSync(file, "utf8");
    // The number is the page. If the document a phone holds offline has no tel:123 in it, the
    // offline copy is a page about numbers rather than the numbers.
    if (!html.includes('href="tel:123"')) unchecked.push(`${file} (no tel:123)`);
    if (!/<html[^>]+lang="ar"/.test(html)) unchecked.push(`${file} (not declared Arabic)`);
  }
  if (!statSync(join(dir, "emergency-sw.js"), { throwIfNoEntry: false })) {
    missing.push(join(dir, "emergency-sw.js"));
  }
  return { missing, unchecked };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { missing, unchecked } = findMissingOfflineDocuments(DIST);
  if (missing.length || unchecked.length) {
    console.error(
      `EMERGENCY BUILD GATE FAILED: the offline copy is incomplete (${missing.length} missing, ${unchecked.length} unusable).`,
    );
    for (const file of [...missing, ...unchecked].slice(0, 10)) console.error(`  ${file}`);
    console.error(
      "The Android app ships this directory as its own copy of the site; a page missing here does not exist on a phone with no signal.",
    );
    process.exit(1);
  }
  const analyticsLeaks = findAnalyticsLeaks(DIST);
  if (analyticsLeaks.length) {
    console.error(`EMERGENCY BUILD GATE FAILED: ${analyticsLeaks.length} analytics reference(s) in an emergency document.`);
    for (const leak of analyticsLeaks.slice(0, 10)) console.error(`  ${leak.file}: ${leak.marker}`);
    console.error("The emergency screen loads nothing from third parties and asks the reader nothing.");
    process.exit(1);
  }
  const leaks = findClinicalLeaks(DIST);
  const scanned = listTextFiles(DIST).length;
  if (leaks.length) {
    console.error(`EMERGENCY BUILD GATE FAILED: ${leaks.length} retired clinical phrase(s) in the build.`);
    for (const leak of leaks.slice(0, 10)) console.error(`  ${leak.file}: ${leak.phrase}`);
    console.error("The emergency screen is a directory of official sources and must carry no clinical text of ours.");
    process.exit(1);
  }
  console.log(`Emergency build gate: ${scanned} files scanned, 0 clinical phrases. OK.`);
}
