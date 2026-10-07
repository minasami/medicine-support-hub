// Read-only, Appwrite-compatible catalog API (subset of GET /v1/databases/{db}/collections/{col}/documents[/{id}]).
// Mirrors Appwrite semantics used by apps/web: equal/notEqual/<,>/between/isNull/startsWith/endsWith/contains/search/or/and,
// orderAsc/orderDesc, limit/offset/cursorAfter/cursorBefore, select; total capped at 5000 like Appwrite Cloud.
import pg from 'pg'; import { Signer } from '@aws-sdk/rds-signer';
const DB_ID = 'medicine_support_hub';
const TABLES = new Set(['medicines','company_profiles','company_portfolios','medicine_facets','pharmacy_inventory_items','manufacturer_stock_batches','manufacturer_stock_lots','platform_taxonomy','catalog_quality_flags','pair_interest']);
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
const pool = new pg.Pool({ host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER, password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 60000 });
// Appwrite rejects search() on attributes without a fulltext index; mirror that (schema from dump/_tables.json).
const FULLTEXT = { medicines: new Set(['name_en','name_ar','scientific_name','manufacturer','barcode','toll_manufacturer']),
  // AWS-only extension: Appwrite has no fulltext index here and returns 400; the web app's company search relies on it.
  company_profiles: new Set(['display_name']) };
const META = { '$id': 'id', '$sequence': 'seq', '$createdAt': 'created_at', '$updatedAt': 'updated_at' };
// InnoDB default full-text stopwords + min token size 3 (Appwrite Cloud runs MariaDB/InnoDB).
const FT_STOP = new Set('a about an are as at be by com de en for from how i in is it la of on or that the this to was what when where who will with und www'.split(' '));
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const err = (code, type, message) => ({ statusCode: code, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, code, type, version: 'aws-phase1' }) });
const ok = body => ({ statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' }, body: JSON.stringify(body) });

function parseQ(raw) {
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error(`Invalid query: ${String(raw).slice(0, 100)}`), { status: 400 }); }
}
function build(queries, col) {
  const p = []; const add = v => { p.push(v); return `$${p.length}`; };
  const where = []; const order = []; let limit = 25, offset = 0, cursor = null, cursorDir = 'after', select = null;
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
        if (!FULLTEXT[col]?.has(a)) throw Object.assign(new Error(`Searching by attribute "${a}" requires a fulltext index.`), { status: 400 });
        // MariaDB boolean-mode emulation as Appwrite builds it: special chars stripped, words OR'ed, last word prefix-matched.
        const raw = String(vs[0] ?? '');
        const exact = /^".*"$/.test(raw.trim());
        const clean = raw.replace(/[@+\-*)(<>~"]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!clean) return 'false';
        if (exact) return `${tv(a)} ~* ${add('(^|[^[:alnum:]_])' + reEsc(clean) + '($|[^[:alnum:]_])')}`;
        // MariaDB utf8mb4 general collation ignores Arabic diacritics (harakat); strip them on both sides.
        const AR_MARKS = /[\u064B-\u065F\u0670]/g;
        const col_ = x => /[\u0600-\u06FF]/.test(clean) ? `regexp_replace(${tv(x)}, '[\u064B-\u065F\u0670]', '', 'g')` : tv(x);
        const words = clean.replace(AR_MARKS, '').split(' ').filter(Boolean);
        const conds = words.map((w, i) => {
          const last = i === words.length - 1;
          if (!last && (w.length < 3 || FT_STOP.has(w.toLowerCase()))) return null;
          // InnoDB min token size 3: shorter tokens are never indexed, so a prefix only matches indexed tokens of >= 3 chars.
          const tail = last ? (w.length < 3 ? `[[:alnum:]_]{${3 - w.length}}` : '') : '($|[^[:alnum:]_])';
          // Stopword tokens are not indexed either, so the prefix must not match a token that is itself a stopword.
          const stops = last ? [...FT_STOP].filter(x => x.length >= 3 && x.startsWith(w.toLowerCase())) : [];
          const neg = stops.length ? `(?!(${stops.join('|')})($|[^[:alnum:]_]))` : '';
          return `${col_(a)} ~* ${add('(^|[^[:alnum:]_])' + neg + reEsc(w) + tail)}`;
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
      default: where.push(filter(q));
    }
  }
  // Strings sort like MariaDB utf8mb4_general_ci (case-insensitive, code-point order: ' ' < '&' < '.' < digits < letters),
  // not by the Postgres locale collation, which ignores punctuation and spaces.
  const ob = order.map(([a, d]) => {
    if (a === '__random') return 'random()';
    const nulls = `NULLS ${d === 'ASC' ? 'FIRST' : 'LAST'}`;
    if (META[a]) return `${META[a]} ${d} ${nulls}`;
    const k = a.replace(/'/g, "''");
    return `(CASE WHEN jsonb_typeof(doc->'${k}')='string' THEN upper(doc->>'${k}') END) COLLATE "C" ${d} ${nulls}, NULLIF(doc->'${k}','null'::jsonb) ${d} ${nulls}`;
  });
  if (!order.some(([a]) => a === '$sequence' || a === '$id')) ob.push('seq ASC'); // Appwrite tiebreak: internal sequence ascending (verified against prod)
  return { p, add, where: where.length ? 'WHERE ' + where.join(' AND ') : '', ob: ob.join(', '), limit, offset, cursor, cursorDir, select };
}
function project(doc, select) {
  if (!select || select.includes('*')) return doc;
  const o = {}; for (const k of Object.keys(doc)) if (k.startsWith('$') || select.includes(k)) o[k] = doc[k]; return o;
}
export const handler = async (ev) => {
  const path = ev.rawPath || '';
  if (path === '/health') { const r = await pool.query('SELECT count(*)::int n FROM catalog.medicines'); return ok({ status: 'pass', medicines: r.rows[0].n }); }
  const { db, col, id } = ev.pathParameters || {};
  if (db !== DB_ID) return err(404, 'database_not_found', 'Database with the requested ID could not be found.');
  if (!TABLES.has(col)) return err(404, 'collection_not_found', 'Collection with the requested ID could not be found.');
  try {
    if (id) {
      const r = await pool.query(`SELECT doc FROM catalog."${col}" WHERE id = $1`, [id]);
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
      const exists = await pool.query(`SELECT 1 FROM ${t} WHERE id = $1`, [b.cursor]);
      if (!exists.rows.length) return err(400, 'general_cursor_not_found', `Document '${b.cursor}' for the 'cursor' value not found.`);
    } else sql = `SELECT doc FROM ${t} ${b.where} ORDER BY ${b.ob} LIMIT ${b.limit} OFFSET ${b.offset}`;
    const params = b.p;
    const countSql = `SELECT count(*)::int n FROM (SELECT 1 FROM ${t} ${b.where} LIMIT 5000) x`;
    const nWhere = (b.where.match(/\$\d+/g) || []).reduce((m, s) => Math.max(m, Number(s.slice(1))), 0);
    const [rows, cnt] = await Promise.all([pool.query(sql, params), pool.query(countSql, params.slice(0, nWhere))]);
    let docs = rows.rows.map(r => project(r.doc, b.select));
    if (b.cursor && b.cursorDir === 'before') docs = docs.reverse();
    return ok({ total: cnt.rows[0].n, documents: docs });
  } catch (e) {
    console.error(e);
    return e.status ? err(e.status, 'general_query_invalid', e.message) : err(500, 'general_unknown', 'Server Error');
  }
};
