import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { assertAllowedLink, CAREERS_EMAIL_URL, chooseBase, isoLtr, isoRtl, SENDER_IDENTITY, buildSummary, CAREERS_ALERT_URL, chunk, diffPrograms, emailPayload, hasVisibleChanges, optinPageQueries, plain, pushPayload, throttled, authCheck } from "./lib.ts";

const bi = (en: string, ar = en) => ({ en, ar });
const base = { category: "ai_training", suits: bi("a"), typicalWork: bi("b"), payNotes: bi("p"), egyptEligibility: "yes", payoutMethods: bi("m"), officialUrl: "https://x.com/", sources: ["s"], lastVerified: "2026-01-01" };
const A = { id: "a", name: "Alpha", ...base };
const B = { id: "b", name: "Beta", ...base };

test("added, removed and changed are detected", () => {
  const d = diffPrograms([A, B], [{ ...A, payNotes: bi("new") }, { id: "c", name: "Gamma", ...base }]);
  assert.deepEqual(d.added.map((p) => p.id), ["c"]);
  assert.deepEqual(d.removed.map((p) => p.id), ["b"]);
  assert.deepEqual(d.changed.map((c) => [c.program.id, c.fields]), [["a", ["payNotes"]]]);
});

test("non-visible edits (sources, lastVerified) are not changes", () => {
  const d = diffPrograms([A], [{ ...A, sources: ["t"], lastVerified: "2026-02-02" }]);
  assert.equal(hasVisibleChanges(d), false);
  assert.equal(buildSummary(d), null);
});

test("wording-only edit is visible but not notable -> no send", () => {
  const d = diffPrograms([A], [{ ...A, suits: bi("other") }]);
  assert.equal(hasVisibleChanges(d), true);
  assert.equal(buildSummary(d), null);
});

test("summary is bilingual and links to the allowlisted careers URL", () => {
  const s = buildSummary(diffPrograms([A], [A, { id: "c", name: "Gamma", ...base }, { id: "d", name: "Delta", ...base }]))!;
  assert.equal(s.title.en, "New medical AI & freelance opportunities");
  assert.match(s.title.ar, /فرص جديدة/);
  assert.equal(s.lines[0].en, "New: Gamma, Delta");
  assert.equal(s.lines[0].ar, "جديد: Gamma، Delta");
  assert.equal(s.url, CAREERS_ALERT_URL);
});

test("pay change gets its own line; long lists are truncated", () => {
  const many = ["c", "d", "e", "f", "g"].map((id) => ({ id, name: id.toUpperCase(), ...base }));
  const s = buildSummary(diffPrograms([A], [{ ...A, payoutMethods: bi("wise") }, ...many]))!;
  assert.equal(s.lines[0].en, "New: C, D, E +2");
  assert.equal(s.lines[0].ar, "جديد: C، D، E و2 غيرها");
  assert.equal(s.lines[1].en, "Pay or payout details updated: Alpha");
});

test("push payload targets the topic and deep link only", () => {
  const s = buildSummary(diffPrograms([], [A]))!;
  const p = pushPayload(s, "m1");
  assert.deepEqual(p.topics, ["careers_updates"]);
  assert.equal(p.data.url, "https://medicinesupport.app/careers-ai?utm_source=push&utm_campaign=careers-updates");
  assert.ok(p.body.length <= 230);
  const [en, ar] = p.body.split("\n");
  assert.equal(p.body.split("\n").length, 2, "EN and AR on separate lines");
  assert.ok(en.startsWith("\u2066") && en.endsWith("\u2069"), "EN isolated LTR");
  assert.ok(ar.startsWith("\u2067") && ar.endsWith("\u2069"), "AR isolated RTL");
  assert.equal(p.title, `${isoLtr(s.title.en)} | ${isoRtl(s.title.ar)}`);
});

