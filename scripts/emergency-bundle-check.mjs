#!/usr/bin/env node
/**
 * Post-build proof that an unsigned build carries no clinical text.
 *
 * The runtime gate hides the wording; this checks it is not in the output at all. It reads the
 * real clinical modules (the ones a build aliases away when the gate is shut) and searches every
 * shipped file under apps/web/dist/public for their distinctive phrases, after decoding \uXXXX
 * escapes so a minifier's charset cannot hide them.
 *
 * Unsigned build: any match fails the build.
 * Signed build:   no match fails the build (the gate is open but the content is missing).
 *
 *   node --experimental-strip-types scripts/emergency-bundle-check.mjs [distDir]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROTOCOL_SECTIONS, POISONING_NOTES } from "../apps/web/src/lib/emergency/clinical-content.ts";
import { OVERDOSE_RISK_ROWS } from "../apps/web/src/lib/emergency/overdose-risk-rows.ts";
import { emergencyReviewState } from "../apps/web/src/lib/emergency/review.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(process.argv[2] || join(HERE, "..", "apps/web", "dist", "public"));
const TEXT_EXT = /\.(js|mjs|css|html|json|txt|webmanifest|map)$/i;

/** Distinctive phrases that only exist if the clinical wording was compiled in. */
export function clinicalPhrases() {
  const phrases = new Set();
  for (const s of PROTOCOL_SECTIONS) {
    phrases.add(s.titleAr);
    phrases.add(s.stepsAr[0]);
    phrases.add(s.dontsAr[0]);
  }
  for (const list of [POISONING_NOTES.doNotAr, POISONING_NOTES.doAr]) for (const p of list) phrases.add(p);
  for (const r of OVERDOSE_RISK_ROWS) phrases.add(r.mechanismAr);
  // Short generic lines ("اتصل بـ123 الآن.") also appear in the page's own UI copy, so only
  // phrases long enough to be unmistakably clinical are used as evidence.
  return [...phrases].filter((p) => typeof p === "string" && p.trim().length >= 15);
}

/** \uXXXX (and surrogate pairs) back to real characters, so escapes cannot hide a string. */
export function decodeEscapes(text) {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Every text file under a directory, recursively. */
export function listTextFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listTextFiles(full));
    else if (TEXT_EXT.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Find clinical phrases in a directory of built files.
 * @returns {{file: string, phrase: string}[]}
 */
export function findClinicalLeaks(dir, phrases = clinicalPhrases()) {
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const state = await emergencyReviewState();
  const leaks = findClinicalLeaks(DIST);
  const scanned = listTextFiles(DIST).length;

  if (!state.approved) {
    if (leaks.length) {
      console.error(`EMERGENCY BUILD GATE FAILED: ${leaks.length} clinical phrase(s) in an unsigned build.`);
      for (const leak of leaks.slice(0, 10)) console.error(`  ${leak.file}: ${leak.phrase}`);
      console.error("The review gate is shut, so no clinical wording may ship. Check the aliases in apps/web/vite.config.ts.");
      process.exit(1);
    }
    console.log(`Emergency build gate: unsigned build, ${scanned} files scanned, 0 clinical phrases. OK.`);
  } else {
    if (!leaks.length) {
      console.error("EMERGENCY BUILD GATE FAILED: the gate is open but no clinical wording is in the build (aliases applied wrongly?).");
      process.exit(1);
    }
    console.log(`Emergency build gate: signed build (${state.reviewer}), clinical wording present as expected.`);
  }
}
