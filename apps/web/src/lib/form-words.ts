/**
 * Dosage-form / audience words (Arabic + English). In a query they are OPTIONAL: they are not required
 * to match, and rows whose name has the same form rank first within their relevance tier.
 * "لبوس كيتوفان" → matches "كيتوفان", KETOFAN suppositories first.
 */
export type FormGroup = "supp" | "inj" | "syrup" | "drops" | "cream" | "oint" | "gel" | "spray" | "eff" | "tab" | "cap" | "sachet" | "ped";

// Each pattern is tested against ONE normalised word (normalizeSearchKey output).
const GROUPS: Array<[FormGroup, RegExp]> = [
  ["supp", /^(?:supp|supps|suppos\w*|لبوس|لبوسه|لبوسات|اقماع|قمع|تحاميل|تحميله)$/u],
  ["inj", /^(?:amp|amps|ampoule\w*|ampul\w*|inj|injection\w*|injectable|vial|vials|حقن|حقنه|امبول|امبولات|فيال|ابره|ابر)$/u],
  ["syrup", /^(?:syrup|syr|susp|suspension|elixir|شراب|معلق)$/u],
  ["drops", /^(?:drops?|نقط|نقطه|قطره)$/u],
  ["cream", /^(?:cream|crm|كريم)$/u],
  ["oint", /^(?:oint|ointment|مرهم)$/u],
  ["gel", /^(?:gel|emulgel|جل|ايملجيل)$/u],
  ["spray", /^(?:spray|بخاخ)$/u],
  ["eff", /^(?:eff|effervescent|فوار)$/u],
  ["tab", /^(?:tablets?|tabs?|caplets?|اقراص|قرص|حبوب|برشام)$/u],
  ["cap", /^(?:caps?|capsules?|كبسول|كبسوله|كبسولات)$/u],
  ["sachet", /^(?:sachets?|اكياس|كيس)$/u],
  ["ped", /^(?:ped|paed|pediatric|paediatric|child|children|kids?|infant|infants|baby|اطفال|للاطفال|الاطفال|لاطفال|رضع|للرضع)$/u],
];

export function formGroupOf(word: string): FormGroup | null {
  for (const [g, re] of GROUPS) if (re.test(word)) return g;
  return null;
}

const SPLIT = /[^\p{L}\p{N}]+/u;
/**
 * Split a normalised query into the required core and the optional form groups. Form words are only
 * dropped when the remaining core still has >= 4 letters ("فوار سي" keeps both words).
 */
export function splitFormWords(normalized: string): { core: string; groups: FormGroup[] } {
  const words = normalized.split(SPLIT).filter(Boolean);
  const groups: FormGroup[] = [];
  const core: string[] = [];
  for (const w of words) {
    const g = formGroupOf(w);
    if (g) groups.push(g); else core.push(w);
  }
  if (!groups.length || core.join("").replace(/\d/g, "").length < 4) return { core: normalized, groups: [] };
  return { core: core.join(" "), groups: [...new Set(groups)] };
}

/** True when a normalised name has a word of any of the groups. */
export function nameHasForm(normalizedName: string, groups: FormGroup[]): boolean {
  if (!groups.length || !normalizedName) return false;
  for (const w of normalizedName.split(SPLIT)) {
    if (!w) continue;
    const g = formGroupOf(w);
    if (g && groups.includes(g)) return true;
  }
  return false;
}
