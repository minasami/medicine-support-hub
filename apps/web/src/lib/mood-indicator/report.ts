/**
 * Mood report validation + moderation flags (pure). CANONICAL COPY — mirrored in
 * functions/mood-indicator-service/src/mood-core.js and checked by scripts/tests/mood-core-parity.test.mjs.
 * The server re-runs all of this; the client copy only gives instant feedback.
 */
import { MOODS, SUBJECT_KEY_PATTERN, SUBJECT_TYPES, type Mood, type SubjectType } from "./core.ts";

export const AGE_BANDS = ["under_18", "18_24", "25_34", "35_44", "45_54", "55_64", "65_plus"] as const;
export type AgeBand = (typeof AGE_BANDS)[number];
export const SEX_OPTIONS = ["female", "male", "prefer_not_to_say"] as const;
export type SexOption = (typeof SEX_OPTIONS)[number];

export type MoodReportInput = {
  subject_type: SubjectType;
  subject_key: string;
  product_ref?: string | null;
  dose: string;
  duration_days: number;
  age_band: AgeBand;
  sex: SexOption;
  scores: Record<Mood, number>;
  onset_days?: number | null;
  stopped_early?: boolean;
  free_text?: string;
  attested: boolean;
};

export const MAX_FREE_TEXT = 1000;
export const REPORT_WINDOW_DAYS = 30;

const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/** Field problems; empty array = valid. */
export function validateReport(r: Partial<MoodReportInput> | null | undefined): string[] {
  const p: string[] = [];
  if (!r || typeof r !== "object") return ["body"];
  if (r.attested !== true) p.push("attested");
  if (typeof r.subject_type !== "string" || !(SUBJECT_TYPES as readonly string[]).includes(r.subject_type)) p.push("subject_type");
  if (typeof r.subject_key !== "string" || !SUBJECT_KEY_PATTERN.test(r.subject_key)) p.push("subject_key");
  if (typeof r.dose !== "string" || !r.dose.trim() || r.dose.length > 80) p.push("dose");
  if (!int(r.duration_days, 1, 3650)) p.push("duration_days");
  if (typeof r.age_band !== "string" || !(AGE_BANDS as readonly string[]).includes(r.age_band)) p.push("age_band");
  if (typeof r.sex !== "string" || !(SEX_OPTIONS as readonly string[]).includes(r.sex)) p.push("sex");
  const s = r.scores as Record<string, unknown> | undefined;
  if (!s || typeof s !== "object") p.push("scores");
  else for (const m of MOODS) if (!int(s[m], 0, 5)) p.push(`scores.${m}`);
  if (r.onset_days != null && !int(r.onset_days, 0, 3650)) p.push("onset_days");
  if (r.stopped_early != null && typeof r.stopped_early !== "boolean") p.push("stopped_early");
  if (r.free_text != null && (typeof r.free_text !== "string" || r.free_text.length > MAX_FREE_TEXT)) p.push("free_text");
  if (r.product_ref != null && (typeof r.product_ref !== "string" || r.product_ref.length > 64)) p.push("product_ref");
  return p;
}

/** Data minimisation: drop e-mail addresses, phone numbers and URLs from free text before storing it. */
export function redactFreeText(text: string | null | undefined): string {
  return String(text || "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[removed]")
    .replace(/https?:\/\/\S+/gi, "[removed]")
    .replace(/\+?[0-9\u0660-\u0669\u06F0-\u06F9](?:[\s-]?[0-9\u0660-\u0669\u06F0-\u06F9]){7,14}/g, "[removed]")
    .slice(0, MAX_FREE_TEXT)
    .trim();
}

/** Arabic-insensitive matching: strip tashkeel/tatweel, unify hamza forms, alef maqsura and taa marbuta. */
export function normalizeForMatch(text: string): string {
  return String(text || "")
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه");
}

