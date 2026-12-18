/**
 * The build side: the emergency screen must ship no clinical text, and the checker that proves it
 * must actually catch a leak. These run in `pnpm run test:emergency`; the checker itself runs on
 * every build through `apps/web`'s build script.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/bundle-gate.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "..", "..", "..");
const CHECKER = join(REPO, "scripts", "emergency-bundle-check.mjs");
const VITE_CONFIG = join(REPO, "apps", "web", "vite.config.ts");

type Checker = {
  RETIRED_CLINICAL_PHRASES: string[];
  decodeEscapes: (text: string) => string;
  findClinicalLeaks: (dir: string, phrases?: string[]) => { file: string; phrase: string }[];
};

const loadChecker = async (): Promise<Checker> => (await import(CHECKER)) as unknown as Checker;

function buildDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "emergency-bundle-"));
  mkdirSync(join(dir, "assets"), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body, "utf8");
  return dir;
}

test("the retired phrases are distinctive and cover protocol, poisoning and risk wording", async () => {
  const { RETIRED_CLINICAL_PHRASES } = await loadChecker();
  assert.ok(RETIRED_CLINICAL_PHRASES.length >= 8);
  for (const phrase of RETIRED_CLINICAL_PHRASES) assert.ok(phrase.trim().length >= 12, phrase);
});

test("a chunk carrying retired clinical wording is reported", async () => {
  const { findClinicalLeaks, RETIRED_CLINICAL_PHRASES } = await loadChecker();
  const dir = buildDir({ "assets/chunk.js": `var a="${RETIRED_CLINICAL_PHRASES[0]}";` });
  const leaks = findClinicalLeaks(dir);
  assert.equal(leaks.length, 1);
  assert.equal(leaks[0].phrase, RETIRED_CLINICAL_PHRASES[0]);
});

test("\\uXXXX escaping cannot hide the wording", async () => {
  const { findClinicalLeaks, decodeEscapes, RETIRED_CLINICAL_PHRASES } = await loadChecker();
  const phrase = RETIRED_CLINICAL_PHRASES[0];
  const escaped = phrase.replace(/[\u0080-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
  assert.notEqual(escaped, phrase);
  assert.equal(decodeEscapes(escaped), phrase);
  assert.equal(findClinicalLeaks(buildDir({ "assets/chunk.js": `var a="${escaped}";` })).length, 1);
});

test("a clean build has no leaks, and non-text files are skipped", async () => {
  const { findClinicalLeaks, RETIRED_CLINICAL_PHRASES } = await loadChecker();
  const dir = buildDir({ "assets/chunk.js": "var a=1;", "assets/logo.png": RETIRED_CLINICAL_PHRASES[0] });
  assert.deepEqual(findClinicalLeaks(dir), []);
});

test("the build config aliases the clinical module away in every build", () => {
  const config = readFileSync(VITE_CONFIG, "utf8");
  assert.ok(config.includes("clinical-stub.ts"), "vite.config must alias the clinical module to its stub");
  assert.ok(!/emergencyReviewState/.test(config), "the alias must not depend on a runtime gate any more");
  // The alias is unconditional for builds: no branch that could compile the real module in.
  const aliasBlock = config.slice(config.indexOf("emergencyAliases = {"), config.indexOf("};", config.indexOf("emergencyAliases = {")));
  assert.ok(aliasBlock.includes("clinical-content.ts"));
});
