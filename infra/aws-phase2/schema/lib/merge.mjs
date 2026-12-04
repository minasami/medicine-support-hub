// Merge declared + usage evidence into the per-collection model written to collections.json.
const SYSTEM_ATTRIBUTES = ["$id", "$createdAt", "$updatedAt", "$permissions", "$sequence"];

function pickInferredType(a) {
  const keys = [...a.types.keys()];
  if (!keys.length) return { type: "unknown", confidence: "unknown", basis: a.hint ? `no typed value seen; name suggests ${a.hint}` : "no typed value seen", candidates: [] };
  const bases = new Set(keys.map((k) => k.replace("[]", "")));
  const arrays = new Set(keys.map((k) => k.endsWith("[]")));
  if (bases.size > 1 || arrays.size > 1) return { type: "unknown", confidence: "unknown", basis: "conflicting value types in code", candidates: keys.sort() };
  const base = [...bases][0];
  return { type: base, array: arrays.has(true) || undefined, confidence: a.written.create + a.written.update + a.written.upsert > 0 ? "inferred-medium" : "inferred-low", basis: "type of values written in code", candidates: keys };
}

const sortRefs = (refs) => refs.slice().sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line));

export function mergeEvidence({ declared, usage, appwriteJson, phase1Tables, documented = new Map() }) {
  const ids = new Set([...declared.collections.keys(), ...usage.collections.keys(), ...(appwriteJson ? appwriteJson.collections.keys() : [])]);
  const out = [];
  for (const id of [...ids].sort()) {
    const d = declared.collections.get(id);
    const u = usage.collections.get(id);
    const aj = appwriteJson?.collections.get(id);
    const attrs = [];
    const have = new Map();
    const push = (a) => { have.set(a.name, a); attrs.push(a); };
    // 1. appwrite.json (strongest), 2. provision scripts
    if (aj) for (const a of aj.attrs.values()) push({ ...a, confidence: "declared", sources: [{ file: "appwrite.json", line: 0, kind: "appwrite.json" }] });
    if (d) for (const a of d.attrs.values()) if (!have.has(a.name)) push({ ...a, confidence: "declared", sources: sortRefs(a.sources) });
    const declaredCount = attrs.length;
    // 3. documented attributes (docs/*schema*.md), only where nothing is declared
    const doc = documented.get(id);
    if (doc) {
      for (const da of doc.values()) {
        const prior = have.get(da.name);
        if (prior) {
          if (prior.confidence === "declared" && (prior.type !== da.type || (da.size && prior.size && prior.size !== da.size))) (prior.conflicts ||= []).push({ field: "docs", a: `${prior.type}${prior.size ? `(${prior.size})` : ""}`, b: `docs say ${da.type}${da.size ? `(${da.size})` : ""}`, at: `${da.source.file}:${da.source.line}` });
          continue;
        }
        const { source, ...rest } = da;
        push({ ...rest, confidence: "documented", sources: [source] });
      }
    }
    // 4. usage-only attributes
    if (u) {
      for (const ua of [...u.attrs.values()].sort((x, y) => (x.name < y.name ? -1 : 1))) {
        const prior = have.get(ua.name);
        const refs = sortRefs(ua.refs).slice(0, 8);
        const usageInfo = { writes: ua.written, queried_with: [...ua.queried].sort() };
        if (prior) {
          prior.usage = usageInfo;
          prior.sources = [...prior.sources, ...refs.map((r) => ({ ...r }))].slice(0, 14);
          // flag disagreement between declared type and values written in code (never overrides the declaration)
          const inf = pickInferredType(ua);
          const comp = { string: ["string", "enum", "email", "url", "ip", "datetime"], integer: ["number"], double: ["number"], boolean: ["boolean"], datetime: ["datetime", "string"] }[prior.type];
          if (inf.type !== "unknown" && comp && !comp.includes(inf.type)) (prior.conflicts ||= []).push({ field: "type", a: prior.type, b: `code writes ${inf.type}`, at: refs[0] ? `${refs[0].file}:${refs[0].line}` : "" });
        } else {
          const inf = pickInferredType(ua);
          const a = { name: ua.name, type: inf.type, ...(inf.array ? { array: true } : {}), required: "unknown", confidence: inf.confidence, type_basis: inf.basis };
          if (inf.candidates.length > 1) a.type_candidates = inf.candidates;
          if (inf.type === "unknown" && ua.hint) a.type_hint = ua.hint;
          if (ua.json) a.json_text = true;
          a.usage = usageInfo;
          a.sources = refs;
          push(a);
        }
      }
    }
    const documentedCount = attrs.filter((a) => a.confidence === "documented").length;
    const status = declaredCount ? "declared" : documentedCount ? "documented" : attrs.length ? "usage-only" : "id-only";
    const idRefs = u ? sortRefs(u.idRefs).slice(0, 6) : [];
    const coll = {
      id,
      name: aj?.name || d?.meta.name || null,
      status,
      attribute_counts: {
        declared: declaredCount,
        documented: documentedCount,
        inferred: attrs.filter((a) => a.confidence.startsWith("inferred")).length,
        unknown_type: attrs.filter((a) => a.type === "unknown").length,
      },
      row_security: aj?.documentSecurity ?? d?.meta.documentSecurity ?? d?.meta.rowSecurity ?? "unknown",
      permissions: d?.meta.permissions ?? "unknown",
      attributes: attrs,
      indexes: [
        ...(aj?.indexes || []).map((ix) => ({ ...ix, sources: [{ file: "appwrite.json", line: 0 }] })),
        ...(d ? [...d.indexes.values()].map((ix) => ({ ...ix, sources: sortRefs(ix.sources) })) : []),
      ].filter((ix, i, all) => all.findIndex((o) => o.key === ix.key) === i),
      usage: u
        ? { api_calls: u.calls, files: [...u.files].sort(), opaque_writes: u.opaqueWrites, env_vars: [...u.envVars].filter((e) => e !== "TABLES").sort(), id_constants: idRefs, odd_attribute_names: u.oddNames ? [...u.oddNames].sort() : undefined }
        : null,
      in_phase1_rds: phase1Tables.has(id) ? `catalog.${id} (jsonb document store, loaded by infra/aws-phase1)` : false,
    };
    if (!coll.usage) delete coll.usage;
    if (coll.usage && !coll.usage.odd_attribute_names) delete coll.usage.odd_attribute_names;
    out.push(compact(coll));
  }
  return out;
}

