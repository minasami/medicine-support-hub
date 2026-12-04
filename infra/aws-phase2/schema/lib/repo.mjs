// Repo model: file listing, per-file constants/imports, and string resolution for collection ids.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { maskComments, makeLineIndex, readStatementExpr, matchClose, splitTopLevel, splitOperator, unquote } from "./scan.mjs";

const CODE_EXT = /\.(?:[cm]?js|jsx|ts|tsx)$/;
// Not scanned: tests/fixtures (fake data), generated output, vendored code, mockups, legacy non-Appwrite code,
// and this extractor itself.
const SKIP_PATH = [
  /(^|\/)node_modules\//, /(^|\/)\.git\//, /(^|\/)dist\//, /(^|\/)build\//, /^public\//, /^apps\/web\/public\//,
  /^supabase\//, /^artifacts\//, /^lib\/db\//, /^\.agents\//, /^docs\//, /^android\//,
  /\.test\.[cm]?[jt]sx?$/, /\.spec\.[cm]?[jt]sx?$/, /(^|\/)tests?\//, /(^|\/)__tests__\//, /rx-fake-appwrite/,
  /^infra\/aws-phase2\/schema\//,
];

export function listSourceFiles(root) {
  let files;
  try {
    const out = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    files = out.split("\0").filter(Boolean);
  } catch {
    files = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".git") walk(rel); } else files.push(rel);
      }
    };
    walk("");
  }
  return files.filter((f) => CODE_EXT.test(f) && !SKIP_PATH.some((re) => re.test(f))).sort();
}

const ENV_RE = /(?:process\.env|import\.meta\.env|env)\.([A-Z][A-Z0-9_]*)/g;

export function envNames(expr) {
  const out = new Set();
  for (const m of expr.matchAll(ENV_RE)) out.add(m[1]);
  for (const m of expr.matchAll(/(?:process\.env|import\.meta\.env|env)\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g)) out.add(m[1]);
  return [...out];
}

