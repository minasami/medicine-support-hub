// Nightly alias job (EventBridge, in the VPC). Does nothing unless SEARCH_ALIASES_ENABLED=true.
// Auto-approve/demote only when SEARCH_ALIAS_AUTO_APPROVE=true; candidates and stats are still collected otherwise.
import { pool } from './db.mjs';
import { planNightly } from './nightly-core.mjs';
import config from '../../../apps/web/src/data/search-aliases.config.json' with { type: 'json' };

export const handler = async () => {
  if (process.env.SEARCH_ALIASES_ENABLED !== 'true') return { skipped: 'disabled' };
  const autoApprove = process.env.SEARCH_ALIAS_AUTO_APPROVE === 'true';
  const c = await pool.connect();
  try {
    const signals = (await c.query(`SELECT day::text AS day, q, canonical_id, results_total, click_rank, anon_hash FROM search.click_signals WHERE day >= current_date - 7`)).rows;
    const catalog = (await c.query(`SELECT (doc->>'canonical_id')::bigint AS canonical_id, doc->>'name_en' AS name_en, doc->>'name_ar' AS name_ar, doc->>'scientific_name' AS scientific_name
      FROM catalog.medicines WHERE doc ? 'canonical_id'`)).rows;
    const aliases = (await c.query(`SELECT id, kind, aliases, targets, status, source FROM search.aliases WHERE status <> 'rejected'`)).rows;
    const wd = Math.max(config.promote.windowDays, config.demote.windowDays);
    const stats = (await c.query(`SELECT alias_id, day::text AS day, distinct_users, impressions, confirms, bounces, reports FROM search.alias_stats_daily WHERE day >= current_date - $1::int`, [wd])).rows;
    const plan = planNightly({ signals, catalog, aliases, stats, config, autoApprove });
    await c.query('BEGIN');
    for (const f of plan.targetFixes) await c.query(`UPDATE search.aliases SET targets = $2 WHERE id = $1`, [f.id, f.targets]);
    for (const e of plan.inserts) await c.query(`INSERT INTO search.aliases (id, kind, aliases, targets, source) VALUES ($1,$2,$3,$4,'implicit_signal') ON CONFLICT DO NOTHING`, [e.id, e.kind, e.aliases, e.targets]);
    for (const s of plan.stats) await c.query(`INSERT INTO search.alias_stats_daily (alias_id, day, distinct_users, impressions, confirms, bounces, reports) VALUES ($1,$2,$3,$4,$5,$6,0)
      ON CONFLICT (alias_id, day) DO UPDATE SET distinct_users = EXCLUDED.distinct_users, impressions = EXCLUDED.impressions, confirms = EXCLUDED.confirms, bounces = EXCLUDED.bounces`,
      [s.alias_id, s.day, s.distinct_users, s.impressions, s.confirms, s.bounces]);
    for (const u of plan.updates) await c.query(`UPDATE search.aliases SET status = $2, reviewed_by = 'system', reviewed_at = now() WHERE id = $1 AND status IN ('pending_review','auto_approved')`, [u.id, u.status]);
    for (const a of plan.audits) await c.query(`INSERT INTO search.alias_audit (alias_id, action, actor, reason) SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM search.aliases WHERE id = $1)`, [a.aliasId, a.action, a.actor, a.reason]);
    await c.query(`DELETE FROM search.click_signals WHERE day < current_date - 7`);
    await c.query(`DELETE FROM search.rate_limits WHERE day < current_date - 1`);
    await c.query(`DELETE FROM search.daily_salt WHERE day < current_date`);
    await c.query('COMMIT');
    const out = { autoApprove, signals: signals.length, inserted: plan.inserts.length, stats: plan.stats.length, decisions: plan.updates.length };
    console.log(JSON.stringify(out)); return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
};
