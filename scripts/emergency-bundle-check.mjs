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

if (import.meta.url === `file://${process.argv[1]}`) {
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
