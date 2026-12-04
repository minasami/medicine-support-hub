// Documented schemas: column tables in docs/*schema*.md. Hand-written, so lower confidence than provision scripts
// ("documented"), and they only ever enrich collections that the code also references.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ID_RE = /^[a-z][a-z0-9_]{2,63}$/;

function listDocs(root) {
  let files = [];
  try {
    files = execFileSync("git", ["-C", root, "ls-files", "-z", "docs"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  } catch {
    try { files = fs.readdirSync(path.join(root, "docs")).map((f) => `docs/${f}`); } catch { files = []; }
  }
  return files.filter((f) => /^docs\/[^/]*schema[^/]*\.md$/i.test(f)).sort();
}

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

function mapType(raw) {
  const t = raw.toLowerCase().replace(/`/g, "");
  if (/string\[\]|\barray\b/.test(t)) return { type: "string", array: true };
  const m = /\b(string|integer|int|double|float|boolean|bool|datetime|timestamp|enum|email|url|json)\b/.exec(t);
  if (!m) return null;
  const map = { int: "integer", float: "double", bool: "boolean", timestamp: "datetime", json: "string" };
  return { type: map[m[1]] || m[1] };
}

export function extractDocumented(root) {
  const out = new Map(); // id -> Map(name -> attr)
  for (const file of listDocs(root)) {
    let lines;
    try { lines = fs.readFileSync(path.join(root, file), "utf8").split("\n"); } catch { continue; }
    let current = null; let currentLine = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      if (h) {
        const tick = [...h[2].matchAll(/`([^`]+)`/g)].map((x) => x[1]).find((x) => ID_RE.test(x));
        if (tick) { current = tick; currentLine = i + 1; }
        continue;
      }
      if (!current || !/^\s*\|/.test(line)) continue;
      const head = cells(line);
      if (!/^(column|attribute|field|key)/i.test(head[0] || "") || !head.some((c) => /^type$/i.test(c))) continue;
      const ti = head.findIndex((c) => /^type$/i.test(c));
      const si = head.findIndex((c) => /^size$/i.test(c));
      const ri = head.findIndex((c) => /^required$/i.test(c));
      const di = head.findIndex((c) => /^default$/i.test(c));
      let j = i + 2; // skip separator
      const attrs = out.get(current) || new Map();
      for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
        const row = cells(lines[j]);
        const name = (row[0] || "").replace(/`/g, "").replace(/\s*\(.*$/, "").trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
        const ty = mapType(row[ti] || "");
        if (!ty) continue;
        const a = { name, ...ty };
        const size = si >= 0 ? Number(row[si]) : NaN;
        if (Number.isFinite(size) && size > 0 && ty.type === "string") a.size = size;
        if (ri >= 0) { const r = (row[ri] || "").toLowerCase(); a.required = /^(yes|true)/.test(r) ? true : /^(no|false)/.test(r) ? false : "unknown"; }
        else if (/nullable/i.test(row[ti] || "")) a.required = false;
        else a.required = "unknown";
        if (di >= 0 && row[di] && !/^[—-]?$/.test(row[di]) && ty.type !== "string") { const n = Number(row[di]); if (Number.isFinite(n)) a.default = n; else if (/^(true|false)$/.test(row[di])) a.default = row[di] === "true"; }
        a.source = { file, line: j + 1, kind: "docs-table" };
        if (!attrs.has(name)) attrs.set(name, a);
      }
      out.set(current, attrs);
      i = j - 1;
      void currentLine;
    }
  }
  return out;
}
