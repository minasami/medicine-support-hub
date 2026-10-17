/**
 * The single Arabic + Latin normaliser for drug-name search (previously copied in
 * search-normalize.ts, arabic-fuzzy-match.ts and arabic-transliterate.ts).
 *
 * normalizeSearchKey: exact-match key. NFKC + bidi/format strip, tashkeel/tatweel removed,
 * أ/إ/آ/ٱ→ا, ى→ي, ة→ه, ؤ/ئ/ء dropped, Arabic-Indic digits→ASCII, punctuation→space, lower-case.
 *
 * The two keys below are ONLY used to generate typo candidates (never for exact matching or display),
 * so exact-match ranking and the Arabic UI text are unaffected:
 *  - arabicSoundKey: Egyptian sound-alike folding on top of normalizeSearchKey
 *    (ث/ص→س, ذ/ظ→ز, ض→د, ط→ت, ق→ك, غ/چ/گ→ج, پ→ب, ڤ→ف) and a leading ال/بال/وال/لل stripped.
 *  - arabicSkeletonKey: sound key with the long vowels ا/و/ي (and a final ه) removed after the
 *    first letter, so "كتفلم" meets "كاتافلام" and "اجمنتن" meets "اوجمنتين".
 */
import { normalizeUnicodeForMatch } from "./unicode-normalize";

const ARABIC_TASHKEEL = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_INDIC = /[\u0660-\u0669]/g;
const PUNCT = /[.,;:!?()[\]{}/\\|+=~`'"*_#@^<>]/g;
const DASHES = /[-\u2013\u2014_/]/g;
const ARABIC_LETTER = /[\u0600-\u06FF]/;

export function normalizeSearchKey(input: string): string {
  return normalizeUnicodeForMatch(input || "")
    .replace(ARABIC_TASHKEEL, "")
    .replace(/\u0640/g, "") // tatweel
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627") // alef variants → ا
    .replace(/\u0649/g, "\u064A") // alef maqsura → yaa
    .replace(/\u0629/g, "\u0647") // taa marbuta → haa
    .replace(/[\u0624\u0626\u0621]/g, "") // drop hamza forms
    .replace(ARABIC_INDIC, (d) => String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d)))
    .replace(PUNCT, " ")
    .replace(DASHES, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Diacritics/tatweel stripped, letters otherwise untouched (for display-adjacent comparisons). */
export function stripArabicDiacritics(input: string): string {
  return normalizeUnicodeForMatch(input || "")
    .replace(ARABIC_TASHKEEL, "")
    .replace(/\u0640/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text || "");
}

const SOUND_MAP: Record<string, string> = {
  "\u062B": "\u0633", // ث → س
  "\u0635": "\u0633", // ص → س
  "\u0630": "\u0632", // ذ → ز
  "\u0638": "\u0632", // ظ → ز
  "\u0636": "\u062F", // ض → د
  "\u0637": "\u062A", // ط → ت
  "\u0642": "\u0643", // ق → ك
  "\u063A": "\u062C", // غ → ج
  "\u0686": "\u062C", // چ → ج
  "\u06AF": "\u062C", // گ → ج (Egyptian hard g)
  "\u067E": "\u0628", // پ → ب
  "\u06A4": "\u0641", // ڤ → ف
};
const SOUND_RE = /[\u062B\u0635\u0630\u0638\u0636\u0637\u0642\u063A\u0686\u06AF\u067E\u06A4]/g;
// Leading article / preposition+article. Only stripped when >= 3 letters remain.
const ARTICLE = /^(?:\u0628\u0627\u0644|\u0648\u0627\u0644|\u0641\u0627\u0644|\u0643\u0627\u0644|\u0627\u0644|\u0644\u0644)(?=[\u0600-\u06FF]{3,}$)/;

/** Sound-alike key for ONE already-normalised token. Latin tokens are returned unchanged. */
export function arabicSoundToken(token: string): string {
  if (!token || !ARABIC_LETTER.test(token)) return token;
  return token.replace(SOUND_RE, (c) => SOUND_MAP[c] || c).replace(ARTICLE, "");
}

/** Long-vowel skeleton for ONE already-normalised token (keeps the first letter). */
export function arabicSkeletonToken(token: string): string {
  const s = arabicSoundToken(token);
  if (!s || !ARABIC_LETTER.test(s) || s.length < 3) return s;
  return s[0] + s.slice(1).replace(/[\u0627\u0648\u064A]/g, "").replace(/\u0647$/, "");
}

const SPLIT = /[^\p{L}\p{N}]+/u;
export function arabicSoundKey(input: string): string {
  return normalizeSearchKey(input).split(SPLIT).filter(Boolean).map(arabicSoundToken).join(" ");
}
export function arabicSkeletonKey(input: string): string {
  return normalizeSearchKey(input).split(SPLIT).filter(Boolean).map(arabicSkeletonToken).join(" ");
}

/**
 * English / Arabizi sound-alike skeleton for ONE normalised Latin token (typo candidates only).
 * ph→f, v→f, p→b, ck/c/q→k, x→ks, z→s, gh→g, dropping h after a consonant; then vowels (a e i o u y)
 * after the first letter and doubled letters are removed: "bandol"/"panadol" → "bndl",
 * "kitofan"/"ketofan" → "ktfn", "glocophage"/"glucophage" → "glkfg". Digits/Arabic: returned unchanged.
 */
export function latinSoundToken(token: string): string {
  if (!token || !/^[a-z]+$/.test(token)) return token;
  let s = token
    .replace(/ph/g, "f").replace(/gh/g, "g").replace(/ck/g, "k")
    .replace(/([bcdfgjklmnpqrstvwxz])h/g, "$1")
    .replace(/v/g, "f").replace(/p/g, "b").replace(/[cq]/g, "k").replace(/x/g, "ks").replace(/z/g, "s");
  s = s[0] + s.slice(1).replace(/[aeiouy]/g, "");
  return s.replace(/(.)\1+/g, "$1");
}
