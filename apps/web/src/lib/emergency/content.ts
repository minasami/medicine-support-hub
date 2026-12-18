/**
 * Emergency care — the text a clinician must read and sign before any of it renders.
 *
 * Everything exported here is part of the review bundle: changing a single character changes
 * the bundle hash and invalidates the signature (review.ts). Drafts stay `awaiting review`
 * until a named clinician signs; until then the page shows the numbers and a review notice only.
 *
 * The clinical wording itself lives in `clinical-content.ts`, which a production build replaces
 * with an empty stub unless the gate is open — see vite.config.ts.
 *
 * Wording rules (enforced by content-guard.test.ts):
 *  - signs, never diagnoses: "إذا رأيت هذه العلامات، اتصل بـ123" and never "هذا تشنج";
 *  - no dose for a person, no mg/kg, no tablet counts;
 *  - no wait-and-see, no monitoring window, no home remedies, no induced vomiting;
 *  - the words safe / harmless / no risk never appear.
 */
import type { ProtocolSection } from "./types.ts";
import { POISONING_NOTES, PROTOCOL_SECTIONS } from "./clinical-content.ts";

export { POISONING_NOTES, PROTOCOL_SECTIONS };

/** Bumped by hand whenever the wording changes; the hash does the real work. */
export const EMERGENCY_CONTENT_VERSION = "2026-12-18.draft.1";

/**
 * The line that must appear on every screen of the feature, above the fold.
 * Kept as one constant so it cannot drift between screens.
 */
export const EMERGENCY_DISCLAIMER = {
  ar: "هذه معلومات إسعافات أولية عامة، وليست نصيحة عن حالتك. إذا كان الشخص لا يستجيب أو لا يتنفس أو ينزف بشدة، اتصل بـ123 الآن ولا تتأخر لقراءة الصفحة.",
  en: "This is general first aid information, not advice about your case. If the person is unresponsive, not breathing, or bleeding heavily, call 123 now and do not delay to read this page.",
} as const;

/** Copy for the review gate itself. Part of the bundle hash, so it cannot be softened silently. */
export const REVIEW_NOTICE = {
  titleAr: "قيد المراجعة الطبية",
  titleEn: "Awaiting clinical review",
  bodyAr:
    "خطوات الإسعاف ومعلومات خطر الجرعة الزائدة على هذه الصفحة لم يراجعها طبيب بعد، ولن تظهر للزوار حتى يوقّع عليها طبيب مراجع. أرقام الطوارئ أعلاه جاهزة للاستخدام الآن.",
  bodyEn:
    "The first-aid steps and overdose-risk information on this page have not yet been reviewed by a doctor, and will not be shown to visitors until a reviewing clinician signs them. The emergency numbers above work now.",
};

/** The clinical bundle a reviewer signs: sections, poisoning notes and the disclaimer wording. */
export const REVIEW_BUNDLE = {
  version: EMERGENCY_CONTENT_VERSION,
  disclaimer: EMERGENCY_DISCLAIMER,
  poisoningNotes: POISONING_NOTES,
  sections: PROTOCOL_SECTIONS,
  reviewNotice: REVIEW_NOTICE,
};
