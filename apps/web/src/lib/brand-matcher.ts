/**
 * Catalogue-constrained spelling-tolerant matcher for MedS Hub medicine names.
 *
 * Not wired into the app. Build an index from the signed catalogue snapshot, then
 * `match(query)` returns the single brand family the query most plausibly means,
 * or null when nothing is close enough or two brands are equally close.
 *
 * Design: brand aliases (every distinct leading-brand string in the catalogue, Arabic and
 * Latin) plus edit distance / sound keys / long-vowel skeletons. No language model.
 * It deliberately abstains rather than guess: a wrong medicine is worse than no result.
 */
import { normalizeSearchKey, arabicSoundToken, arabicSkeletonToken, latinSoundToken, hasArabicScript }
  from './arabic-normalize';
import { splitFormWords, formGroupOf } from './form-words';
import { expandQueryVariants } from './arabic-transliterate';


export type BrandRow = Record<string, unknown> & { name_ar?: string; name_en?: string; search_score?: number };
export type BrandSnapshot = { version: string; medicines: BrandRow[] };
export type BrandMatcherOptions = { minScore?: number; strongScore?: number; margin?: number };
export type BrandForm = { s: string; kind: 'ar' | 'en'; sound: string | null; skel: string | null; latinSound: string | null };
export type BrandFamily = { key: string; forms: BrandForm[]; rows: number[]; ar: Set<string>; en: Set<string>; sig: Set<string>; weight: number };
export type BrandMatchResult = { answer: { score: number; fam: BrandFamily; form: string } | null; reason?: string; second?: unknown; ms: number; best?: unknown };

const MAX_BRAND_TOKENS = 3;
const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

/** Leading brand part of a product name: tokens before the first dose/form/number token. */
export function brandTokens(name: unknown): string[] {
  const norm = normalizeSearchKey(String(name || ''));
  if (!norm) return [];
  const out = [];
  for (const tok of norm.split(WORD_SPLIT)) {
    if (!tok) continue;
    if (out.length >= MAX_BRAND_TOKENS) break;
    if (/\d/.test(tok)) break;
    if (formGroupOf(tok)) break;
    if (tok.length < 2) continue;
    out.push(tok);
  }
  return out;
}

const compact = (tokens: string[]) => tokens.join(' ');
const skeletonOf = (tokens: string[]) => tokens.map(t => arabicSkeletonToken(t)).join(' ');
const soundOf = (tokens: string[]) => tokens.map(t => arabicSoundToken(t)).join(' ');
const latinSoundOf = (tokens: string[]) => tokens.map(t => latinSoundToken(t)).join(' ');

function osaDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev2 = new Array(n + 1).fill(0), prev = new Array(n + 1), curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      curr[j] = v;
    }
    const swap = prev2; prev2 = prev; prev = curr; curr = swap;
  }
  return prev[n];
}

/** Allowed edits by length: short names get 1, longer ones 2 (never more: that invents brands). */
export function editBudget(len: number): number {
  if (len <= 4) return 1;
  if (len <= 7) return 2;
  return 2;
}

export class BrandMatcher {
  private version: string;
  private minScore: number;
  private strongScore: number;
  private margin: number;
  private families: Map<string, BrandFamily>;
  private rowFamily: Map<number, string>;
  private formList: Array<BrandForm & { fam: BrandFamily }> = [];

  /**
   * @param {{version:string,dataAsOf?:string,medicines:Array<object>}} snapshot
   */
  constructor(snapshot: BrandSnapshot, opts: BrandMatcherOptions = {}) {
    this.version = snapshot.version;
    this.minScore = opts.minScore ?? 0.80;   // below this: no answer
    this.strongScore = opts.strongScore ?? 0.94; // above this a runner-up may not veto
    this.margin = opts.margin ?? 0.02;       // runner-up within this margin → ambiguous → no answer
    this.families = new Map<string, BrandFamily>();
    this.rowFamily = new Map<number, string>();
    this.build(snapshot.medicines);
  }

