/**
 * Demand evidence for a medicine page: how strongly Google's own query completion, for
 * Egypt, associates the brand's prefix with the brand itself.
 *
 * This is real query data, not a guess. Google returns the completions it has seen people
 * use for that prefix in that locale. For "اوجم" every completion is Augmentin; for "كريس"
 * none of them is Crestor. Counting how many of the ten completions belong to the brand
 * gives a popularity score that separates a medicine people type from one they do not.
 *
 * Two limits, stated plainly: it is a lower bound (a brand can be popular and still lose a
 * short prefix to unrelated words), and it says nothing about volume, only about ranking
 * among the words that share a prefix. So demand only orders the queue; the quality bar is
 * what decides whether a page may exist at all.
 */

const SUGGEST_URL = "https://suggestqueries.google.com/complete/search";
const ARABIC_MARKS = /[\u064B-\u0652\u0670\u0640]/g;

export function normalizeArabic(value) {
  return String(value ?? "")
    .replace(ARABIC_MARKS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function normalizeLatin(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** The Arabic brand word a user would type, without the definite article. */
export function arabicBrandToken(row) {
  const words = String(row?.name_ar ?? "")
    .replace(ARABIC_MARKS, "")
    .split(/\s+/)
    .map((word) => word.replace(/^[^\u0600-\u06FF]+|[^\u0600-\u06FF]+$/g, ""))
    .filter((word) => /[\u0600-\u06FF]{2,}/.test(word));
  return (words[0] ?? "").replace(/^ال/, "");
}

export async function googleSuggest(term, { hl = "en", gl = "eg", timeoutMs = 8000 } = {}) {
  const url = `${SUGGEST_URL}?client=firefox&gl=${gl}&hl=${hl}&q=${encodeURIComponent(term)}`;
  try {
    const response = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; MedSHubPages/1.0)" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const body = await response.json();
    return Array.isArray(body?.[1]) ? body[1].map(String) : null;
  } catch {
    return null;
  }
}

/** How many of the completions belong to this brand, and where the first one sits. */
function scoreSuggestions(suggestions, token, normalize) {
  if (!suggestions || !token) return { hits: 0, position: null };
  let hits = 0;
  let position = null;
  suggestions.forEach((value, index) => {
    if (normalize(value).startsWith(token)) {
      hits += 1;
      if (position == null) position = index + 1;
    }
  });
  return { hits, position };
}

/**
 * Try the brand's prefixes from short to long and stop at the first one that returns the
 * brand at all. A brand that shows up after three letters is a brand people type; one that
 * only shows up after five is rarer. The length is kept so ranking can use it.
 */
async function adaptiveDemand(token, lengths, hl, normalize, suggest) {
  if (!token) return { hits: 0, position: null, prefixLength: null, query: null };
  for (const length of lengths) {
    if (token.length <= length) continue; // a prefix must be shorter than the brand itself
    const query = token.slice(0, length);
    const suggestions = await suggest(query, { hl });
    const scored = scoreSuggestions(suggestions, token, normalize);
    if (scored.hits > 0) return { ...scored, prefixLength: length, query };
  }
  return { hits: 0, position: null, prefixLength: null, query: null };
}

/** English-side demand: four to six letters of the brand. */
export async function latinDemand(brand, { suggest = googleSuggest } = {}) {
  const token = normalizeLatin(brand);
  // Four letters or fewer is a word, not a brand: every completion that starts with the
  // letters counts, so "ALL" or "ZINC" would score full marks without being a brand.
  if (token.length < 5) return { hits: 0, position: null, prefixLength: null, query: null };
  return adaptiveDemand(token, [4, 5, 6], "en", normalizeLatin, suggest);
}

/** Arabic-side demand: three to five letters of the Arabic brand word. */
export async function arabicDemand(row, { suggest = googleSuggest } = {}) {
  const token = normalizeArabic(arabicBrandToken(row));
  if (token.length < 4) return { hits: 0, position: null, prefixLength: null, query: null };
  return adaptiveDemand(token, [3, 4, 5], "ar", normalizeArabic, suggest);
}

/** Run `tasks` with bounded concurrency. */
export async function mapConcurrent(items, limit, worker) {
  const results = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}