/** Parse the top-level entries of an object literal text ("{...}") into [{key, expr, spread, start}]. */
export function parseObjectEntries(objText) {
  const body = objText.trim().replace(/^\{/, "").replace(/\}$/, "");
  const base = objText.indexOf("{") + 1;
  const entries = [];
  for (const part of splitTopLevel(body)) {
    const t = part.text.trim();
    if (!t) continue;
    const start = base + part.start + (part.text.length - part.text.trimStart().length);
    if (t.startsWith("...")) { entries.push({ spread: t.slice(3).trim(), start }); continue; }
    let m = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*:\s*([\s\S]*)$/.exec(t);
    if (m) { entries.push({ key: m[1] ?? m[2] ?? m[3], expr: m[4].trim(), start }); continue; }
    m = /^([A-Za-z_$][\w$]*)$/.exec(t);
    if (m) { entries.push({ key: m[1], expr: m[1], shorthand: true, start }); continue; }
    m = /^\[/.test(t);
    if (m) { entries.push({ computed: t, start }); continue; }
    // method / getter shorthand: key(...) {...}
    m = /^(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/.exec(t);
    if (m) entries.push({ key: m[1], expr: "function", method: true, start });
  }
  return entries;
}

function stripWrappers(expr) {
  let t = expr.trim();
  for (let k = 0; k < 6; k++) {
    const before = t;
    t = t.replace(/\s+(?:as\s+const|satisfies\s+[\w<>\[\], ]+|as\s+[A-Z][\w<>\[\]| ]*)$/s, "").trim();
    const f = /^Object\.freeze\(([\s\S]*)\)$/.exec(t);
    if (f && matchClose(t, t.indexOf("(")) === t.length - 1) t = f[1].trim();
    if (t.startsWith("(") && matchClose(t, 0) === t.length - 1) t = t.slice(1, -1).trim();
    if (t === before) break;
  }
  return t;
}

export class FileCtx {
  constructor(rel, src) {
    this.rel = rel;
    this.src = src;
    this.text = maskComments(src);
    this.lineOf = makeLineIndex(src);
    this.consts = new Map(); // name -> { expr, start }
    this.imports = new Map(); // local name -> { from, imported }
    this.exports = new Set();
    this.#scanConsts();
    this.#scanImports();
  }

  #scanConsts() {
    const re = /(?:^|[\s;{}(])(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=(?!=)/g;
    let m;
    while ((m = re.exec(this.text))) {
      const from = m.index + m[0].length;
      const expr = readStatementExpr(this.text, from).trim();
      const name = m[2];
      if (!this.consts.has(name)) this.consts.set(name, { expr, start: from });
      if (m[1]) this.exports.add(name);
      // Do not skip ahead: nested declarations (inside functions) are also useful.
    }
  }

  #scanImports() {
    const re = /import\s+(?:type\s+)?(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g;
    let m;
    while ((m = re.exec(this.text))) {
      const from = m[3];
      if (m[1]) this.imports.set(m[1], { from, imported: "default" });
      if (m[2]) {
        for (const spec of m[2].split(",")) {
          const mm = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(spec);
          if (mm) this.imports.set(mm[2] || mm[1], { from, imported: mm[1] });
        }
      }
    }
  }
}

export class Repo {
  constructor(root) {
    this.root = root;
    this.files = new Map();
    for (const rel of listSourceFiles(root)) {
      let src;
      try { src = fs.readFileSync(path.join(root, rel), "utf8"); } catch { continue; }
      if (src.length > 3_000_000) continue;
      this.files.set(rel, new FileCtx(rel, src));
    }
    this.envRefs = new Map(); // collection-ish env var -> Set(ids)
  }

  resolveImport(fromFile, spec) {
    let base;
    if (spec.startsWith("@/")) base = `apps/web/src/${spec.slice(2)}`; // vite/tsconfig alias used by apps/web
    else if (spec.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
    else return null;
    const cands = [base, `${base}.js`, `${base}.mjs`, `${base}.ts`, `${base}.tsx`, `${base}/index.js`, `${base}/index.ts`, base.replace(/\.js$/, ".ts"), base.replace(/\.mjs$/, ".mts")];
    return cands.find((c) => this.files.has(c)) || null;
  }

  /** Find the definition of identifier `name` visible from `file`: {file, expr} or null. */
  lookup(file, name, depth = 0) {
    const ctx = this.files.get(file);
    if (!ctx || depth > 4) return null;
    if (ctx.consts.has(name)) return { file, ...ctx.consts.get(name) };
    const imp = ctx.imports.get(name);
    if (imp) {
      const target = this.resolveImport(file, imp.from);
      if (target) return this.lookup(target, imp.imported === "default" ? name : imp.imported, depth + 1);
    }
    return null;
  }

  /**
   * Resolve an expression to a string value when it is a literal, a constant, `env || "literal"`, or `OBJ.key`.
   * Returns { value, env: [names] } or null.
   */
  resolveString(file, expr, depth = 0) {
    if (depth > 6) return null;
    let t = stripWrappers(expr);
    const lit = unquote(t);
    if (lit !== null) return { value: lit, env: [] };
    for (const op of ["||", "??"]) {
      const parts = splitOperator(t, op);
      if (parts.length > 1) {
        const envs = envNames(parts.slice(0, -1).join(" "));
        const last = this.resolveString(file, parts[parts.length - 1], depth + 1);
        if (last) return { value: last.value, env: [...envs, ...last.env] };
        return null;
      }
    }
    // String(x).trim() / x.trim()
    const trim = /^(?:String\()?([\s\S]+?)\)?\.trim\(\)$/.exec(t);
    if (trim) return this.resolveString(file, trim[1], depth + 1);
    const str = /^String\(([\s\S]+)\)$/.exec(t);
    if (str) return this.resolveString(file, str[1], depth + 1);
    let m = /^([A-Za-z_$][\w$]*)$/.exec(t);
    if (m) {
      const def = this.lookup(file, m[1]);
      if (def) return this.resolveString(def.file, def.expr, depth + 1);
      return null;
    }
    m = /^([A-Za-z_$][\w$]*)\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(["'])([^"']+)\3\s*\])$/.exec(t);
    if (m) {
      const key = m[2] ?? m[4];
      const def = this.lookup(file, m[1]);
      if (!def) return null;
      const obj = stripWrappers(def.expr);
      if (!obj.startsWith("{")) return null;
      for (const e of parseObjectEntries(obj)) {
        if (e.key === key) return this.resolveString(def.file, e.expr, depth + 1);
      }
      return null;
    }
    return null;
  }

  /** Object literal text for identifier `name` (local const, or the last assignment before `before`). */
  findObjectLiteral(file, name, before) {
    const ctx = this.files.get(file);
    if (!ctx) return null;
    const re = new RegExp(`(?:const|let|var)\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=;\\n]+)?=\\s*(?=\\{)|(?:^|[^.\\w$])${name.replace(/\$/g, "\\$")}\\s*=\\s*(?=\\{)`, "g");
    let best = null; let m;
    const limit = before ?? ctx.text.length;
    while ((m = re.exec(ctx.text)) && m.index < limit) {
      const open = ctx.text.indexOf("{", m.index + m[0].length - 1);
      const close = matchClose(ctx.text, open);
      if (close > 0) best = { text: ctx.text.slice(open, close + 1), start: open, file };
    }
    if (best) return best;
    const def = this.lookup(file, name);
    if (def && def.file !== file) {
      const t = stripWrappers(def.expr);
      if (t.startsWith("{")) return { text: t, start: def.start, file: def.file };
    }
    return null;
  }
}
