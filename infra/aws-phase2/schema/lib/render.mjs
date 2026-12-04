// Renderers: Markdown summary and Postgres DDL draft, both from the collections.json model.
const RESERVED = new Set("all analyse analyze and any array as asc asymmetric authorization binary both case cast check collate collation column concurrently constraint create cross current_catalog current_date current_role current_schema current_time current_timestamp current_user default deferrable desc distinct do else end except false fetch for foreign freeze from full grant group having ilike in initially inner intersect into is isnull join lateral leading left like limit localtime localtimestamp natural not notnull null offset on only or order outer overlaps placing primary references returning right select session_user similar some symmetric table tablesample then to trailing true union unique user using variadic verbose when where window with".split(" "));

export const SYS_COLS = { id: "_id", seq: "_seq", created: "_created_at", updated: "_updated_at", perms: "_permissions", extra: "_extra" };

export function ident(name) {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

export function pgType(a) {
  const arr = a.array ? "[]" : "";
  const declared = a.confidence === "declared" || a.confidence === "documented";
  let base; let note = "";
  switch (a.type) {
    case "string": base = "text"; if (a.size) note = `appwrite string(${a.size})`; break;
    case "email": case "url": case "ip": base = "text"; note = `appwrite ${a.type}`; break;
    case "enum": base = "text"; note = `appwrite enum ${JSON.stringify(a.elements || [])}`; break;
    case "integer": base = "bigint"; break;
    case "double": base = "double precision"; break;
    case "boolean": base = "boolean"; break;
    case "datetime": base = declared ? "timestamptz" : "text"; if (!declared) note = "inferred datetime (ISO strings); confirm, then ALTER TYPE timestamptz"; break;
    case "number": base = "numeric"; note = "inferred number: integer vs double unknown"; break;
    case "relationship": base = "text"; note = "appwrite relationship"; break;
    default: base = "jsonb"; note = "TYPE UNKNOWN: confirm in console"; return { sql: "jsonb", note: a.array ? `${note} (array?)` : note };
  }
  return { sql: base + arr, note };
}

export function renderDdl(model, { schema = "msh_draft", strictNotNull = false } = {}) {
  const L = [];
  L.push("-- =====================================================================================================");
  L.push("-- DRAFT Postgres DDL generated from infra/aws-phase2/schema/collections.json (static repo analysis).");
  L.push("-- NOT confirmed against the Appwrite console. Appwrite reads are locked until 2026-12-27 02:00 Cairo.");
  L.push("-- After the console unlocks: export the real schema, run `extract-schema.mjs --compare <export>`, fix the");
  L.push("-- differences, then regenerate. Do NOT apply this file to any database as-is.");
  L.push("--");
  L.push("-- Conventions");
  L.push(`--   * one table per collection in schema ${schema}; tables are named after the Appwrite collection id`);
  L.push(`--   * system columns: ${SYS_COLS.id} (Appwrite $id, PK), ${SYS_COLS.seq} ($sequence), ${SYS_COLS.created} ($createdAt),`);
  L.push(`--     ${SYS_COLS.updated} ($updatedAt), ${SYS_COLS.perms} ($permissions, jsonb), ${SYS_COLS.extra} (jsonb: any attribute not mapped below)`);
  L.push("--   * columns are nullable unless --strict-not-null is used; Appwrite 'required' is shown as a comment, so a load");
  L.push("--     cannot fail on a row we have not seen. Add NOT NULL after the data is loaded and verified.");
  L.push("--   * type confidence is in each comment: declared = from a provision script / appwrite.json; inferred = from code;");
  L.push("--     unknown types are jsonb (accepts any JSON value; narrow after confirming).");
  L.push("--   * foreign keys are intentionally absent (Appwrite has none; references are plain string ids).");
  L.push("-- =====================================================================================================");
  L.push("");
  L.push(`CREATE SCHEMA IF NOT EXISTS ${ident(schema)};`);
  L.push("");
  const warnings = [];
  for (const c of model.collections) {
    const table = `${ident(schema)}.${ident(c.id)}`;
    if (c.id.length > 63) warnings.push(`${c.id}: table name longer than 63 chars`);
    L.push(`-- ---- ${c.id}  [${c.status}${c.name ? `; "${c.name}"` : ""}]`);
    if (c.in_phase1_rds) L.push(`-- NOTE: already loaded by phase 1 as ${c.in_phase1_rds}. A typed table here is optional (decide in the phase 2 API PR).`);
    if (c.status === "id-only") L.push("-- Only the collection id is known from code. All attributes will land in _extra until the schema is confirmed.");
    if (c.status === "documented") L.push("-- Schema comes from docs/*schema*.md (hand-written, may have drifted) plus code usage; no provision script declares it.");
    if (c.attributes.length && c.status === "usage-only") L.push("-- No declared schema in the repo: every column below is inferred from code usage.");
    const cols = [];
    cols.push(`  ${SYS_COLS.id} text PRIMARY KEY`);
    cols.push(`  ${SYS_COLS.seq} bigint`);
    cols.push(`  ${SYS_COLS.created} timestamptz`);
    cols.push(`  ${SYS_COLS.updated} timestamptz`);
    cols.push(`  ${SYS_COLS.perms} jsonb NOT NULL DEFAULT '[]'::jsonb`);
    const used = new Set(Object.values(SYS_COLS));
    const lowerSeen = new Map();
    const mapped = new Set();
    for (const a of c.attributes) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(a.name) || a.name.length > 63) { warnings.push(`${c.id}.${a.name}: unusable column name, left to _extra`); continue; }
      if (used.has(a.name)) { warnings.push(`${c.id}.${a.name}: collides with a system column, left to _extra`); continue; }
      const low = a.name.toLowerCase();
      if (lowerSeen.has(low) && lowerSeen.get(low) !== a.name) warnings.push(`${c.id}: attributes "${lowerSeen.get(low)}" and "${a.name}" differ only by case`);
      lowerSeen.set(low, a.name);
      const t = pgType(a);
      const notNull = strictNotNull && a.required === true ? " NOT NULL" : "";
      const bits = [a.confidence];
      if (a.required === true) bits.push("required in appwrite");
      else if (a.required === "unknown") bits.push("required: unknown");
      if (t.note) bits.push(t.note);
      if (a.conflicts?.length) bits.push(`CONFLICT: ${a.conflicts.map((x) => `${x.field} ${x.a} vs ${x.b}`).join("; ")}`);
      cols.push(`  ${ident(a.name)} ${t.sql}${notNull} -- ${bits.join("; ")}`);
      used.add(a.name); mapped.add(a.name);
    }
    cols.push(`  ${SYS_COLS.extra} jsonb NOT NULL DEFAULT '{}'::jsonb`);
    // commas go before the trailing comment
    const body = cols.map((line, i) => {
      const [def, ...cm] = line.split(" -- ");
      return `${def}${i < cols.length - 1 ? "," : ""}${cm.length ? ` -- ${cm.join(" -- ")}` : ""}`;
    });
    L.push(`CREATE TABLE ${table} (`);
    L.push(...body);
    L.push(");");
    const colMap = (n) => ({ $id: SYS_COLS.id, $createdAt: SYS_COLS.created, $updatedAt: SYS_COLS.updated, $sequence: SYS_COLS.seq }[n] || (mapped.has(n) ? n : null));
    for (const ix of c.indexes) {
      const cols2 = ix.attributes.map(colMap);
      const name = `${c.id}_${ix.key}`.replace(/[^a-z0-9_]/gi, "_").slice(0, 63);
      if (cols2.some((x) => !x)) { L.push(`-- skipped index ${ix.key}: references attribute(s) not mapped to a column (${ix.attributes.join(", ")})`); continue; }
      const orders = ix.orders || [];
      const spec = cols2.map((x, i) => `${ident(x)}${String(orders[i] || "").toUpperCase() === "DESC" ? " DESC" : ""}`).join(", ");
      if (ix.type === "fulltext") { L.push(`-- appwrite fulltext index ${ix.key} on (${ix.attributes.join(", ")}). Postgres equivalent decided in phase 2 (GIN to_tsvector / pg_trgm):`); L.push(`-- CREATE INDEX ${ident(name)} ON ${table} USING gin (to_tsvector('simple', ${ident(cols2[0])}));`); continue; }
      L.push(`CREATE ${ix.type === "unique" ? "UNIQUE " : ""}INDEX ${ident(name)} ON ${table} (${spec});${ix.type === "unique" ? "" : ""}`);
    }
    L.push("");
  }
  if (warnings.length) { L.push("-- ---- warnings"); for (const w of warnings) L.push(`-- ${w}`); L.push(""); }
  return L.join("\n");
}

