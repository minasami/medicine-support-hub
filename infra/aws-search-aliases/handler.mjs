// Search-alias API (Lambda, code only, NOT deployed). Routes:
//   POST /search-aliases/suggestions   {q, canonicalId, anon}       public, rate-limited → pending_review
//   POST /search-aliases/signals       {q, canonicalId, resultsTotal, clickRank, anon}   public, rate-limited
//   GET  /search-aliases/approved                                   public (approved + auto_approved)
//   GET  /search-aliases/queue?status=…                             reviewer (pharmacist/admin) only
//   GET  /search-aliases/{id}/history                               reviewer only
//   POST /search-aliases/{id}/review   {decision: approved|rejected|revert, targets?, note?}   reviewer only
// Dependencies are injected (db.query(sql, params), verifyReviewer(jwt, event) → {id} | null, salt()) so the logic
// is unit-tested without AWS. Reviewer auth must use a VERIFIED JWT (PR #283 decision D3), never a client claim.
import { createHash, randomUUID } from 'node:crypto';

/** Reviewer identity set by the HTTP API Lambda authorizer (lambda/authorizer.mjs); never from a client header. */
export const reviewerFromEvent = (ev) => {
  const id = ev?.requestContext?.authorizer?.lambda?.reviewerId;
  return typeof id === 'string' && id ? { id } : null;
};
export const LIMITS = { suggest: 5, signal: 20 };
const STATUSES = new Set(['pending_review', 'approved', 'auto_approved', 'demoted', 'rejected']);
const RX = /(روشته|روشتة|وصفه|وصفة|prescription|\brx\b|دكتور|doctor|مريض|patient)/iu;

export function cleanQuery(raw) {
  const s = String(raw ?? '');
  if (/@|https?:|www\./i.test(s)) return null;
  const q = s.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640\u200c-\u200f\u202a-\u202e]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ؤئء]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
  if (q.length < 3 || q.length > 48 || /\d{6,}/.test(q.replace(/\s/g, '')) || q.split(' ').length > 4 || RX.test(q)) return null;
  return q;
}
const anonHash = (anon, salt) => createHash('sha256').update(`${String(anon).slice(0, 64)}|${salt}`).digest('hex');
const json = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function limited(db, hash, kind) {
  const { rows } = await db.query(
    `INSERT INTO search.rate_limits (anon_hash, day, kind, n) VALUES ($1, current_date, $2, 1)
     ON CONFLICT (anon_hash, day, kind) DO UPDATE SET n = search.rate_limits.n + 1 RETURNING n`, [hash, kind]);
  return rows[0].n > LIMITS[kind];
}

export function makeHandler({ db, verifyReviewer, salt, enabled = process.env.SEARCH_ALIASES_ENABLED === 'true' }) {
  return async (ev) => {
    if (!enabled) return json(404, { error: 'disabled' });
    const method = ev.requestContext?.http?.method || ev.httpMethod;
    const path = (ev.rawPath || ev.path || '').replace(/\/+$/, '');
    let body = {};
    try { body = ev.body ? JSON.parse(ev.body) : {}; } catch { return json(400, { error: 'bad json' }); }

    if (method === 'POST' && (path.endsWith('/suggestions') || path.endsWith('/signals'))) {
      const kind = path.endsWith('/suggestions') ? 'suggest' : 'signal';
      const q = cleanQuery(body.q);
      const id = Number(body.canonicalId);
      if (!q || !Number.isSafeInteger(id) || id <= 0 || !body.anon) return json(400, { error: 'invalid' });
      const hash = anonHash(body.anon, await salt());
      if (await limited(db, hash, kind)) return json(429, { error: 'rate limited' });
      if (kind === 'signal') {
        await db.query(`INSERT INTO search.click_signals (q, canonical_id, results_total, click_rank, anon_hash) VALUES ($1,$2,$3,$4,$5)`,
          [q, id, Math.max(0, Number(body.resultsTotal) || 0), body.clickRank == null ? null : Number(body.clickRank), hash]);
        return json(202, { ok: true });
      }
      const aliasId = `sug-${randomUUID()}`;
      // Target is stored as the product id; the nightly job resolves it to a brand prefix before review.
      await db.query(`INSERT INTO search.aliases (id, kind, aliases, targets, source) VALUES ($1,'typo',$2,$3,'user_suggestion')
        ON CONFLICT (kind, aliases, targets) DO NOTHING`, [aliasId, [q], [`#${id}`]]);
      await db.query(`INSERT INTO search.alias_audit (alias_id, action, actor, reason) SELECT $1,'suggested','anonymous','user suggestion'
        WHERE EXISTS (SELECT 1 FROM search.aliases WHERE id = $1)`, [aliasId]);
      return json(202, { ok: true });
    }
    if (method === 'GET' && path.endsWith('/approved')) {
      const { rows } = await db.query(`SELECT id, kind, aliases, targets, status FROM search.aliases WHERE status IN ('approved','auto_approved')`);
      return json(200, { version: 1, entries: rows });
    }
    // Everything below is reviewer-only.
    const jwt = String(ev.headers?.authorization || ev.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
    const reviewer = jwt ? await verifyReviewer(jwt, ev) : null;
    if (!reviewer) return json(403, { error: 'pharmacist or admin only' });
    if (method === 'GET' && path.endsWith('/queue')) {
      const status = ev.queryStringParameters?.status || 'pending_review';
      if (!STATUSES.has(status)) return json(400, { error: 'bad status' });
      const { rows } = await db.query(`SELECT id, kind, aliases, targets, status, source, note, reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt"
        FROM search.aliases WHERE status = $1 ORDER BY created_at LIMIT 200`, [status]);
      return json(200, { entries: rows });
    }
    const m = path.match(/\/search-aliases\/([^/]+)\/(review|history)$/);
    if (m && method === 'GET' && m[2] === 'history') {
      const { rows } = await db.query(`SELECT alias_id AS "aliasId", action, actor, at, reason FROM search.alias_audit WHERE alias_id = $1 ORDER BY at`, [decodeURIComponent(m[1])]);
      return json(200, { events: rows });
    }
    if (m && method === 'POST' && m[2] === 'review') {
      const decision = body.decision;
      const next = decision === 'approved' ? 'approved' : decision === 'rejected' ? 'rejected' : decision === 'revert' ? 'pending_review' : null;
      if (!next) return json(400, { error: 'bad decision' });
      const targets = Array.isArray(body.targets) ? body.targets.map(String).filter(Boolean).slice(0, 8) : null;
      const id = decodeURIComponent(m[1]);
      const { rowCount } = await db.query(`UPDATE search.aliases SET status = $2, reviewed_by = $3, reviewed_at = now(),
        targets = COALESCE($4, targets), note = COALESCE($5, note) WHERE id = $1`, [id, next, reviewer.id, targets, body.note ?? null]);
      if (!rowCount) return json(404, { error: 'not found' });
      await db.query(`INSERT INTO search.alias_audit (alias_id, action, actor, reason) VALUES ($1,$2,$3,$4)`,
        [id, decision === 'revert' ? 'reverted' : next, reviewer.id, 'reviewer decision']);
      return json(200, { ok: true });
    }
    return json(404, { error: 'not found' });
  };
}
