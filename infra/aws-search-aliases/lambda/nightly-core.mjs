// Pure planning logic of the nightly alias job (no I/O, unit-tested). The runner (nightly.mjs) loads rows,
// calls planNightly, and writes the plan in one transaction.
import { createHash } from 'node:crypto';
import { aggregateSignals } from '../../../apps/web/src/lib/search-aliases/signals.ts';
import { aliasGenerics, decidePromotion, decideDemotion } from '../../../apps/web/src/lib/search-aliases/auto-approve.ts';
import { normalizeSearchKey } from '../../../apps/web/src/lib/arabic-normalize.ts';

const brandOf = (p) => String(p?.name_en || '').trim().split(/\s+/)[0]?.toUpperCase() || null;
const idFor = (kind, q, brand) => `sig-${createHash('sha1').update(`${kind}|${q}|${brand}`).digest('hex').slice(0, 16)}`;
const dayMs = 86400000;

/**
 * @param {{ signals: {day:string,q:string,canonical_id:number,results_total:number,click_rank:number|null,anon_hash:string}[],
 *   catalog: {canonical_id:number,name_en?:string,name_ar?:string,scientific_name?:string}[],
 *   aliases: import('../../../apps/web/src/lib/search-aliases/types.ts').SearchAlias[],
 *   stats: {alias_id:string,day:string,distinct_users:number,impressions:number,confirms:number,bounces:number,reports:number}[],
 *   config: any, autoApprove: boolean, now?: Date }} input
 */
export function planNightly({ signals, catalog, aliases, stats, config, autoApprove, now = new Date() }) {
  const byId = new Map(catalog.map(p => [Number(p.canonical_id), p]));
  const plan = { inserts: [], targetFixes: [], stats: [], updates: [], audits: [] };
  const all = aliases.map(a => ({ ...a }));

  // 1) User suggestions store the product as "#<canonical_id>": resolve to the brand prefix the ranking uses.
  for (const a of all) {
    if (!a.targets.some(t => t.startsWith('#'))) continue;
    const t = [...new Set(a.targets.map(t => t.startsWith('#') ? brandOf(byId.get(Number(t.slice(1)))) : t).filter(Boolean))];
    if (!t.length) continue;
    a.targets = t; plan.targetFixes.push({ id: a.id, targets: t });
  }

  // 2) Implicit signals → candidates (thresholds + anti-abuse in aggregateSignals), new ones enter the queue.
  const sig = signals.map(s => ({ q: s.q, canonicalId: Number(s.canonical_id), resultsTotal: s.results_total, clickRank: s.click_rank, anon: s.anon_hash, day: s.day }));
  for (const c of aggregateSignals(sig, config.signals)) {
    const brand = brandOf(byId.get(c.canonicalId));
    if (!brand || normalizeSearchKey(c.q) === normalizeSearchKey(brand)) continue;
    const kind = aliasGenerics(c.q, catalog).length ? 'generic_to_brand' : 'typo';
    if (all.some(a => a.aliases.includes(c.q) && a.targets.includes(brand))) continue;
    const entry = { id: idFor(kind, c.q, brand), kind, aliases: [c.q], targets: [brand], status: 'pending_review', source: 'implicit_signal',
      evidence: { distinctUsers: c.distinctUsers, events: c.events } };
    all.push(entry); plan.inserts.push(entry);
    plan.audits.push({ aliasId: entry.id, action: 'suggested', actor: 'system', reason: `implicit signal: ${c.distinctUsers} distinct users, share ${c.share.toFixed(2)}` });
  }

  // 3) Daily stats per alias from the raw window (one vote per anon per day; anon ids rotate daily by design).
  const fresh = new Map();
  const days = new Map();
  for (const s of sig) { const k = `${s.day}|${s.q}`; const m = days.get(k) || new Map(); const set = m.get(s.anon) || new Set();
    set.add(brandOf(byId.get(s.canonicalId))); m.set(s.anon, set); days.set(k, m); }
  for (const a of all) for (const q of a.aliases) for (const [k, anons] of days) {
    const [day, dq] = k.split('|'); if (dq !== q) continue;
    let confirms = 0, bounces = 0;
    for (const brands of anons.values()) { const hit = a.targets.some(t => brands.has(t)); if (hit) confirms++; else bounces++; }
    const key = `${a.id}|${day}`; const prev = fresh.get(key) || { alias_id: a.id, day, distinct_users: 0, impressions: 0, confirms: 0, bounces: 0, reports: 0 };
    prev.impressions += anons.size; prev.confirms += confirms; prev.bounces += bounces; prev.distinct_users += confirms;
    fresh.set(key, prev);
  }
  plan.stats = [...fresh.values()];

  // 4) Auto-approve / auto-demote (only when SEARCH_ALIAS_AUTO_APPROVE=true). Both gates must pass to promote.
  const merged = new Map(stats.map(r => [`${r.alias_id}|${r.day}`, r])); for (const [k, r] of fresh) merged.set(k, r);
  const window = (id, wd) => {
    const from = now.getTime() - wd * dayMs; const rows = [...merged.values()].filter(r => r.alias_id === id && Date.parse(r.day) >= from);
    const sum = (f) => rows.reduce((n, r) => n + Number(r[f] || 0), 0); const ds = rows.map(r => r.day).sort();
    return { distinctUsers: sum('distinct_users'), impressions: sum('impressions'), confirms: sum('confirms'), bounces: sum('bounces'), reports: sum('reports'),
      firstSeen: ds[0] ? `${ds[0]}T00:00:00Z` : '', lastSeen: ds.at(-1) ? `${ds.at(-1)}T23:59:59Z` : '' };
  };
  if (autoApprove) for (const a of all) {
    if (a.targets.some(t => t.startsWith('#'))) continue;
    const r = a.status === 'pending_review' && a.source !== 'seed'
      ? decidePromotion(a, window(a.id, config.promote.windowDays), catalog, config.promote, now)
      : decideDemotion(a, window(a.id, config.demote.windowDays), config.demote, now);
    if (!r.event) continue;
    plan.updates.push({ id: a.id, status: r.entry.status, reviewedBy: 'system' });
    plan.audits.push({ aliasId: a.id, action: r.event.action, actor: 'system', reason: r.event.reason });
  }
  return plan;
}
