/**
 * Careers update alerts. Usage:
 *   node --experimental-strip-types scripts/careers-alerts/send.ts --before <sha> --after <sha> [--dry-run]
 * Env: APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY_MESSAGING (never printed).
 * Writes the throttle marker to .github/careers-alerts/last-sent.json after a live send.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSummary, chooseBase, chunk, diffPrograms, emailPayload, optinPageQueries, pushPayload, authCheck, throttled, type ProgramLike } from "./lib.ts";

const PROGRAMS_PATH = "apps/web/src/lib/careers/programs.ts";
const MARKER = ".github/careers-alerts/last-sent.json";
const DB = "medicine_support_hub";
const COLLECTION = "careers_alert_optins";

const args = process.argv.slice(2);
const arg = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = args.includes("--dry-run");

function resolveSha(ref: string): string {
  if (!/^[0-9a-f]{7,40}$|^HEAD(~\d+)?$/.test(ref)) throw new Error("bad sha");
  return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

async function programsAt(sha: string): Promise<ProgramLike[] | null> {
  if (!/^[0-9a-f]{7,40}$|^HEAD(~\d+)?$/.test(sha)) throw new Error("bad sha");
  let src: string;
  try {
    src = execFileSync("git", ["show", `${sha}:${PROGRAMS_PATH}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null; // file did not exist at that commit
  }
  // Next to the real file so relative imports resolve in-tree; removed right after.
  const file = join(dirname(PROGRAMS_PATH), `.programs-${sha.slice(0, 12)}-${randomBytes(4).toString("hex")}.tmp.ts`);
  writeFileSync(file, src);
  try {
    const mod = await import(pathToFileURL(join(process.cwd(), file)).href);
    return [...(mod.PROGRAMS as ProgramLike[])];
  } finally {
    rmSync(file, { force: true });
  }
}

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

async function appwrite(path: string, init: { method?: string; body?: unknown; query?: string[] } = {}) {
  const endpoint = env("APPWRITE_ENDPOINT")!.replace(/\/+$/, "");
  const url = new URL(`${endpoint}${path}`);
  for (const q of init.query ?? []) url.searchParams.append("queries[]", q);
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      "content-type": "application/json",
      "x-appwrite-project": env("APPWRITE_PROJECT_ID")!,
      "x-appwrite-key": env("APPWRITE_API_KEY_MESSAGING")!,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    // Never echo request headers; body is Appwrite's error message only.
    const text = (await res.text()).slice(0, 300);
    throw new Error(`Appwrite ${init.method ?? "GET"} ${path} -> ${res.status}: ${text}`);
  }
  return res.json();
}

/** Paginates the opt-in collection only (cursor-based). Never lists users. */
async function accountOptinUserIds(): Promise<string[]> {
  const ids = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 1000; page++) {
    const r = (await appwrite(`/databases/${DB}/collections/${COLLECTION}/documents`, { query: optinPageQueries(cursor) })) as {
      documents: { $id: string; user_id?: string; channel?: string }[];
    };
    for (const d of r.documents) if (d.user_id && (d.channel ?? "account") === "account") ids.add(d.user_id);
    if (r.documents.length < 100) break;
    cursor = r.documents[r.documents.length - 1].$id;
  }
  return [...ids];
}

async function dryRunAuthCheck() {
  const endpoint = env("APPWRITE_ENDPOINT"), projectId = env("APPWRITE_PROJECT_ID"), apiKey = env("APPWRITE_API_KEY_MESSAGING");
  if (!endpoint || !projectId || !apiKey) {
    console.log("::warning::auth check skipped: Appwrite secrets not all set");
    return;
  }
  const { anyOptins } = await authCheck({ endpoint, projectId, apiKey, db: DB, collection: COLLECTION }, fetch);
  console.log("auth ok");
  console.log(`opt-ins exist: ${anyOptins}`);
}

async function main() {
  if (dryRun) await dryRunAuthCheck();
  const marker = existsSync(MARKER) ? (JSON.parse(readFileSync(MARKER, "utf8")) as { lastSentAt?: string; after?: string }) : {};
  const headSha = resolveSha(arg("--after") || "HEAD");
  const isAncestor = (sha: string) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", sha, headSha], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  const beforeArg = chooseBase(marker.after, arg("--before"), isAncestor);
  if (beforeArg && beforeArg === marker.after) console.log(`base: last send ${beforeArg.slice(0, 12)}`);
  if (!beforeArg || /^0+$/.test(beforeArg)) {
    console.log("skip: no base commit");
    return;
  }
  const before = resolveSha(beforeArg);
  const after = headSha;
  const [oldList, newList] = [await programsAt(before), await programsAt(after)];
  if (!oldList || !newList) {
    // First introduction (or removal) of the file: never blast the whole catalog.
    console.log("skip: programs file missing at one side of the diff");
    return;
  }
  const diff = diffPrograms(oldList, newList);
  const summary = buildSummary(diff);
  console.log(`diff: added=${diff.added.length} removed=${diff.removed.length} changed=${diff.changed.length}`);
  if (!summary) {
    console.log("skip: no user-visible change worth sending");
    return;
  }
  const now = new Date();
  const isThrottled = throttled(marker.lastSentAt, now);
  const id = `careers-${after.slice(0, 12)}-${now.getTime()}`.slice(0, 36);
  const push = pushPayload(summary, `${id}`.slice(0, 33) + "-p");
  const haveSecrets = Boolean(env("APPWRITE_ENDPOINT") && env("APPWRITE_PROJECT_ID") && env("APPWRITE_API_KEY_MESSAGING"));

  if (dryRun) {
    console.log("DRY RUN: push payload");
    console.log(JSON.stringify(push, null, 2));
    const email = emailPayload(summary, `${id}`.slice(0, 33) + "-e", ["<account opt-in user ids>"]);
    console.log("DRY RUN: email payload (users redacted)");
    console.log(JSON.stringify({ ...email, users: undefined, recipients: "account opt-ins" }, null, 2));
    if (isThrottled) console.log(`note: a live run would be throttled (last send ${marker.lastSentAt})`);
    return;
  }
  if (isThrottled) {
    console.log(`skip: throttled, last send ${marker.lastSentAt} (< 24h)`);
    return;
  }
  if (!haveSecrets) {
    console.log("::warning::skip: APPWRITE_ENDPOINT / APPWRITE_PROJECT_ID / APPWRITE_API_KEY_MESSAGING not all set");
    return;
  }
  // Read recipients first: if the opt-in query fails, abort before anything is sent.
  const users = await accountOptinUserIds();
  await appwrite("/messaging/messages/push", { method: "POST", body: push });
  console.log("sent push to topic careers_updates");
  let n = 0;
  for (const [i, batch] of chunk(users, 100).entries()) {
    await appwrite("/messaging/messages/email", { method: "POST", body: emailPayload(summary, `${id}`.slice(0, 31) + `-e${i}`, batch) });
    n += batch.length;
  }
  console.log(`sent email to ${n} account opt-in(s)`);
  mkdirSync(dirname(MARKER), { recursive: true });
  writeFileSync(MARKER, `${JSON.stringify({ lastSentAt: now.toISOString(), after }, null, 2)}\n`);
  console.log("marker updated");
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
});