  build(rows: BrandRow[]) {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const arName = String(row.name_ar || '');
      const arTokens = hasArabicScript(arName) ? brandTokens(arName) : [];
      const enName = String(row.name_en || '');
      const enTokens = /[a-z]/i.test(enName) ? brandTokens(enName) : [];
      if (!arTokens.length && !enTokens.length) continue;
      const key = arTokens.length ? 'ar:' + skeletonOf(arTokens) : 'en:' + latinSoundOf(enTokens);
      let fam = this.families.get(key);
      if (!fam) {
        fam = { key, forms: [], rows: [], ar: new Set<string>(), en: new Set<string>(), sig: new Set<string>(), weight: 0 };
        this.families.set(key, fam);
      }
      fam.rows.push(i);
      fam.weight += Number(row.search_score || 0) + 1;
      const add = (tokens: string[], kind: 'ar' | 'en') => {
        const s = compact(tokens);
        if (!s) return;
        fam.sig.add((kind === 'ar' ? 'ar:' + skeletonOf(tokens) : 'en:' + latinSoundOf(tokens)));
        if (kind === 'ar') fam.ar.add(s); else fam.en.add(s);
        if (!fam.forms.some(f => f.s === s)) {
          fam.forms.push({ s, kind, sound: kind === 'ar' ? soundOf(tokens) : null, skel: kind === 'ar' ? skeletonOf(tokens) : null,
            latinSound: kind === 'en' ? latinSoundOf(tokens) : null });
        }
      };
      if (arTokens.length) add(arTokens, 'ar');
      if (enTokens.length) add(enTokens, 'en');
      this.rowFamily.set(i, key);
    }
    // Every distinct brand string, for the scan; families keep their own record.
    this.formList = [];
    for (const fam of this.families.values()) for (const f of fam.forms) this.formList.push({ ...f, fam });
    this.formList.sort((a, b) => a.s.length - b.s.length);
  }

  familyKeyOfRowIndex(i: number): string | null { return this.rowFamily.get(i) || null; }

  /** Query forms: the normalised query plus the repo's spelling/transliteration variants. */
  queryForms(query: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (s: string) => {
      const { core } = splitFormWords(normalizeSearchKey(s));
      const q = (core || normalizeSearchKey(s)).trim();
      if (!q || seen.has(q)) return;
      seen.add(q);
      out.push(q);
    };
    push(query);
    for (const v of expandQueryVariants(query)) push(v);
    return out;
  }

  scoreForm(q: string, f: BrandForm): number {
    const s = f.s;
    if (q === s) return 1;
    // Whole-word prefix: "بانادول" → "بانادول اكسترا". Only for real words (>= 4 chars).
    if (q.length >= 4 && s.startsWith(q) && (s.length === q.length || WORD_SPLIT.test(s[q.length]))) return 0.97;
    // Truncated typing ("كاتافلا" for كاتافلام): finishing the word is more likely than a different brand
    // one edit away ("catafly"). Bounded to <= 3 missing letters so it never swallows a short stem.
    if (q.length >= 5 && s.length > q.length && s.length - q.length <= 3 && s.startsWith(q)) return 0.95;
    const qIsAr = hasArabicScript(q);
    const bothAr = qIsAr && f.kind === 'ar';
    const bothLatin = !qIsAr && f.kind === 'en';
    if (bothAr) {
      if (f.sound && q.split(' ').map(t => arabicSoundToken(t)).join(' ') === f.sound) return 0.93;
      if (f.skel && skeletonOf(q.split(' ')) === f.skel) return 0.91;
    }
    if (bothLatin && f.latinSound && latinSoundOf(q.split(' ')) === f.latinSound) return 0.93;
    if (qIsAr !== (f.kind === 'ar')) return 0; // never edit-distance across scripts
    const d = osaDistance(q, s);
    if (d > editBudget(Math.max(q.length, s.length))) return 0;
    // One edit is a typo; two are a guess. Two-edit cases ("كورونا" → كارنو, "qqqqqq" → qqqi) are how a
    // matcher invents a medicine, and a truncated word is already covered by the prefix rules above.
    if (d > 1) return 0;
    return 1 - d / Math.max(q.length, s.length);
  }

  /** Best single answer for a query, or null. */
  match(query: string): BrandMatchResult {
    const started = performance.now();
    const forms = this.queryForms(query);
    let best: { score: number; fam: BrandFamily; form: string } | null = null;
    let second: { score: number; fam: BrandFamily; form: string } | null = null;
    for (const q of forms) {
      for (const f of this.formList) {
        // cheap length gate before any edit distance
        if (Math.abs(f.s.length - q.length) > editBudget(Math.max(q.length, f.s.length))) continue;
        const sc = this.scoreForm(q, f);
        if (sc <= 0) continue;
        if (!best || sc > best.score) {
          if (best && best.fam !== f.fam) second = best;
          best = { score: sc, fam: f.fam, form: f.s };
        } else if (sc > (second?.score ?? 0) && f.fam !== best.fam &&
                   ![...f.fam.sig].some(x => best!.fam.sig.has(x))) {
          second = { score: sc, fam: f.fam, form: f.s };
        }
      }
    }
    const ms = performance.now() - started;
    // Short queries carry too little evidence for a typo match: "اموكس" is one edit from both AMOXIL
    // and EMOX, and "qqqqqq" is one edit from a real brand. They need a higher bar.
    // A 4-letter input needs a near-exact answer; 5 letters a good one.
    const floor = Math.max(this.minScore, best ? (best.form.length <= 4 ? 0.95 : best.form.length <= 5 ? 0.85 : 0) : 0);
    if (!best || best.score < floor) return { answer: null, reason: best ? 'below-threshold' : 'no-candidate', best, ms };
    if (best.score < this.strongScore && second && second.score >= best.score - this.margin) {
      return { answer: null, reason: 'ambiguous', best, second, ms };
    }
    return { answer: best, second, ms };
  }
}
