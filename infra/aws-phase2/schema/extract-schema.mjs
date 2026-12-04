#!/usr/bin/env node
// Static Appwrite schema extractor for the AWS migration (phase 2, item 2).
//   node infra/aws-phase2/schema/extract-schema.mjs                 # scan repo -> collections.json + collections.md
//   node infra/aws-phase2/schema/extract-schema.mjs --check         # exit 1 if the committed outputs are stale
//   node infra/aws-phase2/schema/extract-schema.mjs --ddl           # collections.json -> ddl-draft.sql (Postgres draft)
//   node infra/aws-phase2/schema/extract-schema.mjs --compare FILE  # diff against a console export (appwrite.json format)
// Reads source files only. Makes no network or Appwrite calls and executes no repo code (pure helper
// expressions in provision scripts are evaluated inside an empty node:vm context).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Repo } from "./lib/repo.mjs";
import { extractDeclaredFromRepo, parseAppwriteJson } from "./lib/declared.mjs";
import { extractUsage } from "./lib/usage.mjs";
import { extractDocumented } from "./lib/docs.mjs";
import { mergeEvidence, compareWithConsole, SYSTEM_ATTRIBUTES } from "./lib/merge.mjs";
import { renderDdl, renderMarkdown } from "./lib/render.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_VERSION = 1;

export function readPhase1Tables(root) {
  try {
    const src = fs.readFileSync(path.join(root, "infra/aws-phase1/sync/index.mjs"), "utf8");
    const m = /const\s+TABLES\s*=\s*\(process\.env\.TABLES\s*\|\|\s*'([^']+)'\)/.exec(src);
    if (m) return new Set(m[1].split(",").map((s) => s.trim()).filter(Boolean));
  } catch { /* not present */ }
  return new Set();
}

export function extractModel(root, { appwriteJsonPath } = {}) {
  const repo = new Repo(root);
  const declared = extractDeclaredFromRepo(repo);
  const usage = extractUsage(repo);
  let appwriteJson = null;
  const ajPath = appwriteJsonPath || path.join(root, "appwrite.json");
  let ajPresent = false;
  if (fs.existsSync(ajPath)) {
    ajPresent = true;
    try { appwriteJson = parseAppwriteJson(JSON.parse(fs.readFileSync(ajPath, "utf8"))); } catch { appwriteJson = null; }
  }
  const documented = extractDocumented(root);
  const collections = mergeEvidence({ declared, usage, appwriteJson, phase1Tables: readPhase1Tables(root), documented });
  const known = new Set(collections.map((c) => c.id));
  return {
    schema_version: SCHEMA_VERSION,
    generator: "infra/aws-phase2/schema/extract-schema.mjs",
    status: "DRAFT: derived statically from the repo. Not confirmed against the Appwrite console (locked until 2026-12-27 02:00 Cairo).",
    database_id: "medicine_support_hub",
    system_attributes: SYSTEM_ATTRIBUTES,
    scan: {
      files_scanned: repo.files.size,
      call_sites: usage.stats.callSites,
      call_sites_resolved: usage.stats.resolved,
      call_sites_unresolved: usage.stats.unresolved,
      appwrite_json: { present: ajPresent, collections: appwriteJson ? appwriteJson.collections.size : 0, functions: appwriteJson ? appwriteJson.functions : 0 },
    },
    collections,
    documented_only: [...documented.keys()].filter((id) => !known.has(id)).sort(),
    parse_gaps: declared.failures.sort((a, b) => (a.file + String(a.line).padStart(6, "0") < b.file + String(b.line).padStart(6, "0") ? -1 : 1)),
    unresolved_refs: usage.unresolved.sort((a, b) => (a.file + String(a.line).padStart(6, "0") < b.file + String(b.line).padStart(6, "0") ? -1 : 1)),
  };
}

const stable = (model) => `${JSON.stringify(model, (k, v) => (v instanceof Set ? [...v] : v), 2)}\n`;

