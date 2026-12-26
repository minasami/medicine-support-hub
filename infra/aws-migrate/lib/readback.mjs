// What the migration set actually touched.
//
// The old runner reported a fixed query about app.company_claims no matter which files it was given, so a
// run could report on tables it never touched while applying something else entirely. A runner that lies is
// worse than no runner. This module reads the objects out of the SQL about to be applied and then checks
// those objects in the database afterwards - nothing else.

const ID = String.raw`(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QNAME = String.raw`(${ID}(?:\s*\.\s*${ID})?)`;

const RULES = [
  { kind: 'table', re: new RegExp(String.raw`\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?${QNAME}`, 'gi') },
  { kind: 'table', re: new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${QNAME}`, 'gi') },
  { kind: 'function', re: new RegExp(String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\s+${QNAME}`, 'gi') },
  { kind: 'view', re: new RegExp(String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?${QNAME}`, 'gi') },
  { kind: 'index', re: new RegExp(String.raw`\bcreate\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(${ID})\s+on\s+${QNAME}`, 'gi'), onTable: true },
  // (?![A-Za-z0-9_$'".]) after the table name: a migration that builds its statement in a string - 'CREATE POLICY owner_erase ON app.'
  // || quote_ident(t) - would otherwise parse as a policy on a table called "app", and the runner would report an object
  // missing that no database could ever hold. A real statement never has a quote directly after the table name.
  { kind: 'policy', re: new RegExp(String.raw`\bcreate\s+policy\s+(${ID})\s+on\s+${QNAME}(?![A-Za-z0-9_$'".])`, 'gi'), policy: true },
  { kind: 'policy', re: new RegExp(String.raw`\bdrop\s+policy\s+(?:if\s+exists\s+)?(${ID})\s+on\s+${QNAME}(?![A-Za-z0-9_$'".])`, 'gi'), policy: true, dropped: true },
  // A file that hands a table to another role asserts something existence does not prove, so the owner is read back
  // and compared. 054 is the reason: its whole content is "this table belongs to pharmalink_owner", and a run that
  // reported only "the table exists" would have said nothing about the thing it changed.
  { kind: 'owner', re: new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${QNAME}\s+owner\s+to\s+${QNAME}`, 'gi') },
];

const unquote = (v) => v.trim().replace(/^"|"$/g, '').replace(/\s+/g, '');

/** Split a possibly schema-qualified name into {schema, name}. */
export function splitName(raw, defaultSchema = 'public') {
  const parts = String(raw).replace(/\s+/g, '').match(/"[^"]+"|[^."]+/g) || [];
  const bare = parts.map(unquote);
  return bare.length > 1
    ? { schema: bare[bare.length - 2], name: bare[bare.length - 1] }
    : { schema: defaultSchema, name: bare[0] };
}

/** Objects a set of migration files creates, alters or drops, in file order, without duplicates. */
export function parseObjects(files) {
  const seen = new Map();
  for (const { name, sql } of files) {
    const body = String(sql)
      .replace(/--[^\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(body))) {
        if (rule.kind === 'owner') {
          const t = splitName(m[1]);
          const key = `table:${t.schema}.${t.name}`;
          const entry = seen.get(key) ?? { kind: 'table', ...t, dropped: false, file: name };
          entry.expectedOwner = splitName(m[2]).name;
          seen.set(key, entry);
          continue;
        }
        const entry = rule.policy
          ? { kind: 'policy', ...splitName(m[2]), policy: unquote(m[1]), dropped: Boolean(rule.dropped), file: name }
          : rule.onTable
            // An unqualified index name takes the schema of the table it is on, not public.
            ? { kind: rule.kind, ...splitName(m[1], splitName(m[2]).schema), dropped: false, file: name }
            : { kind: rule.kind, ...splitName(m[1]), dropped: false, file: name };
        const key = `${entry.kind}:${entry.schema}.${entry.name}${entry.policy ? ':' + entry.policy : ''}`;
        if (!seen.has(key)) seen.set(key, entry);
      }
    }
  }
  return [...seen.values()];
}

const q = async (client, text, params) => {
  const res = await client.query(text, params);
  return res.rows ?? [];
};

/** Check every parsed object in the database. One record per object, with what was found. */
export async function readback(client, objects) {
  const out = { tables: [], functions: [], views: [], indexes: [], policies: [], missing: [] };
  for (const o of objects) {
    if (o.kind === 'policy') {
      const rows = await q(client,
        `SELECT polname AS name FROM pg_policy p
           JOIN pg_class c ON c.oid = p.polrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relname = $2 AND p.polname = $3`,
        [o.schema, o.name, o.policy]);
      const exists = rows.length > 0;
      out.policies.push({ table: `${o.schema}.${o.name}`, name: o.policy, exists, dropped: o.dropped });
      if (!exists && !o.dropped) out.missing.push(`policy ${o.policy} on ${o.schema}.${o.name}`);
      continue;
    }
    if (o.kind === 'function') {
      const rows = await q(client,
        `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = $1 AND p.proname = $2`, [o.schema, o.name]);
      const exists = (rows[0]?.n ?? 0) > 0;
      out.functions.push({ name: `${o.schema}.${o.name}`, exists });
      if (!exists) out.missing.push(`function ${o.schema}.${o.name}`);
      continue;
    }
    const kinds = o.kind === 'table' ? ['r', 'p'] : o.kind === 'view' ? ['v', 'm'] : ['i'];
    const rows = await q(client,
      `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced, r.rolname AS owner
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_roles r ON r.oid = c.relowner
        WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = ANY($3::"char"[])`,
      [o.schema, o.name, kinds]);
    const exists = rows.length > 0;
    const record = { name: `${o.schema}.${o.name}`, exists };
    if (o.kind === 'table' && exists) {
      record.rls = rows[0].rls; record.forced = rows[0].forced; record.owner = rows[0].owner;
      if (o.expectedOwner && rows[0].owner !== o.expectedOwner) {
        record.expectedOwner = o.expectedOwner;
        out.missing.push(`owner of ${o.schema}.${o.name}: expected ${o.expectedOwner}, found ${rows[0].owner}`);
      }
    }
    out[o.kind === 'table' ? 'tables' : o.kind === 'view' ? 'views' : 'indexes'].push(record);
    if (!exists) out.missing.push(`${o.kind} ${o.schema}.${o.name}`);
  }
  return out;
}
