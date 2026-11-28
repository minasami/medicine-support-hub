/**
 * Pure helpers for the label dry-run: find psychiatric (mood) terms and food-interaction mentions in
 * openFDA / DailyMed label text. NEVER produces a score. A frequency band is only kept when the label
 * text states it explicitly next to the term; flattened tables are passed to the reviewer as raw text.
 */
export const MOOD_TERMS = {
  anxiety: ["anxiety", "nervousness", "agitation", "restlessness", "panic"],
  low_mood: ["depression", "depressed mood", "dysphoria", "suicidal ideation", "suicidal thoughts"],
  irritability: ["irritability", "aggression", "hostility", "mood swings", "emotional lability", "anger"],
  sleep_disruption: ["insomnia", "sleep disturbance", "sleep disorder", "abnormal dreams", "nightmares"],
  euphoria: ["euphoria", "euphoric mood", "elation", "mania", "hypomania"],
};

/** Foods / food ingredients whose label-documented interactions can matter for mood, sleep or safety. */
export const FOOD_TERMS = {
  tyramine: ["tyramine"],
  caffeine: ["caffeine", "coffee"],
  grapefruit: ["grapefruit"],
  alcohol: ["alcohol", "ethanol", "alcoholic beverages"],
};
/** subject_type per food key; must match apps/web/src/lib/mood-indicator/foods.ts (checked in tests). */
export const FOOD_TERM_TYPES = { tyramine: "food_ingredient", caffeine: "food_ingredient", grapefruit: "food", alcohol: "food_ingredient" };

export const LABEL_SECTIONS = ["boxed_warning", "warnings_and_cautions", "warnings", "precautions", "adverse_reactions", "drug_interactions", "information_for_patients", "spl_medguide"];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** CIOMS band from an explicit percentage. */
export function bandFromPercent(p) {
  if (!Number.isFinite(p) || p <= 0 || p > 100) return "not_stated";
  if (p >= 10) return "very_common";
  if (p >= 1) return "common";
  if (p >= 0.1) return "uncommon";
  if (p >= 0.01) return "rare";
  return "very_rare";
}

/**
 * Explicit band near the term only: "insomnia (12%)", or the LAST band heading before the term in the same
 * clause list ("Common: nausea; rare: insomnia" → rare). Anything else is "not_stated".
 */
export function explicitBand(sentence, term) {
  const t = esc(term);
  const pct = sentence.match(new RegExp(`\\b${t}\\b\\s*\\((\\d+(?:\\.\\d+)?)\\s*%\\)`, "i"));
  if (pct) return { band: bandFromPercent(Number(pct[1])), basis: pct[0] };
  const idx = sentence.search(new RegExp(`\\b${t}\\b`, "i"));
  if (idx < 0) return { band: "not_stated", basis: null };
  const before = sentence.slice(0, idx);
  const heads = [...before.matchAll(/\b(very common|common|uncommon|very rare|rare|frequency not known|not known)\b\s*(\([^)]{0,30}\))?\s*:/gi)];
  const last = heads.at(-1);
  if (!last) return { band: "not_stated", basis: null };
  const name = last[1].toLowerCase();
  if (name.includes("not known")) return { band: "not_stated", basis: last[0] };
  return { band: name.replace(" ", "_"), basis: last[0] };
}

function sentencesWith(text, term) {
  const re = new RegExp(`\\b${esc(term)}\\b`, "i");
  return String(text || "")
    .split(/(?<=\.)\s+(?=[A-Z])|(?<=;)\s+/)
    .filter((s) => re.test(s))
    .map((s) => (s.length > 400 ? s.slice(Math.max(0, s.search(re) - 150)).slice(0, 400) : s).trim());
}

export function dailymedUrl(setId) {
  return /^[0-9a-f-]{36}$/i.test(String(setId || "")) ? `https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=${setId}` : null;
}

/** Candidates for one label. Every candidate is unreviewed (reviewed_by: null) and carries no effect_score. */
export function extractCandidates(label, subjectKey) {
  const url = dailymedUrl(label.set_id);
  if (!url) return { mood: [], food: [] };
  const mood = [];
  const food = [];
  for (const section of LABEL_SECTIONS) {
    const text = Array.isArray(label[section]) ? label[section].join(" ") : label[section];
    if (!text) continue;
    for (const [m, terms] of Object.entries(MOOD_TERMS)) {
      for (const term of terms) {
        const hits = sentencesWith(text, term);
        if (!hits.length) continue;
        const { band, basis } = explicitBand(hits[0], term);
        mood.push({
          subject_type: "medicine_ingredient", subject_key: subjectKey, mood: m, source_type: "dailymed", citation_url: url,
          title: `${label.openfda?.brand_name?.[0] || subjectKey} label — ${section.replace(/_/g, " ")}`,
          term, section, quote: hits[0], frequency_band: band, frequency_basis: basis,
          effect_score: null, reviewed_by: null, needs_review: true,
          ...(band === "not_stated" && section === "adverse_reactions" ? { review_hint: "Frequency may be in a flattened table; read the label table before setting a band." } : {}),
        });
        break; // one candidate per mood per section is enough for review
      }
    }
    for (const [f, terms] of Object.entries(FOOD_TERMS)) {
      for (const term of terms) {
        const hits = sentencesWith(text, term);
        if (!hits.length) continue;
        food.push({
          subject_type: FOOD_TERM_TYPES[f], subject_key: f, interaction_with: subjectKey, source_type: "dailymed", citation_url: url,
          title: `${label.openfda?.brand_name?.[0] || subjectKey} label — ${section.replace(/_/g, " ")}`, section, term, quote: hits[0], mood_relevance: "needs_review", reviewed_by: null, needs_review: true,
        });
        break;
      }
    }
  }
  return { mood, food };
}

/** Top ingredient keys from the LOCAL static catalog (no Appwrite reads). */
export function topIngredients(medicines, keyFn, n = 100) {
  const counts = new Map();
  for (const m of medicines) for (const k of keyFn(m.scientific_name)) counts.set(k, (counts.get(k) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([key, products]) => ({ key, products }));
}