const MAX_SOURCES = 6;
const fmtRef = (r) => (typeof r === "string" ? r : `${r.file}${r.line ? `:${r.line}` : ""}${r.kind ? ` [${r.kind}]` : ""}`);
function trimRefs(list) {
  const arr = list.map(fmtRef);
  return arr.length > MAX_SOURCES ? { refs: arr.slice(0, MAX_SOURCES), total: arr.length } : { refs: arr };
}
/** Compact source refs to "file:line [kind]" strings (max 6 per item) so collections.json stays reviewable. */
function compact(coll) {
  for (const a of coll.attributes) { const t = trimRefs(a.sources || []); a.sources = t.refs; if (t.total) a.sources_total = t.total; }
  for (const ix of coll.indexes) { const t = trimRefs(ix.sources || []); ix.sources = t.refs; }
  if (coll.usage?.id_constants) coll.usage.id_constants = coll.usage.id_constants.map(fmtRef);
  return coll;
}

export { SYSTEM_ATTRIBUTES };

/** Compare the extracted model against a console export (appwrite.json style). */
export function compareWithConsole(collections, consoleParsed) {
  const mine = new Map(collections.map((c) => [c.id, c]));
  const report = { only_in_console: [], only_in_repo: [], collections: [] };
  for (const id of consoleParsed.collections.keys()) if (!mine.has(id)) report.only_in_console.push(id);
  for (const id of mine.keys()) if (!consoleParsed.collections.has(id)) report.only_in_repo.push(id);
  report.only_in_console.sort(); report.only_in_repo.sort();
  for (const [id, cc] of [...consoleParsed.collections].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const c = mine.get(id); if (!c) continue;
    const mineAttrs = new Map(c.attributes.map((a) => [a.name, a]));
    const diff = { id, missing_in_repo: [], extra_in_repo: [], type_mismatch: [], required_mismatch: [], size_mismatch: [] };
    for (const [name, ca] of cc.attrs) {
      const a = mineAttrs.get(name);
      if (!a) { diff.missing_in_repo.push({ name, type: ca.type, required: ca.required }); continue; }
      const t = (x) => (x === "number" ? "number" : x);
      const numeric = (x) => x === "integer" || x === "double" || x === "number";
      if (a.type !== "unknown" && t(a.type) !== ca.type && !(numeric(a.type) && numeric(ca.type) && (a.type === "number" || ca.type === "number")) && !(a.type === "string" && ca.type === "datetime" && a.confidence !== "declared") && !(a.type === "datetime" && ca.type === "string" && a.confidence !== "declared")) diff.type_mismatch.push({ name, repo: a.type, console: ca.type, repo_confidence: a.confidence });
      if (a.required !== "unknown" && a.required !== ca.required) diff.required_mismatch.push({ name, repo: a.required, console: ca.required });
      if (a.size != null && ca.size != null && a.size !== ca.size) diff.size_mismatch.push({ name, repo: a.size, console: ca.size });
    }
    for (const [name, a] of mineAttrs) if (!cc.attrs.has(name)) diff.extra_in_repo.push({ name, type: a.type, confidence: a.confidence });
    if (Object.entries(diff).some(([k, v]) => k !== "id" && v.length)) report.collections.push(diff);
  }
  return report;
}
