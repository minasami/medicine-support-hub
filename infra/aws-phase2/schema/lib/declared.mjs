// Declared schemas: attribute/index lists written as data in provision scripts, direct create*Attribute calls,
// and appwrite.json. These are "declared" evidence (highest confidence available without the console).
import vm from "node:vm";
import { matchClose, splitTopLevel, readStatementExpr } from "./scan.mjs";
import { parseObjectEntries } from "./repo.mjs";

const FORBIDDEN = /\b(process|import|await|require|fetch|Client|Databases|Storage|globalThis|eval|Function|setTimeout|XMLHttpRequest)\b|Math\.random|new\s+(?!Set\b|Map\b)/;
const TYPE_ALIASES = { float: "double", number: "double", str: "string", bool: "boolean", date: "datetime" };

function evalPure(code) {
  return vm.runInNewContext(`"use strict";(${code})`, Object.create(null), { timeout: 200 });
}

/** Build a prelude of pure helper consts (arrow helpers like s()/b()/dt(), SUBJECT arrays) the target text needs. */
function buildPrelude(ctx, neededText) {
  const names = new Set();
  const consider = (text) => { for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) if (ctx.consts.has(m[1])) names.add(m[1]); };
  consider(neededText);
  for (let k = 0; k < 3; k++) for (const n of [...names]) consider(ctx.consts.get(n).expr);
  const ordered = [...names].sort((a, b) => ctx.consts.get(a).start - ctx.consts.get(b).start);
  let prelude = "";
  for (const n of ordered) {
    const { expr } = ctx.consts.get(n);
    if (FORBIDDEN.test(expr)) continue;
    const decl = `const ${n} = ${expr};\n`;
    try { vm.runInNewContext(`"use strict";${prelude}${decl};0`, Object.create(null), { timeout: 200 }); prelude += decl; } catch { /* skip */ }
  }
  return prelude;
}

function evalWith(ctx, exprText) {
  if (FORBIDDEN.test(exprText)) throw new Error("expression not pure");
  const prelude = buildPrelude(ctx, exprText);
  const value = vm.runInNewContext(`"use strict";${prelude}(${exprText})`, Object.create(null), { timeout: 300 });
  return JSON.parse(JSON.stringify(value)); // detach from the vm realm (plain, same-realm data only)
}

export function normalizeAttr(a, extra = {}, absentRequired = undefined) {
  if (!a || typeof a !== "object" || typeof a.key !== "string") return null;
  let type = String(a.type || "").toLowerCase();
  type = TYPE_ALIASES[type] || type;
  if (!type) return null;
  const out = { name: a.key, type, ...extra };
  if (a.size != null && type === "string") out.size = a.size;
  if (a.array) out.array = true;
  if (a.required === true) out.required = true;
  else if (a.required === false) out.required = false;
  else if (absentRequired === false) { out.required = false; out.required_basis = "absent in the spec; the script passes !!required to Appwrite"; }
  else out.required = "unknown";
  if (a.default !== undefined && a.default !== null) out.default = a.default;
  if (a.min != null) out.min = a.min;
  if (a.max != null) out.max = a.max;
  if (Array.isArray(a.elements)) out.elements = a.elements;
  return out;
}

function normalizeIndex(ix) {
  if (Array.isArray(ix)) {
    // tuple form: [key, [attrs], type?, [orders]?]
    const [key, attributes, type = "key", orders] = ix;
    if (typeof key !== "string" || !Array.isArray(attributes)) return null;
    return { key, type, attributes, ...(Array.isArray(orders) ? { orders } : {}) };
  }
  if (ix && typeof ix.key === "string" && Array.isArray(ix.attributes)) {
    return { key: ix.key, type: ix.type || "key", attributes: ix.attributes, ...(Array.isArray(ix.orders) ? { orders: ix.orders } : {}) };
  }
  return null;
}

