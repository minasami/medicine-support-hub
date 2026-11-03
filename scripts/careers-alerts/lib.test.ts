import { test } from "node:test";
import assert from "node:assert/strict";
import { assertAllowedLink, buildSummary, CAREERS_ALERT_URL, chunk, diffPrograms, emailPayload, hasVisibleChanges, optinPageQueries, plain, pushPayload, throttled } from "./lib.ts";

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
});

test("link allowlist rejects other hosts, http and other paths", () => {
  assert.throws(() => assertAllowedLink("https://evil.example/careers-ai"));
  assert.throws(() => assertAllowedLink("http://medicinesupport.app/careers-ai"));
  assert.throws(() => assertAllowedLink("https://medicinesupport.app.evil.example/careers-ai"));
  assert.throws(() => assertAllowedLink("https://medicinesupport.app/login"));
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