// English + Egyptian/MSA Arabic, matched on normalizeForMatch(text). Deliberately broad: a false positive
// only means a human reads it sooner.
const SELF_HARM = [
  /suicid/i,
  /kill(ing)?\s+my\s?self/i,
  /end(ing)?\s+(it\s+all|my\s+life)/i,
  /self[\s-]?harm/i,
  /hurt(ing)?\s+my\s?self/i,
  /(want|wanted|wish)\s+(to\s+)?(die|be\s+dead)/i,
  /no\s+reason\s+to\s+live/i,
  /انتحا?ر|انتحر|ينتحر|هنتحر/,
  /(اقتل|قتل|هقتل)\s*نفسي/,
  /(انهي|هنهي)\s*حياتي/,
  /(اذي|اوذي|يوذي|هوذي|اذيت|ايذا|ايذاء|اذيه)\s*(ل)?نفسي/,
  /(عايز|عاوز|عايزه|عاوزه|اريد|نفسي|بتمني|اتمني)\s*(ا|ان\s*ا)?موت/,
  /موت\s*نفسي/,
  /مش\s*(عايز|عاوز)ه?\s*اعيش/,
];
const DOSE_ADVICE = [
  /\b(increase|decrease|double|halve|reduce|lower|raise|up|cut)\s+(the\s+|your\s+)?(dose|dosage)\b/i,
  /\b(stop|quit)\s+taking\b/i,
  /\btake\s+\d+(\.\d+)?\s*(mg|mcg|tablets?|pills?)\b/i,
  /\bskip\s+(a\s+|the\s+)?(dose|pill)/i,
  /(زود|زيد|قلل|خفض|ضاعف|نزل)\s*(ال)?جرع/,
  /(بطل|اوقف|وقف)\s*(ال)?(دوا|علاج)/,
];

export type ReportFlag = "all_max" | "research_divergence" | "dose_advice" | "self_harm";

export type FlagResult = { flags: ReportFlag[]; priority: "normal" | "high" | "urgent"; show_crisis_resources: boolean };

/**
 * Moderation flags. EVERY report waits for review anyway; flags only order the queue.
 * researchScores: research 0–5 per mood where known (null/undefined = no research).
 */
export function flagReport(r: Pick<MoodReportInput, "scores" | "free_text">, researchScores: Partial<Record<Mood, number | null>> = {}): FlagResult {
  const flags: ReportFlag[] = [];
  if (MOODS.every((m) => r.scores?.[m] === 5)) flags.push("all_max");
  if (MOODS.some((m) => typeof researchScores[m] === "number" && Math.abs((r.scores?.[m] ?? 0) - (researchScores[m] as number)) > 3)) flags.push("research_divergence");
  const text = normalizeForMatch(r.free_text || "");
  if (DOSE_ADVICE.some((re) => re.test(text))) flags.push("dose_advice");
  const selfHarm = SELF_HARM.some((re) => re.test(text));
  if (selfHarm) flags.push("self_harm");
  const priority = selfHarm ? "urgent" : flags.length ? "high" : "normal";
  return { flags, priority, show_crisis_resources: selfHarm };
}

/** Deterministic row id for (user, subject, 30-day bucket): concurrent duplicate submits collide server-side. */
export function reportBucket(now: Date): number {
  return Math.floor(now.getTime() / (REPORT_WINDOW_DAYS * 86_400_000));
}

/**
 * Row read access: reviewers only (Management team + admin label). No public read and no client writes.
 * The owner sees their own reports through the function's `my_reports` action, which returns only
 * reporter-safe fields (never flags, priority, reviewer id or review notes).
 */
export function reportPermissions(_ownerId: string, reviewerTeamId: string): string[] {
  return reviewerPermissions(reviewerTeamId);
}

export function reviewerPermissions(reviewerTeamId: string): string[] {
  return [`read("team:${reviewerTeamId}")`, `read("label:admin")`];
}

/** Fields a reporter may see about their own report. */
export const REPORTER_SAFE_FIELDS = ["$id", "$createdAt", "subject_type", "subject_key", "dose", "duration_days", "status"] as const;

/**
 * Crisis resources shown to a reporter whose text mentions self-harm. Numbers checked 2026-11-28 against
 * UNHCR Egypt and TherapyRoute (source-checked Aug 2026): 16328 = General Secretariat of Mental Health
 * and Addiction Treatment (MoHP), 24h; 123 ambulance; 122 police.
 */
export const CRISIS_RESOURCES = [
  { id: "eg_mental_health", en: "Egypt mental health hotline (Ministry of Health, 24h)", ar: "الخط الساخن للصحة النفسية (وزارة الصحة، ٢٤ ساعة)", phone: "16328" },
  { id: "eg_ambulance", en: "Egypt ambulance (emergency)", ar: "الإسعاف (طوارئ)", phone: "123" },
  { id: "eg_police", en: "Egypt police (emergency)", ar: "شرطة النجدة (طوارئ)", phone: "122" },
  { id: "intl", en: "Outside Egypt: find a free local helpline", ar: "خارج مصر: ابحث عن خط مساعدة مجاني في بلدك", url: "https://findahelpline.com" },
] as const;