test("email escapes program names (no HTML injection) and includes disclosure", () => {
  const evil = { id: "x", name: `<img src=x onerror=alert(1)>"&`, ...base };
  const s = buildSummary(diffPrograms([], [evil]))!;
  const e = emailPayload(s, "m2", ["u1"]);
  assert.ok(!e.content.includes("<img"));
  assert.ok(!/onerror=alert\(1\)>/.test(e.content.replace(/&[a-z#0-9]+;/g, "")) || !e.content.includes("<img"));
  assert.match(e.content, /referral/);
  assert.match(e.content, /إحالة/);
  assert.match(e.content, /lang="ar" dir="rtl"/);
  assert.deepEqual(e.users, ["u1"]);
  assert.ok(!e.content.includes("utm_source=push"), "email links use utm_source=email");
  assert.match(e.content, /<a href="https:\/\/medicinesupport\.app\/careers-ai\?utm_source=email&amp;utm_campaign=careers-updates">the careers page<\/a>/);
  assert.match(e.content, /<a href="[^"]+utm_source=email[^"]+">صفحة الفرص<\/a>/);
  assert.equal(e.content.split(SENDER_IDENTITY).length - 1, 2, "sender identity in both footers");
  assert.equal(CAREERS_EMAIL_URL, "https://medicinesupport.app/careers-ai?utm_source=email&utm_campaign=careers-updates");
});

test("link allowlist rejects other hosts, http and other paths", () => {
  assert.throws(() => assertAllowedLink("https://evil.example/careers-ai"));
  assert.throws(() => assertAllowedLink("http://medicinesupport.app/careers-ai"));
  assert.throws(() => assertAllowedLink("https://medicinesupport.app.evil.example/careers-ai"));
  assert.throws(() => assertAllowedLink("https://medicinesupport.app/login"));
  assert.throws(() => assertAllowedLink("https://medicinesupport.app/careers-ai-evil"));
  assert.throws(() => assertAllowedLink("https://medicinesupport.app/careers-aix/y"));
  assert.equal(assertAllowedLink("https://medicinesupport.app/careers-ai/mercor"), "https://medicinesupport.app/careers-ai/mercor");
  assert.equal(assertAllowedLink(CAREERS_ALERT_URL), CAREERS_ALERT_URL);
});

test("throttle is 24h", () => {
  const now = new Date("2026-11-03T10:00:00Z");
  assert.equal(throttled(null, now), false);
  assert.equal(throttled("2026-11-02T10:30:00Z", now), true);
  assert.equal(throttled("2026-11-02T09:59:00Z", now), false);
  assert.equal(throttled("garbage", now), false);
});

test("opt-in queries paginate the collection with a cursor", () => {
  assert.equal(optinPageQueries(null).length, 2);
  const q = optinPageQueries("doc9").map((s) => JSON.parse(s));
  assert.deepEqual(q[2], { method: "cursorAfter", values: ["doc9"] });
  assert.deepEqual(q[0], { method: "limit", values: [100] });
  assert.deepEqual(chunk([1, 2, 3], 2), [[1, 2], [3]]);
});

test("plain strips control chars and brackets", () => {
  assert.equal(plain("a<b>\n c"), "a b c");
});

test("title wording", () => {
  const s = buildSummary(diffPrograms([A], [{ ...A, payNotes: bi("x") }]))!;
  assert.equal(s.title.en, "Career opportunities updated");
});

test("diff base continues from the last send when it is an ancestor", () => {
  const anc = (x: string) => x === "aaaaaaa";
  assert.equal(chooseBase("aaaaaaa", "bbbbbbb", anc), "aaaaaaa");
  assert.equal(chooseBase("ccccccc", "bbbbbbb", anc), "bbbbbbb", "not an ancestor (e.g. rewritten) -> fallback");
  assert.equal(chooseBase(undefined, "bbbbbbb", anc), "bbbbbbb");
  assert.equal(chooseBase("not-a-sha;rm", "bbbbbbb", () => true), "bbbbbbb");
});

test("query strings match node-appwrite Query output", (t) => {
  let Query: any;
  try {
    Query = createRequire(import.meta.url)("node-appwrite").Query;
  } catch {
    return t.skip("node-appwrite not installed");
  }
  assert.deepEqual(optinPageQueries("d1"), [Query.limit(100), Query.select(["$id", "user_id", "channel"]), Query.cursorAfter("d1")]);
});

test("dry run loads programs in-tree and leaves no temp files", () => {
  const dir = "apps/web/src/lib/careers";
  const out = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "scripts/careers-alerts/send.ts", "--before", "HEAD", "--after", "HEAD", "--dry-run"], { encoding: "utf8" });
  assert.match(out, /diff: added=0 removed=0 changed=0/);
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes(".tmp.ts")), []);
});

const AUTH_CFG = { endpoint: "https://fra.cloud.appwrite.io/v1/", projectId: "p1", apiKey: "SECRET-KEY-123", db: "medicine_support_hub", collection: "careers_alert_optins" };

test("auth check reads one page (limit 1) of the opt-in collection only, GET", async () => {
  const calls: { url: string; method: string }[] = [];
  const r = await authCheck(AUTH_CFG, async (url, init) => {
    calls.push({ url, method: init.method });
    return { ok: true, status: 200, json: async () => ({ total: 3, documents: [{ $id: "doc-secret-id", user_id: "u-secret" }] }) };
  });
  assert.deepEqual(r, { anyOptins: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  const u = new URL(calls[0].url);
  assert.equal(u.pathname, "/v1/databases/medicine_support_hub/collections/careers_alert_optins/documents");
  assert.deepEqual(u.searchParams.getAll("queries[]").map((q) => JSON.parse(q)), [{ method: "limit", values: [1] }, { method: "select", values: ["$id"] }]);
  assert.ok(!JSON.stringify(r).includes("secret"));
});

test("auth check reports no opt-ins as false", async () => {
  const r = await authCheck(AUTH_CFG, async () => ({ ok: true, status: 200, json: async () => ({ total: 0, documents: [] }) }));
  assert.deepEqual(r, { anyOptins: false });
});

test("auth check failure carries the HTTP status only, nothing secret", async () => {
  await assert.rejects(
    authCheck(AUTH_CFG, async () => ({ ok: false, status: 401, json: async () => ({ message: "key SECRET-KEY-123 invalid" }) })),
    (e: Error) => e.message === "auth check failed: HTTP 401" && !e.message.includes("SECRET"),
  );
  await assert.rejects(
    authCheck(AUTH_CFG, async () => { throw new Error("connect to SECRET-KEY-123 failed"); }),
    (e: Error) => e.message === "auth check failed: network error",
  );
});
