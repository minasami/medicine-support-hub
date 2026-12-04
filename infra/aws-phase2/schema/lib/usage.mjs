// Usage evidence: what the application code reads/writes. Lower confidence than declared schemas.
//  - collection ids: Appwrite document/row API calls, collection-id constants, env-var defaults
//  - attributes: object keys written by create/update/upsert, Query.* fields on list/get/delete calls
import { matchClose, splitTopLevel, splitOperator, unquote } from "./scan.mjs";
import { parseObjectEntries, envNames } from "./repo.mjs";

const WRITE_API = { createDocument: "create", createDocuments: "create", createRow: "create", createRows: "create", upsertDocument: "upsert", upsertDocuments: "upsert", upsertRow: "upsert", upsertRows: "upsert", updateDocument: "update", updateDocuments: "update", updateRow: "update", updateRows: "update" };
const READ_API = { listDocuments: "list", getDocument: "get", listRows: "list", getRow: "get", deleteDocument: "delete", deleteDocuments: "delete", deleteRow: "delete", deleteRows: "delete", incrementDocumentAttribute: "update", decrementDocumentAttribute: "update" };
const ALL_API = { ...WRITE_API, ...READ_API };
const API_RE = new RegExp(`(\\.\\s*|(?<![\\w$.]))(${Object.keys(ALL_API).join("|")})\\s*\\(`, "g");
const DB_NAME_RE = /^(?:DB|DATABASE_ID|DATABASE|databaseId|DB_ID|dbId|database_id|db)$/;
const QUERY_RE = /\b(?:Query|q)\s*\.\s*(equal|notEqual|lessThan|lessThanEqual|greaterThan|greaterThanEqual|between|isNull|isNotNull|startsWith|endsWith|contains|notContains|search|notSearch|orderAsc|orderDesc|notBetween|notStartsWith|notEndsWith|select)\s*\(\s*(["'`])([^"'`$\n]+)\2/g;
const SYSTEM_FIELD = /^\$/;

export function inferExprType(exprRaw) {
  const e = exprRaw.trim().replace(/\s+as\s+(?:const|string|number|boolean|any|unknown)$/s, "").trim();
  if (!e) return null;
  if (/^(["'])(?:\\.|(?!\1)[^\\])*\1$/s.test(e) || /^`/.test(e)) return { type: "string", basis: "string literal" };
  if (/^-?\d+$/.test(e)) return { type: "number", basis: "integer literal" };
  if (/^-?\d*\.\d+(?:e[+-]?\d+)?$/i.test(e)) return { type: "number", basis: "float literal" };
  if (e === "true" || e === "false") return { type: "boolean", basis: "boolean literal" };
  if (e === "null" || e === "undefined") return { type: null, basis: "null" };
  if (/\.toISOString\(\)$|^(?:nowIso|isoNow|now_iso)\(\)$/.test(e) || /^new Date\([^)]*\)\.toISOString\(\)/.test(e)) return { type: "datetime", basis: "ISO date string" };
  if (/^JSON\.stringify\(/.test(e)) return { type: "string", basis: "JSON.stringify (json text)", json: true };
  if (/^String\(/.test(e) || /\.(?:trim|toLowerCase|toUpperCase|slice|substring|replace|join|toString|normalize|padStart)\([^)]*\)$/.test(e)) return { type: "string", basis: "string expression" };
  if (/^(?:Number|parseInt|parseFloat|Math\.\w+)\(/.test(e) || /\.length$/.test(e) || /^Date\.now\(\)/.test(e)) return { type: "number", basis: "numeric expression" };
  if (/^(?:Boolean\(|!)/.test(e)) return { type: "boolean", basis: "boolean expression" };
  if (/^\[/.test(e) && matchClose(e, 0) === e.length - 1) {
    const parts = splitTopLevel(e.slice(1, -1));
    const kinds = new Set(parts.map((p) => inferExprType(p.text)?.type).filter(Boolean));
    return { type: kinds.size === 1 ? [...kinds][0] : null, array: true, basis: "array literal" };
  }
  const cond = splitOperator(e, "?");
  if (cond.length === 2) {
    const alts = splitOperator(cond[1], ":");
    if (alts.length === 2) {
      const a = inferExprType(alts[0]); const b = inferExprType(alts[1]);
      const ts = new Set([a?.type, b?.type].filter(Boolean));
      if (ts.size === 1) return { type: [...ts][0], basis: "conditional" };
    }
  }
  for (const op of ["||", "??"]) {
    const parts = splitOperator(e, op);
    if (parts.length > 1) {
      const ts = parts.map((p) => inferExprType(p)).filter((x) => x?.type);
      const set = new Set(ts.map((x) => x.type));
      if (ts.length && set.size === 1) return { type: ts[0].type, basis: `${op} fallback literal`, json: ts[0].json };
    }
  }
  if (/(?:===|!==|==|!=|>=|<=|\bin\b|&&)/.test(e) && !/[?:]/.test(e) && /^[^"'`]*$/.test(e.replace(/\([^)]*\)/g, "")) ) return { type: "boolean", basis: "comparison" };
  return null;
}

function nameHint(name) {
  if (/(?:_at|At|_date|_time|timestamp)$/.test(name)) return "datetime";
  if (/^(?:is_|has_|can_|enabled|active|verified|held)/.test(name)) return "boolean";
  if (/(?:_count|_score|_price|_egp|_qty|quantity|amount|_total)$/.test(name)) return "number";
  if (/_json$/.test(name)) return "string(json)";
  return null;
}

const OWN_ID_RE = /^[A-Za-z][A-Za-z0-9_\-]{1,63}$/;

function lineWindow(ctx, idx) { return ctx.lineOf(idx); }

/** Find query-field mentions in `text`. Returns [{field, op, valueExpr?}] */
function scanQueries(text) {
  const out = []; let m;
  QUERY_RE.lastIndex = 0;
  while ((m = QUERY_RE.exec(text))) {
    const op = m[1]; const field = m[3];
    if (SYSTEM_FIELD.test(field)) continue;
    let valueExpr = null;
    if (["equal", "notEqual", "lessThan", "lessThanEqual", "greaterThan", "greaterThanEqual"].includes(op)) {
      const open = text.indexOf("(", m.index + m[0].indexOf(op));
      const close = matchClose(text, open);
      if (close > 0) { const args = splitTopLevel(text.slice(open + 1, close)); if (args[1]) valueExpr = args[1].text.trim(); }
    }
    out.push({ field, op, valueExpr, index: m.index });
  }
  return out;
}

export function extractUsage(repo) {
  const colls = new Map(); // id -> { attrs: Map, calls: {...}, files:Set, idRefs:[], envVars:Set }
  const unresolved = [];
  const stats = { callSites: 0, resolved: 0, unresolved: 0 };
  const get = (id) => {
    if (!colls.has(id)) colls.set(id, { id, attrs: new Map(), calls: { create: 0, update: 0, upsert: 0, list: 0, get: 0, delete: 0 }, files: new Set(), idRefs: [], envVars: new Set(), opaqueWrites: 0 });
    return colls.get(id);
  };
  const touchAttr = (c, name, patch, ref) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { (c.oddNames ||= new Set()).add(name); return; }
    let a = c.attrs.get(name);
    if (!a) { a = { name, written: { create: 0, update: 0, upsert: 0 }, queried: new Set(), types: new Map(), hint: null, refs: [] }; c.attrs.set(name, a); }
    if (patch.write) a.written[patch.write]++;
    if (patch.query) a.queried.add(patch.query);
    if (patch.type) { const k = patch.type + (patch.array ? "[]" : ""); a.types.set(k, (a.types.get(k) || 0) + 1); }
    if (patch.json) a.json = true;
    if (!a.hint) a.hint = nameHint(name);
    if (a.refs.length < 12 && !a.refs.some((r) => r.file === ref.file && r.line === ref.line)) a.refs.push(ref);
  };

  // ---- A. collection-id constants (env-var defaults etc.) ------------------------------------------------------
  const nameLooksLikeColl = /(?:COLLECTIONS?|TABLES?|_COL|^COL_|^COL$|^T$|^C$)(?:_ID|_IDS)?$|^COL_/;
  for (const [rel, ctx] of repo.files) {
    for (const [name, def] of ctx.consts) {
      const isMapName = /COLLECTIONS?$|TABLES?$|^COL$|^C$|^T$|^COLS$/.test(name);
      const isIdName = /(?:COLLECTION|TABLE)(?:_ID)?$|^COL_[A-Z_]+$|_COL$/.test(name);
      if (!isMapName && !isIdName && !nameLooksLikeColl.test(name)) continue;
      const expr = def.expr.trim();
      const pushId = (value, expr2, idx, via) => {
        if (!OWN_ID_RE.test(value) || /^(?:medicine_support_hub)$/.test(value)) return;
        const c = get(value);
        c.idRefs.push({ file: rel, line: ctx.lineOf(idx), via });
        for (const ev of envNames(expr2)) c.envVars.add(ev);
      };
      const body = expr.replace(/^Object\.freeze\(/, "").replace(/\)\s*(?:as const)?$/, "");
      if (/^\{/.test(body.trim()) && isMapName) {
        const t = body.trim();
        for (const e of parseObjectEntries(t)) {
          if (!e.key || e.method) continue;
          const r = repo.resolveString(rel, e.expr);
          if (r) pushId(r.value, e.expr, def.start, `${name}.${e.key}`);
        }
      } else if (/\.split\(\s*["'],["']\s*\)/.test(expr) && isMapName) {
        const lit = /(["'])([a-z0-9_,]+)\1\s*\)?\s*\.split/.exec(expr);
        if (lit) for (const v of lit[2].split(",")) pushId(v, expr, def.start, `${name}[]`);
      } else if (isIdName || (isMapName && /^[A-Za-z_]+$/.test(name) && !/^\{|^\[/.test(expr))) {
        const r = repo.resolveString(rel, expr);
        if (r) pushId(r.value, expr, def.start, name);
      }
    }
  }

  // ---- A2. raw REST paths: /collections/<id>/documents (functions that call the REST API with fetch) -----------------
  for (const [rel, ctx] of repo.files) {
    const re = /collections\/([a-z][a-z0-9_]{2,63})\/documents/g; let m;
    while ((m = re.exec(ctx.text))) { const c = get(m[1]); c.files.add(rel); c.idRefs.push({ file: rel, line: ctx.lineOf(m.index), via: "REST path" }); }
  }

  // ---- B. document API call sites -------------------------------------------------------------------------------
  for (const [rel, ctx] of repo.files) {
    if (!/(?:Documents?|Rows?|Attribute)\s*\(/.test(ctx.text)) continue;
    let m; API_RE.lastIndex = 0;
    while ((m = API_RE.exec(ctx.text))) {
      const api = m[2]; const kind = ALL_API[api];
      const nameStart = m.index + m[1].length;
      const open = ctx.text.indexOf("(", nameStart + api.length);
      // skip definitions: `function listDocuments(` / `async listDocuments(collection...) {` / `listDocuments: (d, c...) =>`
      const before = ctx.text.slice(Math.max(0, m.index - 24), m.index + m[1].length);
      if (/function\s*\*?\s*$/.test(before) || /(?:async\s+|get\s+|set\s+)$/.test(before) && !/\.\s*$/.test(m[1])) continue;
      const close = matchClose(ctx.text, open);
      if (close < 0) continue;
      const argsRaw = splitTopLevel(ctx.text.slice(open + 1, close));
      const args = argsRaw.map((a) => a.text.trim());
      // `async listDocuments(collection, queries) {` method definition inside an object/class: followed by `{` after the paren
      const afterClose = ctx.text.slice(close + 1, close + 6).trimStart();
      if (afterClose.startsWith("{") && !/\.\s*$/.test(m[1])) continue;
      stats.callSites++;
      const line = ctx.lineOf(m.index);
      let collExpr; let argBase = 0; let objArgs = null;
      if (args[0]?.startsWith("{")) {
        objArgs = Object.fromEntries(parseObjectEntries(args[0]).filter((e) => e.key).map((e) => [e.key, e.expr]));
        collExpr = objArgs.collectionId ?? objArgs.tableId;
      } else {
        const a0 = args[0] ?? ""; const a1 = args[1] ?? "";
        const r0 = repo.resolveString(rel, a0);
        const isDb0 = DB_NAME_RE.test(a0) || /(?:^|\.)(?:databaseId|DATABASE_ID|DB)$/.test(a0) || (r0 && r0.value === "medicine_support_hub");
        if (isDb0) { collExpr = a1; argBase = 1; } else { collExpr = a0; argBase = 0; }
      }
      const res = collExpr ? repo.resolveString(rel, collExpr) : null;
      if (!res || !OWN_ID_RE.test(res.value)) {
        stats.unresolved++;
        if (unresolved.length < 400) unresolved.push({ file: rel, line, api, collection_expr: (collExpr || "").slice(0, 80), reason: collExpr ? "collection id is dynamic (parameter or computed)" : "no collection argument" });
        continue;
      }
      stats.resolved++;
      const c = get(res.value);
      c.calls[kind === "list" ? "list" : kind]++;
      c.files.add(rel);
      for (const ev of res.env) c.envVars.add(ev);
      const ref = (k) => ({ file: rel, line, kind: k });
      const isWrite = kind === "create" || kind === "update" || kind === "upsert";
      // write payload
      if (isWrite) {
        const rest = objArgs ? [objArgs.data, objArgs.permissions].filter(Boolean) : args.slice(argBase + 1);
        let payload = objArgs ? objArgs.data : null;
        if (!payload) payload = rest.find((a) => a && (a.startsWith("{") || /^[A-Za-z_$][\w$]*$/.test(a) || /^[A-Za-z_$][\w$.]*\(/.test(a)) && !/^(?:ID|uniqueId|crypto)\b|\.unique\(\)/.test(a) && !/^(?:permissions|perms|\[)/.test(a) && !/^(?:id|documentId|rowId|docId|\w*Id)$/.test(a));
        if (kind !== "create" && !objArgs && rest.length >= 2) payload = rest.slice(1).find((a) => a.startsWith("{") || /^[A-Za-z_$][\w$]*$/.test(a)) ?? payload;
        if (payload) {
          const keys = payloadKeys(repo, ctx, payload, m.index, 0);
          if (!keys) c.opaqueWrites++;
          else {
            if (keys.opaque) c.opaqueWrites++;
            for (const k of keys.entries) {
              const inf = k.expr ? inferExprType(k.expr) : null;
              touchAttr(c, k.key, { write: kind, type: inf?.type, array: inf?.array, json: inf?.json }, ref(`write:${api}${keys.via ? " via " + keys.via : ""}`));
            }
          }
        } else c.opaqueWrites++;
      }
      // queries
      // Only list / bulk calls take a queries argument (get/update/delete-one take a document id there).
      const bulk = /Documents$|Rows$/.test(api);
      if (kind === "list" || (bulk && (kind === "delete" || kind === "update"))) {
        const qIdx = kind === "update" ? argBase + 2 : argBase + 1;
        const qArg = objArgs ? objArgs.queries : args[qIdx];
        if (qArg) {
          const qs = queryText(ctx, qArg, m.index);
          for (const q of scanQueries(qs)) {
            const inf = q.valueExpr ? inferExprType(q.valueExpr) : null;
            const typed = q.op === "search" || q.op === "startsWith" || q.op === "endsWith" ? { type: "string" } : inf;
            touchAttr(c, q.field, { query: q.op, type: typed?.type, array: false }, ref(`query:${q.op}`));
          }
        }
      }
    }
  }
  return { collections: colls, unresolved, stats };
}

function queryText(ctx, qArg, callIdx) {
  if (qArg.startsWith("[") || /\b(?:Query|q)\s*\./.test(qArg)) return qArg;
  const id = /^([A-Za-z_$][\w$]*)$/.exec(qArg)?.[1];
  if (!id) return "";
  // identifier: take the text from its last declaration before the call up to the call (push()/spread builders included)
  const re = new RegExp(`(?:const|let|var)\\s+${id.replace(/\$/g, "\\$")}\\b`, "g");
  let last = -1; let m;
  while ((m = re.exec(ctx.text)) && m.index < callIdx) last = m.index;
  if (last < 0 || callIdx - last > 4000) return "";
  return ctx.text.slice(last, callIdx);
}

/** Keys of an object payload: literal, identifier bound to a literal, or a function returning literals. */
function payloadKeys(repo, ctx, payload, callIdx, depth) {
  if (depth > 5) return null;
  const p = payload.trim();
  if (p.startsWith("{")) {
    const entries = []; let opaque = false;
    for (const e of parseObjectEntries(p)) {
      if (e.spread) {
        const sub = payloadKeys(repo, ctx, e.spread, callIdx, depth + 1);
        if (sub) { entries.push(...sub.entries); opaque ||= sub.opaque; } else opaque = true;
      } else if (e.key && !e.method) entries.push({ key: e.key, expr: e.expr });
      else opaque = true;
    }
    return { entries, opaque };
  }
  const id = /^([A-Za-z_$][\w$]*)$/.exec(p)?.[1];
  if (id) {
    const lit = repo.findObjectLiteral(ctx.rel, id, callIdx);
    if (lit) {
      // include later `id.key = value` assignments in the same window
      const base = payloadKeys(repo, ctx, lit.text, callIdx, depth + 1);
      if (!base) return null;
      const asg = new RegExp(`\\b${id.replace(/\$/g, "\\$")}\\.([A-Za-z_][\\w]*)\\s*=(?!=)\\s*`, "g");
      const win = ctx.text.slice(lit.start, callIdx);
      let m;
      while ((m = asg.exec(win))) {
        if (lit.file === ctx.rel) base.entries.push({ key: m[1], expr: win.slice(m.index + m[0].length, m.index + m[0].length + 120).split(/[;\n]/)[0] });
      }
      return base;
    }
    return null;
  }
  const call = /^([A-Za-z_$][\w$]*)\s*\(/.exec(p);
  if (call) {
    const body = findFunctionReturns(repo, ctx.rel, call[1]);
    if (body && body.length) {
      const entries = []; let opaque = false;
      for (const objText of body) { const sub = payloadKeys(repo, ctx, objText, callIdx, depth + 1); if (sub) { entries.push(...sub.entries); opaque ||= sub.opaque; } else opaque = true; }
      return { entries: dedupeEntries(entries), opaque, via: `${call[1]}()` };
    }
  }
  return null;
}

function dedupeEntries(entries) { const seen = new Set(); return entries.filter((e) => (seen.has(e.key) ? false : (seen.add(e.key), true))); }

/** `return { ... }` object literals inside the function `name` visible from `file` (function decl or arrow const). */
function findFunctionReturns(repo, file, name) {
  const def = (() => {
    const ctx = repo.files.get(file);
    const re = new RegExp(`(?:function\\s+${name}\\s*\\(|(?:const|let)\\s+${name}\\s*=\\s*(?:async\\s*)?(?:function\\s*)?\\()`);
    const m = re.exec(ctx?.text || "");
    if (m) return { ctx, idx: m.index };
    const imp = repo.lookup(file, name);
    if (imp) {
      const c2 = repo.files.get(imp.file);
      const m2 = re.exec(c2.text);
      if (m2) return { ctx: c2, idx: m2.index };
    }
    // imported function declaration
    const im = ctx?.imports.get(name);
    if (im) {
      const target = repo.resolveImport(file, im.from);
      if (target) {
        const c3 = repo.files.get(target);
        const m3 = new RegExp(`function\\s+${im.imported}\\s*\\(|(?:const|let)\\s+${im.imported}\\s*=\\s*(?:async\\s*)?\\(`).exec(c3.text);
        if (m3) return { ctx: c3, idx: m3.index };
      }
    }
    return null;
  })();
  if (!def) return null;
  const t = def.ctx.text;
  const bodyOpen = t.indexOf("{", t.indexOf(")", def.idx) + 1);
  if (bodyOpen < 0) return null;
  const bodyClose = matchClose(t, bodyOpen);
  if (bodyClose < 0) return null;
  const body = t.slice(bodyOpen, bodyClose + 1);
  const out = []; const re = /\breturn\s*(?=\{)|=>\s*\(?(?=\{)/g; let m;
  while ((m = re.exec(body))) {
    const o = body.indexOf("{", m.index + m[0].length - 1);
    const c = matchClose(body, o);
    if (c > 0) out.push(body.slice(o, c + 1));
  }
  return out;
}

export { lineWindow, unquote };
