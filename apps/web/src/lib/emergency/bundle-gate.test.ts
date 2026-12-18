/**
 * The build-time half of the gate: an unsigned production build must contain no clinical text at
 * all, and the build config must be what removes it. These checks run on every `pnpm run build`
 * through scripts/emergency-bundle-check.mjs; this file tests the checker itself and the wiring.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/bundle-gate.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROTOCOL_SECTIONS } from "./clinical-content.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "..", "..", "..");
const CHECKER = join(REPO, "scripts", "emergency-bundle-check.mjs");
const VITE_CONFIG = join(REPO, "apps", "web", "vite.config.ts");

type Checker = {
  clinicalPhrases: () => string[];
  decodeEscapes: (text: string) => string;
  findClinicalLeaks: (dir: string, phrases?: string[]) => { file: string; phrase: string }[];
};

async function loadChecker(): Promise<Checker> {
  return (await import(CHECKER)) as unknown as Checker;
}

function buildDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "emergency-bundle-"));
  mkdirSync(join(dir, "assets"), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body, "utf8");
  return dir;
}

test("the phrase list covers every protocol section and is long enough to be unmistakable", async () => {
  const { clinicalPhrases } = await loadChecker();
  const phrases = clinicalPhrases();
  assert.ok(phrases.length >= 40, `only ${phrases.length} phrases`);
  for (const section of PROTOCOL_SECTIONS) {
    assert.ok(phrases.includes(section.titleAr), `missing title for ${section.id}`);
  }
  assert.ok(phrases.every((p) => p.trim().length >= 15));
});

test("a chunk carrying clinical wording is reported", async () => {
  const { findClinicalLeaks } = await loadChecker();
  const dir = buildDir({ "assets/chunk.js": `var a="${PROTOCOL_SECTIONS[0].stepsAr[0]}";` });
  const leaks = findClinicalLeaks(dir);
  assert.equal(leaks.length, 1);
  assert.equal(leaks[0].phrase, PROTOCOL_SECTIONS[0].stepsAr[0]);
});

test("\\uXXXX escaping cannot hide the wording", async () => {
  const { findClinicalLeaks, decodeEscapes } = await loadChecker();
  const phrase = PROTOCOL_SECTIONS[0].stepsAr[0];
  const escaped = phrase.replace(/[\u0080-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
  assert.notEqual(escaped, phrase);
  assert.equal(decodeEscapes(escaped), phrase);
  const dir = buildDir({ "assets/chunk.js": `var a="${escaped}";` });
  assert.equal(findClinicalLeaks(dir).length, 1);
});

test("a clean build has no leaks, and non-text files are skipped", async () => {
  const { findClinicalLeaks } = await loadChecker();
  const dir = buildDir({ "assets/chunk.js": "var a=1;", "assets/logo.png": PROTOCOL_SECTIONS[0].titleAr });
  assert.deepEqual(findClinicalLeaks(dir), []);
});

test("the build config removes the clinical modules while the gate is shut", () => {
  const config = readFileSync(VITE_CONFIG, "utf8");
  assert.ok(/emergencyReviewState/.test(config), "vite.config must ask the review gate");
  assert.ok(config.includes("clinical-stub.ts"), "vite.config must alias the clinical text to its stub");
  assert.ok(config.includes("overdose-risk-rows.stub.ts"), "vite.config must alias the risk rows to their stub");
  assert.ok(/command === "build"/.test(config), "the alias applies to builds, not to the dev server");
});
