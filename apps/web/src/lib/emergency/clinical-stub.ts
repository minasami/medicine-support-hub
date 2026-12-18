/**
 * Build-time stand-in for `clinical-content.ts`.
 *
 * vite.config.ts aliases the real module to this one whenever the clinical review gate is shut,
 * so an unsigned production build contains none of the clinical wording — not hidden behind a
 * condition, simply absent from the module graph. Same exports, nothing in them.
 */
import type { ProtocolSection } from "./types.ts";

export const POISONING_NOTES = {
  doNotAr: [] as string[],
  doNotEn: [] as string[],
  doAr: [] as string[],
  doEn: [] as string[],
};

export const PROTOCOL_SECTIONS: ProtocolSection[] = [];
