// Pre-fix local-catalog search path (medicines-appwrite-page.ts staticPage from #247), kept only for benchmarking.
import { expandSearchQuery, EXPAND_MAX } from "../../apps/web/src/lib/expand-search-query";
import { fuzzyMatchScore, isStrongFuzzyMatch, normalizeFuzzy } from "../../apps/web/src/lib/fuzzy-search";
import { rankMedicineResults } from "../../apps/web/src/lib/rank-medicine-results";
import { catalogRowToListItem } from "../../apps/web/src/lib/catalog-search-core";

const SEARCH_STOP = new Set(["mg", "ml", "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "and", "or", "the", "of", "for", "with", "by", "co", "company", "pharma", "pharmaceuticals", "egypt", "from"]);
const splitSearchTokens = (term: string) => term.toLowerCase().split(/[^\p{L}\p{N}]+/u).map(t => t.trim()).filter(t => t.length >= 2 && !SEARCH_STOP.has(t));
function tokenMatchesHay(hay: string, token: string) {
  const t = token.toLowerCase();
  if (t.length <= 3) return hay.split(/[^\p{L}\p{N}]+/u).filter(Boolean).some(p => p === t || p.startsWith(t));
  return hay.includes(t);
}
function matchesTerm(m: any, term: string) {
  const fields = [m.name_en, m.name_ar, m.scientific_name, m.manufacturer, m.barcode].filter(Boolean) as string[];
  const hay = fields.map(f => normalizeFuzzy(f)).join(" ");
  const qn = normalizeFuzzy(term);
  const tokens = splitSearchTokens(term);
  if (tokens.length >= 2 && tokens.filter(t => tokenMatchesHay(hay, normalizeFuzzy(t) || t)).length === tokens.length) return true;
  if (qn && hay.includes(qn)) return true;
  for (const f of fields) if (isStrongFuzzyMatch(term, f) || fuzzyMatchScore(term, f) >= 0.78) return true;
  return false;
}
export function legacyStaticPage(rows: any[], term: string, limit: number) {
  const list = rows.map(row => catalogRowToListItem(row));
  const variants = term ? expandSearchQuery(term, EXPAND_MAX) : [];
  let filtered = term ? list.filter(m => variants.some(q => matchesTerm(m, q))) : list;
  filtered = [...filtered].sort((a: any, b: any) => Number(b.search_score || 0) - Number(a.search_score || 0) || a.canonical_id - b.canonical_id);
  if (term) filtered = rankMedicineResults(filtered, term);
  return { items: filtered.slice(0, limit), total: filtered.length };
}
