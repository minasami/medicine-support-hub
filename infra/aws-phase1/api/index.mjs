// Read-only, Appwrite-compatible catalog API (subset of GET /v1/databases/{db}/collections/{col}/documents[/{id}]).
// Mirrors Appwrite semantics used by apps/web: equal/notEqual/<,>/between/isNull/startsWith/endsWith/contains/search/or/and,
// orderAsc/orderDesc, limit/offset/cursorAfter/cursorBefore, select; total capped at 5000 like Appwrite Cloud.
import pg from 'pg'; import { Signer } from '@aws-sdk/rds-signer'; import { promises as dnsP } from 'node:dns';
const DB_ID = 'medicine_support_hub';
const TABLES = new Set(['medicines','company_profiles','company_portfolios','medicine_facets','pharmacy_inventory_items','manufacturer_stock_batches','manufacturer_stock_lots','platform_taxonomy','catalog_quality_flags','pair_interest']);
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
// IAM auth tokens are valid for 15 min; sign once per ~10 min instead of on every new connection.
let tok = null, tokAt = 0;
const token = async () => { if (!tok || Date.now() - tokAt > 600000) { tok = await signer.getAuthToken(); tokAt = Date.now(); } return tok; };
// One connection per execution environment, closed after 60s idle, so warm requests still skip TLS + auth without holding a slot forever.
// Every wait is bounded so a starved database fails the request in seconds instead of holding it for the full 15s API Gateway limit.
const pool = new pg.Pool({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER, password: token, ssl: { rejectUnauthorized: false }, max: 1, idleTimeoutMillis: 60000, keepAlive: true, connectionTimeoutMillis: 9000, query_timeout: 7000, statement_timeout: 6000, options: '-c statement_timeout=6000 -c idle_in_transaction_session_timeout=15000' });
pool.on('error', e => console.error('pg pool error', e.message));
// Connect on first use, not at init: the response cache is consulted first, so a cache hit never opens a Postgres connection.
// A failed attempt is forgotten so the next request retries instead of inheriting a dead promise.
let warm = null;
// Stage timings for the cold connect path: IAM signing, DNS resolution, then TCP/TLS + auth.
// A line is emitted whenever the whole handshake passes 2s, naming the stage that ate the time.
const ready = () => (warm ||= (async () => {
  const t0 = Date.now();
  const tSign = Date.now(); await token(); const signMs = Date.now() - tSign;
  const tDns = Date.now(); let dnsN = -1, dnsErr = null;
  try { dnsN = (await dnsP.lookup(process.env.DB_HOST, { all: true })).length; } catch (e) { dnsErr = String(e.code || e.message); }
  const dnsMs = Date.now() - tDns;
  const tCon = Date.now(); let conErr = null, conMsg = null;
  try { const c = await pool.connect(); c.release(); } catch (e) { conErr = String(e.code || e.message); conMsg = String(e.message || ''); }
  const conMs = Date.now() - tCon;
  const total = Date.now() - t0;
  if (total > 2000 || conErr) console.log(JSON.stringify({ msg: conErr ? 'connectfail' : 'connectstage', total, signMs, dnsMs, conMs, dnsN, dnsErr, conErr }));
  else console.log(JSON.stringify({ msg: 'connect', ms: total }));
  if (conErr) throw Object.assign(new Error(conMsg || conErr), { code: conErr });
})()
  .catch(e => { console.error('warm', e.message); warm = null; throw e; }));
// Appwrite rejects search() on attributes without a fulltext index; mirror that (schema from dump/_tables.json).
const FULLTEXT = { medicines: new Set(['name_en','name_ar','scientific_name','manufacturer','barcode','toll_manufacturer']),
  // AWS-only extension: Appwrite has no fulltext index here and returns 400; the web app's company search relies on it.
  company_profiles: new Set(['display_name']) };
// Narrow generated columns (migrations/002-search-columns.sql): harakat-stripped text for fulltext attrs, float8 for scores.
const SCOL = { medicines: { name_en: 's_name_en', name_ar: 's_name_ar', scientific_name: 's_scientific_name', manufacturer: 's_manufacturer', barcode: 's_barcode', toll_manufacturer: 's_toll_manufacturer' },
  company_profiles: { display_name: 's_display_name' } };
