/**
 * Types for the emergency screen.
 *
 * The only clinical-shaped type left is `ProtocolSection`, kept because `clinical-content.ts`
 * must stay an empty module of that shape (see that file). Everything the screen renders is a
 * directory entry from `directory.ts`.
 */

/** A first-aid section of our own. Retired: no such section ships, and the module stays empty. */
export type ProtocolSection = {
  id: string;
  titleEn: string;
  titleAr: string;
  signsEn: string[];
  signsAr: string[];
  stepsEn: string[];
  stepsAr: string[];
  dontsEn: string[];
  dontsAr: string[];
  callNowEn: string;
  callNowAr: string;
};
