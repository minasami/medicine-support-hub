/**
 * Retired 18 December 2026.
 *
 * The emergency screen used to carry its own first-aid protocol text and an overdose-risk table.
 * It no longer does: it points people at the organisations that publish that material, and every
 * hotline number comes from the organisation's own page. There is nothing clinical of ours left
 * to render, so this module must stay empty.
 *
 * It is kept as an empty module because `vite.config.ts` still aliases it to `clinical-stub.ts` in
 * every build: if someone ever adds wording here, a production build still drops it, and
 * `scripts/emergency-bundle-check.mjs` still fails the build if retired clinical sentences appear
 * in the output.
 */
import type { ProtocolSection } from "./types.ts";

export const POISONING_NOTES = {
  doNotAr: [] as string[],
  doNotEn: [] as string[],
  doAr: [] as string[],
  doEn: [] as string[],
};

export const PROTOCOL_SECTIONS: ProtocolSection[] = [];