const isAttrArray = (v) => Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x) && typeof x.key === "string" && typeof x.type === "string" && !Array.isArray(x.attributes) && !["key", "unique", "fulltext", "spatial"].includes(x.type));
const isIndexArray = (v) => Array.isArray(v) && v.length && v.every((x) => normalizeIndex(x));
const isTupleAttrArray = (v) => Array.isArray(v) && v.length && v.every((x) => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number");

/** Collection id for an array literal starting at `pos`, from structure around it. */
function ownerOf(ctx, repo, pos, kind) {
  const t = ctx.text;
  // 1. inside an object literal that has `id: "x"`
  let depth = 0;
  for (let i = pos - 1; i >= 0; i--) {
    const c = t[i];
    if (c === "}" || c === "]" || c === ")") depth++;
    else if (c === "{" || c === "[" || c === "(") {
      if (depth === 0) {
        if (c === "{") {
          const close = matchClose(t, i);
          if (close > pos) {
            const entries = parseObjectEntries(t.slice(i, close + 1));
            const idEntry = entries.find((e) => e.key === "id" || e.key === "$id" || e.key === "collection" || e.key === "collectionId");
            if (idEntry) {
              const r = repo.resolveString(ctx.rel, idEntry.expr);
              if (r) return { id: r.value, how: "object", objText: t.slice(i, close + 1), objStart: i, line: ctx.lineOf(i) };
            }
          }
        } else if (c === "(") {
          // positional call: ensureCollection("id", "name", [attrs], [indexes])
          const head = t.slice(Math.max(0, i - 60), i);
          if (/(?:ensureCollection|ensureTable|createCollection|createTable|upsertCollection)\s*$/.test(head)) {
            const close = matchClose(t, i);
            const args = splitTopLevel(t.slice(i + 1, close));
            const idIdx = /createCollection|createTable/.test(head) && args.length > 2 && !/^["']/.test(args[0].text.trim()) ? 1 : 0;
            const r = repo.resolveString(ctx.rel, args[idIdx].text);
            if (r) return { id: r.value, how: "call", callName: head.trim().split(/\s+/).pop(), args, line: ctx.lineOf(i) };
          }
        }
        // keep walking outward
      } else depth--;
      if (depth < 0) depth = 0;
    }
    if (pos - i > 6000) break;
  }
  // 2. nearest preceding id-like const (loops: `const id = "medicines"` / TABLE_ID)
  const re = /(?:const|let)\s+(id|collectionId|COLLECTION_ID|TABLE_ID|TABLE|collection|tableId)\s*=\s*/g;
  let best = null; let m;
  while ((m = re.exec(t)) && m.index < pos) best = m;
  if (best && pos - best.index < 6000) {
    const r = repo.resolveString(ctx.rel, readStatementExpr(t, best.index + best[0].length));
    if (r) return { id: r.value, how: "const", line: ctx.lineOf(best.index) };
  }
  // 3. the only collection-id constant the file (or a module it imports) defines, e.g. MEDICINES_COLLECTION_ID
  const generic = /^(?:[A-Za-z0-9_]*(?:COLLECTION|TABLE)(?:_ID)?|collection(?:Id)?|table(?:Id)?)$/;
  const found = new Map();
  const consider = (file) => {
    const fctx = repo.files.get(file);
    if (!fctx) return;
    for (const [name, def] of fctx.consts) {
      if (!generic.test(name)) continue;
      const r = repo.resolveString(file, def.expr);
      if (r && /^[a-z][a-z0-9_]{2,63}$/.test(r.value)) found.set(r.value, `${file}:${fctx.lineOf(def.start)}`);
    }
  };
  consider(ctx.rel);
  for (const imp of ctx.imports.values()) { const target = repo.resolveImport(ctx.rel, imp.from); if (target) consider(target); }
  if (found.size === 1) return { id: [...found.keys()][0], how: "single-const", line: ctx.lineOf(pos) };
  void kind;
  return null;
}

/** Evaluate a literal property of an object text, e.g. documentSecurity / permissions / create. */
function objProps(ctx, objText) {
  const out = {};
  for (const e of parseObjectEntries(objText)) {
    if (!e.key) continue;
    if (["name", "documentSecurity", "rowSecurity", "permissions", "create", "read", "update", "delete", "enabled"].includes(e.key)) {
      try { out[e.key] = evalWith(ctx, e.expr); } catch { out[e.key] = undefined; }
    }
  }
  return out;
}

export function extractDeclaredFromRepo(repo) {
  const collections = new Map(); // id -> { attrs: Map, indexes: [], meta }
  const failures = [];
  const get = (id) => {
    if (!collections.has(id)) collections.set(id, { id, attrs: new Map(), indexes: new Map(), meta: {} });
    return collections.get(id);
  };
  const addAttr = (id, attr, ref) => {
    const c = get(id);
    const prev = c.attrs.get(attr.name);
    if (!prev) { c.attrs.set(attr.name, { ...attr, sources: [ref] }); return; }
    prev.sources.push(ref);
    // later declarations may widen required/size info; flag disagreements instead of guessing.
    for (const k of ["type", "size", "array"]) {
      if ((prev[k] ?? null) !== (attr[k] ?? null)) { (prev.conflicts ||= []).push({ field: k, a: prev[k] ?? null, b: attr[k] ?? null, at: `${ref.file}:${ref.line}` }); }
    }
    if (prev.required !== attr.required && attr.required !== "unknown") (prev.conflicts ||= []).push({ field: "required", a: prev.required, b: attr.required, at: `${ref.file}:${ref.line}` });
  };
  const addIndex = (id, ix, ref) => {
    const c = get(id);
    if (!c.indexes.has(ix.key)) c.indexes.set(ix.key, { ...ix, sources: [ref] });
    else c.indexes.get(ix.key).sources.push(ref);
  };

  for (const [rel, ctx] of repo.files) {
    if (!/\bkey\s*:\s*["']|\battrs\s*:|\bcolumns\s*:|create(?:String|Integer|Float|Boolean|Datetime|Enum|Email|Url|Ip)Attribute|\[\s*\[\s*["'][a-z_]+["']\s*,\s*\d+/.test(ctx.text)) continue;

    // Scripts that coerce with !!a.required (or pass a literal false) treat an absent `required` as optional.
    const absentFalse = /!!\s*[A-Za-z_$][\w$]*\.required\b/.test(ctx.text) || /\b[a-z]+\.key\s*,\s*[a-z]+\.size(?:\s*\|\|\s*\d+)?\s*,\s*false\b/.test(ctx.text) ? false : undefined;
    // ---- (a) array literals of attribute specs --------------------------------------------------------------
    const arrRe = /(?:\battrs|\battributes|\bcolumns|\bindexes|\bindices)\s*:\s*\[|\[(?=\s*(?:\{\s*key\s*:|\[\s*["'][A-Za-z_]+["']\s*,\s*(?:\d+|\[)))/g;
    let m; const seen = new Set(); let fileHasArrays = false;
    while ((m = arrRe.exec(ctx.text))) {
      const open = ctx.text.indexOf("[", m.index + (m[0].endsWith("[") && m[0].length > 1 ? m[0].length - 1 : 0));
      if (open < 0 || seen.has(open)) continue;
      const close = matchClose(ctx.text, open);
      if (close < 0) continue;
      seen.add(open);
      fileHasArrays = true;
      const text = ctx.text.slice(open, close + 1);
      let value;
      try { value = evalWith(ctx, text); } catch (e) {
        if (/\btype\s*:\s*["'](?:string|integer|double|boolean|datetime|enum|key|unique)/.test(text) || /attrs|attributes|columns/.test(m[0])) failures.push({ file: rel, line: ctx.lineOf(open), reason: `not statically evaluable (${String(e.message).slice(0, 60)})` });
        continue;
      }
      const attrArr = isAttrArray(value);
      const idxArr = !attrArr && isIndexArray(value);
      const tupleAttrs = !attrArr && !idxArr && isTupleAttrArray(value);
      if (!attrArr && !idxArr && !tupleAttrs) continue;
      const owner = ownerOf(ctx, repo, open, attrArr ? "attrs" : "idx");
      if (!owner) { failures.push({ file: rel, line: ctx.lineOf(open), reason: "attribute list found but collection id not resolvable" }); continue; }
      const ref = (kind) => ({ file: rel, line: ctx.lineOf(open), kind });
      const c = get(owner.id);
      if (owner.how === "object") {
        const props = objProps(ctx, owner.objText);
        if (props.name && !c.meta.name) c.meta.name = props.name;
        for (const k of ["documentSecurity", "rowSecurity"]) if (typeof props[k] === "boolean") c.meta[k] = props[k];
        const perms = {};
        for (const k of ["permissions", "create", "read", "update", "delete"]) if (Array.isArray(props[k]) && props[k].every((x) => typeof x === "string")) perms[k] = props[k];
        if (Object.keys(perms).length) c.meta.permissions = { ...(c.meta.permissions || {}), ...perms, source: `${rel}:${owner.line}` };
      } else if (owner.how === "call" && owner.args[1]) {
        try { const nm = evalWith(ctx, owner.args[1].text); if (typeof nm === "string" && !c.meta.name) c.meta.name = nm; } catch { /* ignore */ }
      }
      const kind = owner.how === "object" ? "provision-script" : owner.how === "call" ? "provision-call" : owner.how === "single-const" ? "provision-single-const" : "provision-loop";
      if (attrArr) for (const a of value) { const n = normalizeAttr(a, {}, absentFalse); if (n) addAttr(owner.id, n, ref(kind)); }
      else if (tupleAttrs) for (const [name, size, required] of value) addAttr(owner.id, normalizeAttr({ key: name, type: "string", size, required: required === true }), ref("provision-tuple"));
      else for (const ix of value) addIndex(owner.id, normalizeIndex(ix), ref(kind));
    }

    // ---- (b) direct create<Type>Attribute(db, collection, key, ...) calls -----------------------------------
    const callRe = /\b(?:\w+\.)?create(String|Integer|Float|Boolean|Datetime|Enum|Email|Url|Ip)(?:Attribute|Column)\s*\(/g;
    while ((m = callRe.exec(ctx.text))) {
      const open = m.index + m[0].length - 1;
      const close = matchClose(ctx.text, open);
      if (close < 0) continue;
      const args = splitTopLevel(ctx.text.slice(open + 1, close)).map((a) => a.text.trim());
      if (args.length < 3) continue;
      let ai = 0; let obj = null;
      if (args[0].startsWith("{")) obj = Object.fromEntries(parseObjectEntries(args[0]).filter((e) => e.key).map((e) => [e.key, e.expr]));
      const colExpr = obj ? obj.collectionId ?? obj.tableId : args[1];
      const keyExpr = obj ? obj.key : args[2];
      const col = repo.resolveString(rel, colExpr || "");
      const key = repo.resolveString(rel, keyExpr || "");
      if (!col || !key) { if (!obj && !fileHasArrays) failures.push({ file: rel, line: ctx.lineOf(m.index), reason: "create-attribute call with dynamic collection/key and no attribute list in this file" }); continue; }
      const lit = (e) => (e === "true" ? true : e === "false" ? false : e !== undefined && /^-?\d+(\.\d+)?$/.test(e) ? Number(e) : undefined);
      const rest = obj ? null : args.slice(3);
      const type = m[1].toLowerCase();
      const spec = { key: key.value, type: type === "float" ? "double" : type };
      if (!obj) {
        const R = (i) => lit(rest[i]);
        if (type === "string") { spec.size = R(0); spec.required = R(1); spec.array = R(3) === true; }
        else if (type === "integer" || type === "float") { spec.required = R(0); spec.min = R(1); spec.max = R(2); spec.array = R(4) === true; }
        else if (type === "enum") { spec.required = R(1); try { spec.elements = evalWith(ctx, rest[0]); } catch { /* ignore */ } spec.array = R(3) === true; }
        else { spec.required = R(0); spec.array = R(2) === true; }
      } else {
        spec.size = lit(obj.size); spec.required = lit(obj.required); spec.array = lit(obj.array) === true;
      }
      void ai;
      addAttr(col.value, normalizeAttr(spec), { file: rel, line: ctx.lineOf(m.index), kind: "create-attribute-call" });
    }
  }
  return { collections, failures };
}

/** appwrite.json (CLI format): collections[] with attributes[]/indexes[], or tables[] with columns[]/indexes[]. */
export function parseAppwriteJson(json) {
  const out = new Map();
  let usedList = null;
  const lists = [["collections", "attributes"], ["tables", "columns"]];
  for (const [listKey, attrKey] of lists) {
    const list = json?.[listKey];
    if (!Array.isArray(list)) continue;
    usedList = listKey;
    for (const c of list) {
      const id = c.$id || c.id; if (!id) continue;
      const attrs = new Map();
      for (const a of c[attrKey] || c.attributes || c.columns || []) {
        const n = normalizeAttr({ key: a.key, type: a.type, size: a.size, required: a.required, default: a.default, array: a.array, min: a.min, max: a.max, elements: a.elements });
        if (n) attrs.set(n.name, n);
      }
      const indexes = (c.indexes || []).map((ix) => normalizeIndex({ key: ix.key, type: ix.type, attributes: ix.attributes ?? ix.columns, orders: ix.orders })).filter(Boolean);
      out.set(id, { id, name: c.name, documentSecurity: c.documentSecurity ?? c.rowSecurity, attrs, indexes });
    }
  }
  return { collections: out, listKey: usedList, functions: Array.isArray(json?.functions) ? json.functions.length : 0 };
}