function parseArgs(argv) {
  const o = { root: path.resolve(HERE, "../../.."), outDir: HERE, mode: "scan", schema: "msh_draft", strictNotNull: false, stdout: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const next = () => argv[++i];
    if (a === "--root") o.root = path.resolve(next());
    else if (a === "--out-dir") o.outDir = path.resolve(next());
    else if (a === "--check") o.mode = "check";
    else if (a === "--ddl") o.mode = "ddl";
    else if (a === "--compare") { o.mode = "compare"; o.compareFile = path.resolve(next()); }
    else if (a === "--appwrite-json") o.appwriteJson = path.resolve(next());
    else if (a === "--in") o.inFile = path.resolve(next());
    else if (a === "--schema") o.schema = next();
    else if (a === "--strict-not-null") o.strictNotNull = true;
    else if (a === "--stdout") o.stdout = true;
    else if (a === "--help" || a === "-h") o.mode = "help";
    else throw new Error(`unknown argument: ${a}`);
  }
  return o;
}

export function main(argv) {
  const o = parseArgs(argv);
  const jsonPath = path.join(o.outDir, "collections.json");
  const mdPath = path.join(o.outDir, "collections.md");
  const ddlPath = path.join(o.outDir, "ddl-draft.sql");
  if (o.mode === "help") {
    console.log("usage: extract-schema.mjs [--root DIR] [--out-dir DIR] [--appwrite-json FILE] | --check | --ddl [--in collections.json] [--schema NAME] [--strict-not-null] [--stdout] | --compare CONSOLE_EXPORT.json");
    return 0;
  }
  if (o.mode === "ddl") {
    const model = JSON.parse(fs.readFileSync(o.inFile || jsonPath, "utf8"));
    const sql = `${renderDdl(model, { schema: o.schema, strictNotNull: o.strictNotNull })}\n`;
    if (o.stdout) process.stdout.write(sql); else { fs.writeFileSync(ddlPath, sql); console.log(`wrote ${path.relative(process.cwd(), ddlPath)}`); }
    return 0;
  }
  if (o.mode === "compare") {
    const model = fs.existsSync(o.inFile || jsonPath) ? JSON.parse(fs.readFileSync(o.inFile || jsonPath, "utf8")) : extractModel(o.root);
    const consoleParsed = parseAppwriteJson(JSON.parse(fs.readFileSync(o.compareFile, "utf8")));
    if (!consoleParsed.collections.size) { console.error("compare file has no collections[]/tables[] definitions"); return 2; }
    const report = compareWithConsole(model.collections, consoleParsed);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.only_in_console.length || report.collections.length ? 1 : 0;
  }
  const model = extractModel(o.root, { appwriteJsonPath: o.appwriteJson });
  const json = stable(model);
  const md = `${renderMarkdown(model)}`;
  const ddl = `${renderDdl(model, { schema: o.schema, strictNotNull: o.strictNotNull })}\n`;
  if (o.mode === "check") {
    const stale = [];
    const cmp = (p, content) => { if (!fs.existsSync(p) || fs.readFileSync(p, "utf8") !== content) stale.push(path.relative(process.cwd(), p)); };
    cmp(jsonPath, json); cmp(mdPath, md); cmp(ddlPath, ddl);
    if (stale.length) { console.error(`stale (re-run extract-schema.mjs and --ddl): ${stale.join(", ")}`); return 1; }
    console.log(`up to date: ${model.collections.length} collections`);
    return 0;
  }
  fs.mkdirSync(o.outDir, { recursive: true });
  fs.writeFileSync(jsonPath, json);
  fs.writeFileSync(mdPath, md);
  fs.writeFileSync(ddlPath, ddl);
  console.log(`wrote ${model.collections.length} collections (${["declared", "documented", "usage-only", "id-only"].map((s) => `${model.collections.filter((c) => c.status === s).length} ${s}`).join(", ")}) to ${path.relative(process.cwd(), o.outDir) || "."}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 2; }
}