const NCOL = { medicines: { search_score: 's_search_score', completeness_score: 's_completeness_score' } };
const META = { '$id': 'id', '$sequence': 'seq', '$createdAt': 'created_at', '$updatedAt': 'updated_at' };
// InnoDB default full-text stopwords + min token size 3 (Appwrite Cloud runs MariaDB/InnoDB).
const FT_STOP = new Set('a about an are as at be by com de en for from how i in is it la of on or that the this to was what when where who will with und www'.split(' '));
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Arabic letter variants: the same medicine name is written with or without hamza, with ة or ه, with ى or ي.
// A patient typing أوجمنتين must find اوجمنتين, so every variant letter in a query matches all of its forms.
const AR_FORMS = { 'ا': 'اأإآٱ', 'أ': 'اأإآٱ', 'إ': 'اأإآٱ', 'آ': 'اأإآٱ', 'ٱ': 'اأإآٱ', 'ى': 'ىي', 'ي': 'ىي', 'ة': 'ةه', 'ه': 'ةه' };
const arStrip = x => String(x).replace(/[\u064B-\u065F\u0670\u0640]/g, '');   // harakat + tatweel
const arPlain = x => arStrip(x).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
const wordForms = w => { const plain = arPlain(w); return plain && plain !== w ? [w, plain] : [w]; };
// The first real word of a name: catalogue names often start with an RLM mark, a '#', or a bracket, and those
// must not become the "brand" that gets compared.
const firstWord = x => (arPlain(String(x ?? '')).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/)[0] || '');
const err = (code, type, message) => ({ statusCode: code, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, code, type, version: 'aws-phase1' }) });
const ok = body => ({ statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' }, body: JSON.stringify(body) });

function parseQ(raw) {
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error(`Invalid query: ${String(raw).slice(0, 100)}`), { status: 400 }); }
}
function build(queries, col) {
  // One search word becomes one case-insensitive regex across five columns, so a pasted ingredient list turns a
  // single request into hundreds of predicates, the planner stops using the trigram indexes and the statement
  // times out: two production timeouts on 2026-12-19 came from 32-word pastes (141 and 161 predicates each).
  // Eight words covers a real search. Raising this re-opens those timeouts, so change it only with a measured
  // query plan in hand.
  const MAX_SEARCH_WORDS = 8;
  let searchTruncated = false;
  const p = []; const add = v => { p.push(v); return `$${p.length}`; };
  const where = []; const order = []; let limit = 25, offset = 0, cursor = null, cursorDir = 'after', select = null;
  const searches = []; let filtered = false;
  const jv = a => META[a] ? META[a] : `NULLIF(doc->'${a.replace(/'/g, "''")}','null'::jsonb)`;
  const tv = a => META[a] ? `${META[a]}::text` : `(doc->>'${a.replace(/'/g, "''")}')`;
  const cmpVal = (a, v) => META[a] ? (a === '$sequence' ? `${add(String(v))}::bigint` : add(v)) : `to_jsonb(${add(typeof v === 'string' ? v : JSON.stringify(v))}::${typeof v === 'string' ? 'text' : 'jsonb'})`;
  function filter(q) {
    const a = q.attribute, vs = q.values || [];
    switch (q.method) {
      case 'equal': return '(' + vs.map(v => typeof v === 'string' ? `lower(${tv(a)}) = lower(${add(v)})` : `${jv(a)} = ${add(JSON.stringify(v))}::jsonb`).join(' OR ') + ')';
      case 'notEqual': return '(' + vs.map(v => typeof v === 'string' ? `lower(${tv(a)}) IS DISTINCT FROM lower(${add(v)})` : `${jv(a)} IS DISTINCT FROM ${add(JSON.stringify(v))}::jsonb`).join(' AND ') + ')';
      case 'lessThan': return `${jv(a)} < ${cmpVal(a, vs[0])}`;
      case 'lessThanEqual': return `${jv(a)} <= ${cmpVal(a, vs[0])}`;
      case 'greaterThan': return `${jv(a)} > ${cmpVal(a, vs[0])}`;
      case 'greaterThanEqual': return `${jv(a)} >= ${cmpVal(a, vs[0])}`;
      case 'between': return `${jv(a)} BETWEEN ${cmpVal(a, vs[0])} AND ${cmpVal(a, vs[1])}`;
      case 'isNull': return `${jv(a)} IS NULL`;
      case 'isNotNull': return `${jv(a)} IS NOT NULL`;
      case 'startsWith': return `${tv(a)} ILIKE ${add(vs[0].replace(/[\\%_]/g, '\\$&') + '%')}`;
      case 'endsWith': return `${tv(a)} ILIKE ${add('%' + vs[0].replace(/[\\%_]/g, '\\$&'))}`;
      case 'contains': return '(' + vs.map(v => `(CASE WHEN jsonb_typeof(doc->'${a}')='array' THEN doc->'${a}' @> jsonb_build_array(${add(v)}::text) ELSE ${tv(a)} ILIKE ${add('%' + String(v).replace(/[\\%_]/g, '\\$&') + '%')} END)`).join(' OR ') + ')';
      case 'search': {
        searches.push({ attribute: a, value: String(vs[0] ?? '') });
        if (!FULLTEXT[col]?.has(a)) throw Object.assign(new Error(`Searching by attribute "${a}" requires a fulltext index.`), { status: 400 });
        // MariaDB boolean-mode emulation as Appwrite builds it: special chars stripped, words OR'ed, last word prefix-matched.
        const raw = String(vs[0] ?? '');
        const exact = /^".*"$/.test(raw.trim());
        const clean = raw.replace(/[@+\-*)(<>~"]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!clean) return 'false';
        const col_ = x => SCOL[col]?.[x] || `catalog.ft_norm(${tv(x)})`;
        if (exact) return '(' + wordForms(clean).map(f => `${col_(a)} ~* ${add('(^|[^[:alnum:]_])' + reEsc(f) + '($|[^[:alnum:]_])')}`).join(' OR ') + ')';
        // MariaDB utf8mb4 general collation ignores Arabic diacritics (harakat); strip them on both sides.
        const AR_MARKS = /[\u064B-\u065F\u0670\u0640]/g;
        const allWords = clean.replace(AR_MARKS, '').split(' ').filter(Boolean);
        // Cap before any predicate is built: ranking inside the cap is untouched, because the words used are
        // exactly the first words the visitor typed.
        const words = allWords.slice(0, MAX_SEARCH_WORDS);
        if (allWords.length > words.length) searchTruncated = true;
        const conds = words.map((w, i) => {
          const last = i === words.length - 1;
          if (!last && (w.length < 3 || FT_STOP.has(w.toLowerCase()))) return null;
          // InnoDB min token size 3: shorter tokens are never indexed, so a prefix only matches indexed tokens of >= 3 chars.
          const tail = last ? (w.length < 3 ? `[[:alnum:]_]{${3 - w.length}}` : '') : '($|[^[:alnum:]_])';
          // Stopword tokens are not indexed either, so the prefix must not match a token that is itself a stopword.
          const stops = last ? [...FT_STOP].filter(x => x.length >= 3 && x.startsWith(w.toLowerCase())) : [];
          const neg = stops.length ? `(?!(${stops.join('|')})($|[^[:alnum:]_]))` : '';
          // \m (word start) / \M (word end) are equivalent to the bracket forms when the word starts/ends with a word
          // char, and ~10x cheaper for case-insensitive matching (same matches verified on the full table).
          const head = /^[\p{L}\p{N}_]/u.test(w) ? '\\m' : '(^|[^[:alnum:]_])';
          const tl = !last && /[\p{L}\p{N}_]$/u.test(w) ? '\\M' : tail;
          // The word as typed, and its plain form with hamza / ta-marbuta / alef-maqsura folded, so أوجمنتين finds
          // اوجمنتين. Both patterns stay literal, so the trigram indexes still serve them.
          return '(' + wordForms(w).map(f => `${col_(a)} ~* ${add(head + neg + reEsc(f) + tl)}`).join(' OR ') + ')';
        }).filter(Boolean);
        return conds.length ? '(' + conds.join(' OR ') + ')' : 'false';
      }
      case 'or': return '(' + vs.map(x => filter(parseQ(x))).join(' OR ') + ')';
      case 'and': return '(' + vs.map(x => filter(parseQ(x))).join(' AND ') + ')';
      default: throw Object.assign(new Error(`Unsupported query method: ${q.method}`), { status: 400 });
    }
  }
  for (const raw of queries) {
    const q = parseQ(raw);
    switch (q.method) {
      case 'limit': limit = Math.max(0, Math.min(5000, Number(q.values[0]))); break;
      case 'offset': offset = Math.max(0, Number(q.values[0])); break;
      case 'cursorAfter': cursor = String(q.values[0]); cursorDir = 'after'; break;
      case 'cursorBefore': cursor = String(q.values[0]); cursorDir = 'before'; break;
      case 'orderAsc': order.push([q.attribute, 'ASC']); break;
      case 'orderDesc': order.push([q.attribute, 'DESC']); break;
      case 'orderRandom': order.push(['__random', '']); break;
      case 'select': select = q.values; break;
      default: if (q.method !== 'or' && q.method !== 'and') filtered = true; where.push(filter(q));
    }
  }
  // Strings sort like MariaDB utf8mb4_general_ci (case-insensitive, code-point order: ' ' < '&' < '.' < digits < letters),
  // not by the Postgres locale collation, which ignores punctuation and spaces.
  const ob = order.map(([a, d]) => {
    if (a === '__random') return 'random()';
    const nulls = `NULLS ${d === 'ASC' ? 'FIRST' : 'LAST'}`;
    if (META[a]) return `${META[a]} ${d} ${nulls}`;
    if (NCOL[col]?.[a]) return `${NCOL[col][a]} ${d} ${nulls}`; // numbers/nulls only (verified), same order as jsonb
    const k = a.replace(/'/g, "''");
    return `(CASE WHEN jsonb_typeof(doc->'${k}')='string' THEN upper(doc->>'${k}') END) COLLATE "C" ${d} ${nulls}, NULLIF(doc->'${k}','null'::jsonb) ${d} ${nulls}`;
  });
  if (!order.some(([a]) => a === '$sequence' || a === '$id')) ob.push('seq ASC'); // Appwrite tiebreak: internal sequence ascending (verified against prod)
  return { p, add, where: where.length ? 'WHERE ' + where.join(' AND ') : '', ob: ob.join(', '), limit, offset, cursor, cursorDir, select, searchTruncated, searches, filtered };
}
// ---- Brand rescue ----------------------------------------------------------------------------------------
// The live medicines page answers from Postgres fulltext: a misspelling returns nothing, and a near-name
// returns the wrong neighbour. When the top hit is not the brand the visitor typed, match the leading brand
// word against the catalogue's own brand words and answer with that brand family - or with nothing, because a
// wrong medicine is worse than no answer. Filters and paging are never overridden.
const OSA_MAX = 1;
function osaDistance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > OSA_MAX) return OSA_MAX + 1;
  let prev2 = null, prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
    }
    prev2 = prev; prev = cur;
  }
  return prev[n];
}
// One edit is a typo; two are a guess. Short brands must be near-exact, the same floors the client matcher uses.
function brandScore(q, tok) {
  const d = osaDistance(q, tok);
  if (d > 1) return 0;
  const score = 1 - d / Math.max(q.length, tok.length);
  const floor = tok.length <= 4 ? 0.95 : tok.length === 5 ? 0.85 : 0.80;
  return score >= floor ? score : 0;
}
async function brandRescue(b, topDocs, limit, offset) {
  if (!b.searches.length || b.filtered || b.cursor) return null;
  const q0 = firstWord(b.searches[0].value.replace(/[@+\-*)(<>~"]/g, ' '));
  const arabic = /[\u0600-\u06FF]/.test(q0);
  if (!q0 || q0.length < (arabic ? 4 : 5)) return null;
  // What the catalogue itself answered, scored the same way: the leading brand word of its first few hits.
  // The brand lookup only replaces that answer when it is clearly better, so a query the catalogue already
  // answers with the right brand is never touched.
  const topScore = topDocs.slice(0, 3)
    .flatMap(d => [firstWord(d.name_ar), firstWord(d.name_en)])
    .filter(Boolean)
    .reduce((m, t) => Math.max(m, brandScore(q0, t)), 0);
  const probes = [...new Set([q0.slice(0, 3), arStrip(String(b.searches[0].value)).trim().toLowerCase().slice(0, 3)])].filter(x => x.length >= 3);
  if (!probes.length) return null;
  let best = null, second = null;
  const seen = new Set();
  for (const probe of probes) {
    const cand = await pool.query(`SELECT DISTINCT split_part(s_name_ar,' ',1) AS ar, split_part(coalesce(s_name_en,''),' ',1) AS en FROM catalog.medicines WHERE s_name_ar ILIKE $1 OR s_name_en ILIKE $1 LIMIT 4000`, ['%' + probe + '%']);
    for (const row of cand.rows) for (const raw of [row.ar, row.en]) {
      const tok = firstWord(raw);
      if (!tok || tok.length < 3 || seen.has(tok)) continue;
      seen.add(tok);
      const sc = brandScore(q0, tok);
      if (!sc) continue;
      if (!best || sc > best.score) { if (best) second = best; best = { tok, score: sc }; }
      else if (!second || sc > second.score) second = { tok, score: sc };
    }
  }
  if (!best) return null;
  if (best.score <= topScore + 0.1) return null;                 // the catalogue's own answer is at least as good
  if (second && best.score - second.score < 0.02) return null;   // two brands equally close: answer nothing
  // Word-start match, not a prefix match: catalogue names often start with an RLM mark, a '#' or a bracket, and a
  // prefix match would then miss the brand's own family.
  const pat = '\\m' + reEsc(best.tok);
  const rowsSql = `SELECT doc FROM catalog.medicines WHERE s_name_ar ~* $1 OR s_name_en ~* $1 ORDER BY s_search_score DESC NULLS LAST, seq ASC LIMIT ${limit} OFFSET ${offset}`;
  const cntSql = `SELECT count(*)::int n FROM (SELECT 1 FROM catalog.medicines WHERE s_name_ar ~* $1 OR s_name_en ~* $1 LIMIT 5000) x`;
  const [rr, cc] = await Promise.all([pool.query(rowsSql, [pat]), pool.query(cntSql, [pat])]);
  if (!rr.rows.length) return null;
  console.log(JSON.stringify({ msg: 'brandrescue', q: q0, tok: best.tok, score: Number(best.score.toFixed(3)), n: rr.rows.length }));
  return { rows: rr.rows, total: cc.rows[0].n };
}
function project(doc, select) {
  if (!select || select.includes('*')) return doc;
  const o = {}; for (const k of Object.keys(doc)) if (k.startsWith('$') || select.includes(k)) o[k] = doc[k]; return o;
}
// Per-container response cache (60 s, same as the Cache-Control we send). Catalog data changes at most every 15 min (sync).
const CACHE = new Map(), CACHE_MS = 60000, CACHE_MAX = 500;
const cached = k => { const e = CACHE.get(k); if (e && Date.now() - e.at < CACHE_MS) return e.v; if (e) CACHE.delete(k); };
const remember = (k, v) => { if (v.statusCode === 200) { if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value); CACHE.set(k, { at: Date.now(), v }); } return v; };
export const handler = async (ev) => {
  if (ev.warm) { // keep-warm ping: keeps this environment hot without touching Postgres, which is the scarce resource here
    const hold = Math.min(Number(ev.holdMs) || 0, 1000);
    if (hold > 0) await new Promise(r => setTimeout(r, hold));
    return { warm: true };
  }
  const key = (ev.rawPath || '') + '?' + (ev.rawQueryString || '');
  const hit = cached(key); if (hit) return hit;
  return remember(key, await handle(ev));
};
// Slow-query evidence: catalog reads only (medicines, company profiles, taxonomy), no personal data in these tables.
// Fires only past 2s, so it cannot add noise or cost to normal traffic, and it never changes the response.
const SLOW_MS = 2000;
const slow = (col, sql, params, q, count, n) => console.log(JSON.stringify({
  msg: 'slowquery', col, q, count, n,
  sql: String(sql).replace(/\s+/g, ' ').slice(0, 600),
  params: (params || []).slice(0, 12).map(v => (typeof v === 'string' ? v.slice(0, 120) : v)),
}));

const handle = async (ev) => {
  const path = ev.rawPath || '';
  if (path === '/health') { try { await ready(); const r = await pool.query('SELECT count(*)::int n FROM catalog.medicines'); return ok({ status: 'pass', medicines: r.rows[0].n }); } catch (e) { console.error(e); return err(503, 'general_unavailable', 'Catalog database unavailable'); } }
  const { db, col, id } = ev.pathParameters || {};
  if (db !== DB_ID) return err(404, 'database_not_found', 'Database with the requested ID could not be found.');
  if (!TABLES.has(col)) return err(404, 'collection_not_found', 'Collection with the requested ID could not be found.');
  let dbg = null;
  try {
    if (id) {
      const idSql = `SELECT doc FROM catalog."${col}" WHERE id = $1`;
      dbg = { sql: idSql, params: [id] };
      const idT0 = Date.now();
      const r = await pool.query(idSql, [id]);
      const idMs = Date.now() - idT0;
      if (idMs > SLOW_MS) slow(col, idSql, [id], idMs, 0, r.rows.length);
      return r.rows[0] ? ok(r.rows[0].doc) : err(404, 'document_not_found', 'Document with the requested ID could not be found.');
    }
    const qs = ev.multiValueQueryStringParameters || {};
    let queries = [];
    if (ev.rawQueryString) { const u = new URLSearchParams(ev.rawQueryString); for (const [k, v] of u) if (/^queries(\[\d*\])?$/.test(k)) queries.push(v); }
    const b = build(queries, col);
    const t = `catalog."${col}"`;
    let sql;
    if (b.cursor) {
      const c = b.add(b.cursor);
      sql = `WITH q AS (SELECT id, doc, row_number() OVER (ORDER BY ${b.ob}) rn FROM ${t} ${b.where}), cur AS (SELECT rn FROM q WHERE id = ${c})
        SELECT doc FROM q WHERE rn ${b.cursorDir === 'after' ? '>' : '<'} (SELECT rn FROM cur) ORDER BY rn ${b.cursorDir === 'after' ? 'ASC' : 'DESC'} LIMIT ${b.limit} OFFSET ${b.offset}`;
      await ready();
      const exists = await pool.query(`SELECT 1 FROM ${t} WHERE id = $1`, [b.cursor]);
      if (!exists.rows.length) return err(400, 'general_cursor_not_found', `Document '${b.cursor}' for the 'cursor' value not found.`);
    } else sql = `SELECT doc FROM ${t} ${b.where} ORDER BY ${b.ob} LIMIT ${b.limit} OFFSET ${b.offset}`;
    const params = b.p;
    const countSql = `SELECT count(*)::int n FROM (SELECT 1 FROM ${t} ${b.where} LIMIT 5000) x`;
    const nWhere = (b.where.match(/\$\d+/g) || []).reduce((m, s) => Math.max(m, Number(s.slice(1))), 0);
    dbg = { sql, params };
    await ready(); const t0 = Date.now(); let tq = 0, tc = 0;
    const [rows, cnt] = await Promise.all([pool.query(sql, params).then(r => (tq = Date.now() - t0, r)), pool.query(countSql, params.slice(0, nWhere)).then(r => (tc = Date.now() - t0, r))]);
    console.log(JSON.stringify({ msg: 'timing', col, q: tq, count: tc, n: rows.rows.length }));
    if (tq > SLOW_MS || tc > SLOW_MS) slow(col, sql, params, tq, tc, rows.rows.length);
    let docs = rows.rows.map(r => project(r.doc, b.select));
    let total = cnt.rows[0].n;
    if (col === 'medicines' && b.limit > 0) {
      const rescue = await brandRescue(b, rows.rows.map(r => r.doc), b.limit, b.offset);
      if (rescue) { docs = rescue.rows.map(r => project(r.doc, b.select)); total = rescue.total; }
    }
    if (b.cursor && b.cursorDir === 'before') docs = docs.reverse();
    return ok({ total, documents: docs, ...(b.searchTruncated ? { search_truncated: true } : {}) });
  } catch (e) {
    console.error(e);
    console.log(JSON.stringify({ msg: 'queryfail', col, code: e.code || null, message: String(e.message || '').slice(0, 200), ...(dbg || {}) }));
    return e.status ? err(e.status, 'general_query_invalid', e.message) : err(500, 'general_unknown', 'Server Error');
  }
};