const md = (s) => String(s).replace(/\|/g, "\\|");
const ref = (r) => String(r).replace(/ \[[^\]]*\]$/, "");

export function renderMarkdown(model) {
  const L = [];
  const cs = model.collections;
  const by = (s) => cs.filter((c) => c.status === s);
  L.push("# Appwrite collections extracted from the repo (draft)");
  L.push("");
  L.push("> Generated by `infra/aws-phase2/schema/extract-schema.mjs`. Do not edit by hand: re-run it (`node infra/aws-phase2/schema/extract-schema.mjs`).");
  L.push("> Static analysis only: no Appwrite call was made. **Every row is a draft to be confirmed against the console after 2026-12-27 02:00 Cairo** (`--compare`).");
  L.push("");
  L.push(`- Collections found: **${cs.length}** (declared in scripts: ${by("declared").length}, documented in docs only: ${by("documented").length}, usage-only: ${by("usage-only").length}, id-only: ${by("id-only").length})`);
  L.push(`- Attributes: ${cs.reduce((n, c) => n + c.attributes.length, 0)} total, ${cs.reduce((n, c) => n + c.attribute_counts.declared, 0)} declared, ${cs.reduce((n, c) => n + c.attribute_counts.documented, 0)} documented, ${cs.reduce((n, c) => n + c.attribute_counts.inferred, 0)} inferred, ${cs.reduce((n, c) => n + c.attribute_counts.unknown_type, 0)} with unknown type`);
  L.push(`- Files scanned: ${model.scan.files_scanned}; document-API call sites: ${model.scan.call_sites} (${model.scan.call_sites_resolved} resolved to a collection id, ${model.scan.call_sites_unresolved} dynamic)`);
  L.push(`- appwrite.json: ${model.scan.appwrite_json.present ? `present, ${model.scan.appwrite_json.collections} collection/table definitions, ${model.scan.appwrite_json.functions} functions` : "not present"}${model.scan.appwrite_json.present && !model.scan.appwrite_json.collections ? " (functions only: it declares no collections)" : ""}`);
  L.push("");
  L.push("Confidence: **declared** = written as data in a provision script or `appwrite.json`; **documented** = column table in `docs/*schema*.md` (hand-written, may be stale); **inferred-medium** = type of values the code writes; **inferred-low** = only seen in a query; **unknown** = no usable evidence (`jsonb` in the DDL draft). Required-ness is only ever `true`/`false` when declared; otherwise `unknown`.");
  L.push("");
  L.push("## Summary");
  L.push("");
  L.push("| collection | status | attrs | declared | documented | inferred | unknown type | indexes | phase 1 RDS |");
  L.push("|---|---|---:|---:|---:|---:|---:|---:|---|");
  for (const c of cs) L.push(`| \`${c.id}\` | ${c.status} | ${c.attributes.length} | ${c.attribute_counts.declared} | ${c.attribute_counts.documented} | ${c.attribute_counts.inferred} | ${c.attribute_counts.unknown_type} | ${c.indexes.length} | ${c.in_phase1_rds ? "yes" : ""} |`);
  L.push("");
  L.push("## Collections");
  for (const c of cs) {
    L.push("");
    L.push(`### \`${c.id}\` (${c.status})${c.name ? ` - ${md(c.name)}` : ""}`);
    const meta = [];
    if (c.row_security !== "unknown") meta.push(`row/document security: ${c.row_security}`);
    if (c.permissions !== "unknown") meta.push(`permissions in script: \`${JSON.stringify(Object.fromEntries(Object.entries(c.permissions).filter(([k]) => k !== "source")))}\``);
    if (c.usage?.api_calls) { const calls = Object.entries(c.usage.api_calls).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", "); if (calls) meta.push(`code call sites: ${calls}`); }
    if (c.usage?.env_vars?.length) meta.push(`env var(s) naming this collection: ${c.usage.env_vars.map((e) => `\`${e}\``).join(", ")}`);
    if (c.in_phase1_rds) meta.push(`already in RDS via phase 1 as ${c.in_phase1_rds}`);
    if (c.usage?.opaque_writes) meta.push(`${c.usage.opaque_writes} write call(s) with a payload that could not be read statically (more attributes may exist)`);
    if (meta.length) L.push("", ...meta.map((m) => `- ${m}`));
    if (!c.attributes.length) { L.push("", "_No attributes known from code. Collection id only._"); }
    else {
      L.push("", "| attribute | type | required | confidence | evidence |", "|---|---|---|---|---|");
      for (const a of c.attributes) {
        const type = `${a.type}${a.array ? "[]" : ""}${a.size ? `(${a.size})` : ""}${a.type_hint ? ` (name hint: ${a.type_hint})` : ""}${a.type_candidates ? ` (saw: ${a.type_candidates.join("/")})` : ""}`;
        const ev = a.sources.slice(0, 2).map(ref).join(", ") + (((a.sources_total ?? a.sources.length) > 2) ? ` +${(a.sources_total ?? a.sources.length) - 2}` : "");
        L.push(`| \`${a.name}\` | ${md(type)} | ${a.required} | ${a.confidence}${a.conflicts?.length ? " (CONFLICT)" : ""} | ${md(ev)} |`);
      }
    }
    if (c.indexes.length) L.push("", `Indexes (declared): ${c.indexes.map((ix) => `\`${ix.key}\` ${ix.type}(${ix.attributes.join(", ")})`).join("; ")}`);
    const conflicts = c.attributes.filter((a) => a.conflicts?.length);
    if (conflicts.length) { L.push("", "Conflicts to resolve in the console:"); for (const a of conflicts) for (const x of a.conflicts) L.push(`- \`${a.name}\`: ${x.field} ${x.a} vs ${x.b} (${x.at})`); }
  }
  L.push("", "## Documented tables with no matching collection in code", "");
  L.push(model.documented_only.length ? model.documented_only.map((x) => `- \`${x}\` (docs/*schema*.md describes it, but no code references it; not treated as a collection)`).join("\n") : "None.");
  L.push("", "## Parse gaps", "");
  if (!model.parse_gaps.length) L.push("None.");
  for (const g of model.parse_gaps.slice(0, 60)) L.push(`- ${g.file}:${g.line} - ${md(g.reason)}`);
  if (model.parse_gaps.length > 60) L.push(`- ... ${model.parse_gaps.length - 60} more (see collections.json)`);
  L.push("", "## Dynamic collection references (not attributed to any collection)", "");
  if (!model.unresolved_refs.length) L.push("None.");
  for (const g of model.unresolved_refs.slice(0, 60)) L.push(`- ${g.file}:${g.line} \`${g.api}\` ${g.collection_expr ? `(\`${md(g.collection_expr)}\`)` : ""} - ${md(g.reason)}`);
  if (model.unresolved_refs.length > 60) L.push(`- ... ${model.unresolved_refs.length - 60} more (see collections.json)`);
  L.push("");
  return L.join("\n");
}
