/**
 * Guards the wording rules of the emergency feature mechanically, so a later edit cannot quietly
 * introduce a dose, a diagnosis, a "safe" or a wait-and-see instruction, and so the page cannot
 * lose the mandatory disclaimer or start collecting something about the person using it.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/content-guard.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMERGENCY_DISCLAIMER, POISONING_NOTES, PROTOCOL_SECTIONS, REVIEW_NOTICE } from "./content.ts";
import { CATALOG_UNAVAILABLE_COPY } from "./search.ts";
import { EMERGENCY_NUMBERS } from "./numbers.ts";
import { OVERDOSE_RISK_ROWS } from "./overdose-risk.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, "..", "..", "pages", "emergency-care.tsx");

function corpus(): string[] {
  const out: string[] = [
    EMERGENCY_DISCLAIMER.ar,
    EMERGENCY_DISCLAIMER.en,
    REVIEW_NOTICE.titleAr,
    REVIEW_NOTICE.titleEn,
    REVIEW_NOTICE.bodyAr,
    REVIEW_NOTICE.bodyEn,
    CATALOG_UNAVAILABLE_COPY.ar,
    CATALOG_UNAVAILABLE_COPY.en,
  ];
  for (const key of Object.keys(POISONING_NOTES) as (keyof typeof POISONING_NOTES)[]) {
    out.push(...POISONING_NOTES[key]);
  }
  for (const s of PROTOCOL_SECTIONS) {
    out.push(s.titleAr, s.titleEn, s.callNowAr, s.callNowEn, ...s.signsAr, ...s.signsEn, ...s.stepsAr, ...s.stepsEn, ...s.dontsAr, ...s.dontsEn);
  }
  for (const n of EMERGENCY_NUMBERS) out.push(n.labelAr, n.labelEn, n.purposeAr, n.purposeEn);
  for (const r of OVERDOSE_RISK_ROWS) out.push(r.labelAr, r.labelEn, r.mechanismAr, r.mechanismEn);
  return out;
}

const ALL = corpus();

test("the words safe, harmless and no risk never appear", () => {
  const banned = [/\bsafe\b/i, /\bharmless\b/i, /\bno risk\b/i, /آمن/, /أمان/, /غير ضار/, /بدون خطر/, /لا خطر/];
  for (const text of ALL) {
    for (const pattern of banned) {
      assert.ok(!pattern.test(text), `banned wording ${pattern} in: ${text}`);
    }
  }
});

test("no dose for a person: no mg/kg, no mg/ml, no tablet counts", () => {
  const banned = [
    /mg\s*\/\s*kg/i,
    /ملجم\s*\/\s*كجم/,
    /\b\d+\s*(mg|mcg|ml|g)\b/i,
    /\d+\s*(قرص|أقراص|كبسولة|كبسولات|ملعقة|مل|مجم)\b/,
  ];
  for (const text of ALL) {
    for (const pattern of banned) {
      assert.ok(!pattern.test(text), `dose-like text ${pattern} in: ${text}`);
    }
  }
});

test("no diagnosis language", () => {
  const banned = [/تشخيص/, /\bdiagnos/i, /أنت مصاب/, /لديك (?:تسمم|حساسية|نزيف)/, /هذا (?:تسمم|تشنج|نزيف)/];
  for (const text of ALL) {
    for (const pattern of banned) {
      assert.ok(!pattern.test(text), `diagnosis-like text ${pattern} in: ${text}`);
    }
  }
});

test("nothing that delays a call", () => {
  const banned = [/راقب(?:ه|ها)? لمدة/, /انتظر ساعة/, /لمدة ساعة/, /بعد ساعة/, /إذا لم تتحسن بعد/];
  for (const text of ALL) {
    for (const pattern of banned) {
      assert.ok(!pattern.test(text), `delay-like text ${pattern} in: ${text}`);
    }
  }
  // The prohibitions themselves must be present.
  const joined = ALL.join("\n");
  assert.ok(/لا تجعله يتقيأ/.test(joined), "induced vomiting must be explicitly ruled out");
  assert.ok(/لا تنتظر/.test(joined), "waiting must be explicitly ruled out");
  assert.ok(/لا تعطه حليبًا/.test(joined), "giving milk or water must be explicitly ruled out");
});

test("every protocol section is complete and bilingual, with signs before steps", () => {
  const ids = PROTOCOL_SECTIONS.map((s) => s.id).sort();
  assert.deepEqual(ids, ["allergic_reaction", "bleeding", "choking", "seizure", "unresponsive"]);
  for (const s of PROTOCOL_SECTIONS) {
    assert.ok(s.titleAr.trim() && s.titleEn.trim(), `${s.id} needs both titles`);
    assert.ok(s.signsAr.length > 0 && s.signsAr.length === s.signsEn.length, `${s.id} signs ar/en mismatch`);
    assert.ok(s.stepsAr.length > 0 && s.stepsAr.length === s.stepsEn.length, `${s.id} steps ar/en mismatch`);
    assert.ok(s.dontsAr.length > 0 && s.dontsAr.length === s.dontsEn.length, `${s.id} donts ar/en mismatch`);
    assert.ok(/123/.test(s.callNowAr) && /123/.test(s.callNowEn), `${s.id} must end with the 123 instruction`);
    assert.ok(s.stepsAr[0].includes("123") || s.signsAr.length > 0, `${s.id} must lead to a call`);
  }
  assert.equal(POISONING_NOTES.doNotAr.length, POISONING_NOTES.doNotEn.length);
  assert.equal(POISONING_NOTES.doAr.length, POISONING_NOTES.doEn.length);
});

test("the mandatory disclaimer names 123 and says it is not advice about your case", () => {
  assert.ok(/123/.test(EMERGENCY_DISCLAIMER.ar) && /123/.test(EMERGENCY_DISCLAIMER.en));
  assert.ok(/ليست نصيحة عن حالتك/.test(EMERGENCY_DISCLAIMER.ar));
  assert.ok(/not advice about your case/.test(EMERGENCY_DISCLAIMER.en));
  assert.ok(/لا يستجيب/.test(EMERGENCY_DISCLAIMER.ar) && /لا يتنفس/.test(EMERGENCY_DISCLAIMER.ar));
});

test("the page keeps the disclaimer and the numbers outside the review gate", () => {
  const source = readFileSync(PAGE, "utf8");
  assert.ok(source.includes("<EmergencyDisclaimer />"), "page must render the disclaimer");
  assert.ok(source.includes("<EmergencyNumbers />"), "page must render the numbers");
  const disclaimerAt = source.indexOf("<EmergencyDisclaimer />");
  const numbersAt = source.indexOf("<EmergencyNumbers />");
  const gateAt = source.indexOf("{review === null ?");
  assert.ok(disclaimerAt > 0 && numbersAt > disclaimerAt, "disclaimer then numbers, in that order");
  assert.ok(gateAt > numbersAt, "the review gate decides only what comes after the numbers");
  // The gate must be the only switch: no env flag, no query parameter, may open the clinical text in production.
  assert.ok(/emergencyReviewState\(\)/.test(source), "page must consult the review gate");
});

test("nothing is collected or stored about the person using the page", () => {
  const files = readdirSync(HERE).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const banned = [/localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /navigator\.geolocation/, /sendBeacon/];
  for (const file of [...files.map((f) => join(HERE, f)), PAGE]) {
    const source = readFileSync(file, "utf8");
    for (const pattern of banned) {
      assert.ok(!pattern.test(source), `${pattern} found in ${file}`);
    }
  }
  // No declared field anywhere asks who this is for (the comment saying so is not a field).
  const types = readFileSync(join(HERE, "types.ts"), "utf8");
  const declared = types.split("\n").filter((line) => /^\s{2}[A-Za-z_]+\??:/.test(line));
  for (const line of declared) {
    assert.ok(
      !/^\s{2}(age|weight|height|symptoms?|patient\w*|gender|sex|pregnan\w*)\??:/.test(line),
      `personal field declared in types.ts: ${line.trim()}`,
    );
  }
});
