import assert from "node:assert/strict";
import { test } from "node:test";
import { createHandler } from "./main.js";
import { REVIEWER_TEAM_ID, T, listQueue, moderate, myReports, recompute, reportRowId, submitReport, sweepBanned } from "./service.js";

/** In-memory fake of the subset of the documents API the service uses. */
function fakeDb() {
  const tables = new Map();
  const tbl = (t) => (tables.has(t) ? tables.get(t) : tables.set(t, new Map()).get(t));
  let n = 0;
  const match = (doc, query) => {
    const qy = JSON.parse(query);
    if (qy.method === "equal") return qy.values.includes(doc[qy.attribute]);
    if (qy.method === "greaterThan") return String(doc[qy.attribute]) > String(qy.values[0]);
    if (qy.method === "isNull") return doc[qy.attribute] == null;
    if (qy.method === "orderDesc" || qy.method === "orderAsc" || qy.method === "limit" || qy.method === "cursorAfter") return true;
    if (qy.method === "isNotNull") return doc[qy.attribute] != null;
    return true;
  };
  const db = {
    reads: 0,
    async listDocuments(t, queries = []) {
      db.reads++;
      let docs = [...tbl(t).values()].filter((d) => queries.every((x) => match(d, x)));
      for (const o of queries.map((x) => JSON.parse(x)).filter((x) => x.method === "orderDesc" || x.method === "orderAsc").reverse()) {
        const dir = o.method === "orderDesc" ? -1 : 1;
        docs = [...docs].sort((a, b) => (a[o.attribute] > b[o.attribute] ? dir : a[o.attribute] < b[o.attribute] ? -dir : 0));
      }
      const lim = queries.map((x) => JSON.parse(x)).find((x) => x.method === "limit");
      assert.ok(lim && lim.values[0] <= 100, "every list query is capped at ≤100");
      const cur = queries.map((x) => JSON.parse(x)).find((x) => x.method === "cursorAfter");
      if (cur) {
        const at = docs.findIndex((d) => d.$id === cur.values[0]);
        assert.ok(at >= 0, "cursor row must still match the query");
        docs = docs.slice(at + 1);
      }
      return { documents: docs.slice(0, lim.values[0]) };
    },
    async getDocument(t, id) {
      const d = tbl(t).get(id);
      if (!d) throw Object.assign(new Error("nf"), { status: 404 });
      return d;
    },
    async createDocument(t, id, data, permissions) {
      const rid = id === "unique()" ? `auto${++n}` : id;
      if (tbl(t).has(rid)) throw Object.assign(new Error("exists"), { status: 409 });
      const doc = { $id: rid, $createdAt: data.$createdAt || new Date().toISOString(), $permissions: permissions, ...data };
      tbl(t).set(rid, doc);
      return doc;
    },
    async updateDocument(t, id, data, permissions) {
      const d = await db.getDocument(t, id);
      Object.assign(d, data, permissions ? { $permissions: permissions } : {});
      return d;
    },
    tbl,
  };
  return db;
}
const deps = (db, members = []) => ({ db, teams: { isMember: async (team, uid) => team === REVIEWER_TEAM_ID && members.includes(uid) } });
const user = (id, labels = [], email = `${id}@example.test`) => ({ $id: id, labels, email });
const body = (over = {}) => ({
  subject_type: "medicine_ingredient", subject_key: "example_prednisolone", dose: "20 mg", duration_days: 10, age_band: "25_34", sex: "female",
  scores: { anxiety: 1, low_mood: 0, irritability: 1, sleep_disruption: 3, euphoria: 0 }, attested: true, free_text: "Slept badly", ...over,
});

test("submit: stored pending, owner + reviewer read only, minimal fields", async () => {
  const db = fakeDb();
  const r = await submitReport(deps(db), user("u1"), body({ free_text: "call me 01001234567" }));
  assert.equal(r.status, "pending");
  assert.equal(r.show_crisis_resources, false);
  const row = [...db.tbl(T.reports).values()][0];
  assert.deepEqual(row.$permissions, [`read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")'], "reporter reads via my_reports, not the row ACL");
  assert.equal(row.status, "pending");
  assert.equal(row.free_text, "call me [removed]");
  assert.equal(row.reporter_credibility, 50);
  assert.equal(row.age_band, "25_34");
  assert.ok(!("dob" in row) && !("email" in row));
});

test("submit: rejects missing attestation and invalid fields", async () => {
  await assert.rejects(submitReport(deps(fakeDb()), user("u1"), body({ attested: false })), (e) => e.status === 400);
  await assert.rejects(submitReport(deps(fakeDb()), user("u1"), body({ dose: "" })), (e) => e.status === 400);
});

test("submit: one report per user per subject per 30 days (query + deterministic id)", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  await assert.rejects(submitReport(deps(db), user("u1"), body()), (e) => e.status === 429);
  // Same 30-day bucket collides even if the query is bypassed (concurrent submits).
  const now = new Date();
  assert.equal(reportRowId("u1", "medicine_ingredient", "example_prednisolone", now), reportRowId("u1", "medicine_ingredient", "example_prednisolone", now));
  // A different subject is fine.
  await submitReport(deps(db), user("u1"), body({ subject_key: "example_other" }));
});

test("submit: self-harm text → urgent and crisis resources shown; flags hidden from reporter", async () => {
  const db = fakeDb();
  const r = await submitReport(deps(db), user("u1"), body({ free_text: "I had thoughts of suicide on this" }));
  assert.equal(r.show_crisis_resources, true);
  assert.ok(!("flags" in r));
  const row = [...db.tbl(T.reports).values()][0];
  assert.equal(row.priority_rank, 3);
  assert.ok(row.flags.includes("self_harm"));
});

test("submit: banned reporters are refused", async () => {
  const db = fakeDb();
  await db.createDocument(T.credibility, "u9", { user_id: "u9", credibility: 0, banned: true });
  await assert.rejects(submitReport(deps(db), user("u9"), body()), (e) => e.status === 403);
});

test("moderate: reviewers only; not your own report", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  const id = [...db.tbl(T.reports).keys()][0];
  await assert.rejects(moderate(deps(db), user("u2"), { report_id: id, decision: "approve" }), (e) => e.status === 403);
  await assert.rejects(moderate(deps(db), user("u1", ["admin"]), { report_id: id, decision: "approve" }), (e) => e.status === 403);
  const r = await moderate(deps(db, ["rev"]), user("rev"), { report_id: id, decision: "approve" });
  assert.equal(r.status, "approved");
  assert.equal(r.credibility, 55);
  await assert.rejects(moderate(deps(db, ["rev"]), user("rev"), { report_id: id, decision: "approve" }), (e) => e.status === 409);
});

test("moderate: outlier keeps credibility; flipping decisions cannot farm credibility", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  const id = [...db.tbl(T.reports).keys()][0];
  const rev = user("rev", ["admin"]);
  assert.equal((await moderate(deps(db), rev, { report_id: id, decision: "outlier" })).credibility, 50);
  assert.equal((await moderate(deps(db), rev, { report_id: id, decision: "approve" })).credibility, 50);
  assert.equal(db.tbl(T.reports).get(id).status, "approved", "hidden, never deleted");
});

test("moderate spam: bans, zeroes credibility, hides other reports, audits", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  await submitReport(deps(db), user("u1"), body({ subject_key: "example_other" }));
  const [a] = [...db.tbl(T.reports).keys()];
  const rev = user("rev", ["admin"]);
  const r = await moderate(deps(db), rev, { report_id: a, decision: "spam" });
  assert.deepEqual([r.credibility, r.banned], [0, true]);
  assert.ok([...db.tbl(T.reports).values()].every((x) => x.status === "spam"));
  assert.equal(db.tbl(T.reports).size, 2, "nothing deleted");
});

test("recompute: writes public aggregate rows, hides community number under 10 reports, audits changes", async () => {
  const db = fakeDb();
  await db.createDocument(T.claims, "c1", {
    subject_type: "medicine_ingredient", subject_key: "example_prednisolone", mood: "sleep_disruption", source_type: "dailymed",
    citation_url: "https://dailymed.nlm.nih.gov/dailymed/EXAMPLE-ONLY", title: "EXAMPLE", frequency_band: "common", reviewed_by: "rev",
  });
  await db.createDocument(T.claims, "c2", {
    subject_type: "medicine_ingredient", subject_key: "example_prednisolone", mood: "sleep_disruption", source_type: "pubmed", pmid: "10000001",
    citation_url: "https://pubmed.ncbi.nlm.nih.gov/10000001/", title: "EXAMPLE", study_design: "rct", effect_score: 3, reviewed_by: "rev",
  });
  const rev = user("rev", ["admin"]);
  const r = await recompute(deps(db), rev, { subject_type: "medicine_ingredient", subject_key: "example_prednisolone" });
  assert.equal(r.score_changes, 1);
  const rows = [...db.tbl(T.scores).values()];
  assert.equal(rows.length, 5);
  const sleep = rows.find((x) => x.mood === "sleep_disruption");
  assert.deepEqual([sleep.final_score, sleep.badge, sleep.confidence, sleep.community_score], [3, "moderate", 80, null]);
  assert.deepEqual(sleep.$permissions, ['read("any")']);
  const audit = [...db.tbl(T.audit).values()];
  assert.equal(audit.length, 1);
  assert.equal(audit[0].reason, "research_update");
  assert.deepEqual(audit[0].$permissions, [`read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")']);
  assert.equal((await recompute(deps(db), rev, { subject_type: "medicine_ingredient", subject_key: "example_prednisolone" })).score_changes, 0, "no change → no audit");
  await assert.rejects(recompute(deps(db), user("u1"), { subject_type: "medicine_ingredient", subject_key: "example_prednisolone" }), (e) => e.status === 403);
});

test("handler: caller only from a verified JWT; body ids ignored", async () => {
  const db = fakeDb();
  const handler = createHandler({ ...deps(db), fetchAccount: async (jwt) => (jwt === "j".repeat(30) ? { $id: "u1", labels: [], email: "u1@example.test" } : Promise.reject(new Error("bad"))) });
  const out = [];
  const res = { json: (b, s) => out.push([s, b]) };
  await handler({ req: { method: "POST", headers: {}, bodyJson: { action: "submit_report", ...body() } }, res });
  assert.equal(out[0][0], 401);
  // A JWT in the body is ignored: only the header Appwrite injects counts.
  await handler({ req: { method: "POST", headers: {}, bodyJson: { action: "submit_report", jwt: "j".repeat(30), ...body() } }, res });
  assert.equal(out[1][0], 401);
  out.length = 1;
  await handler({ req: { method: "POST", headers: { "x-appwrite-user-jwt": "j".repeat(30) }, bodyJson: { action: "submit_report", reporter_id: "victim", ...body() } }, res });
  assert.equal(out[1][0], 200);
  assert.equal([...db.tbl(T.reports).values()][0].reporter_id, "u1");
});

test("schema proposal covers every field the service writes", async () => {
  const { MOOD_TABLES } = await import("../../../scripts/provision-mood-indicator-tables.mjs");
  const attrs = Object.fromEntries(MOOD_TABLES.map((t) => [t.id, new Set(t.attrs.map((a) => a.key))]));
  const db = fakeDb();
  await db.createDocument(T.claims, "c1", {
    subject_type: "medicine_ingredient", subject_key: "example_prednisolone", mood: "sleep_disruption", source_type: "dailymed",
    citation_url: "https://dailymed.nlm.nih.gov/dailymed/EXAMPLE-ONLY", title: "EXAMPLE", frequency_band: "common", reviewed_by: "rev",
  });
  await submitReport(deps(db), user("u1"), body({ free_text: "suicide" }));
  await submitReport(deps(db), user("u1"), body({ subject_key: "example_other" }));
  const [a, b2] = [...db.tbl(T.reports).keys()];
  await moderate(deps(db), user("rev", ["admin"]), { report_id: a, decision: "approve", note: "ok" });
  await moderate(deps(db), user("rev", ["admin"]), { report_id: b2, decision: "spam" });
  for (const [table, rows] of [[T.reports], [T.credibility], [T.scores], [T.audit]].map(([t]) => [t, [...db.tbl(t).values()]])) {
    assert.ok(rows.length, `${table} written`);
    for (const row of rows) for (const k of Object.keys(row)) if (!k.startsWith("$")) assert.ok(attrs[table].has(k), `${table}.${k} missing from schema`);
  }
});

test("handler: prototype keys are not actions; malformed JSON is a 400", async () => {
  const handler = createHandler({ ...deps(fakeDb()), fetchAccount: async () => ({ $id: "u1", labels: [], email: "a@b.c" }) });
  const out = [];
  const res = { json: (b, s) => out.push([s, b]) };
  const h = { "x-appwrite-user-jwt": "j".repeat(30) };
  for (const action of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    await handler({ req: { method: "POST", headers: h, bodyJson: { action } }, res });
  }
  assert.ok(out.every(([s]) => s === 400));
  await handler({ req: { method: "POST", headers: h, get bodyJson() { throw new SyntaxError("bad"); }, body: "{" }, res });
  assert.equal(out.at(-1)[0], 400);
  await assert.rejects(moderate(deps(fakeDb()), user("rev", ["admin"]), { report_id: "x", decision: "constructor" }), (e) => e.status === 400);
});

test("reviewers: admin label or CONFIRMED Management team member only", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  const id = [...db.tbl(T.reports).keys()][0];
  await assert.rejects(moderate(deps(db), user("r1", ["reviewer"]), { report_id: id, decision: "approve" }), (e) => e.status === 403, "generic reviewer label is not enough");
  const r = await moderate(deps(db, ["team1"]), user("team1"), { report_id: id, decision: "approve" });
  assert.equal(r.status, "approved");
});

test("submit: anonymous sessions, unknown foods and >10 reports a day are refused", async () => {
  const db = fakeDb();
  await assert.rejects(submitReport(deps(db), { $id: "anon", labels: [], email: "", phone: "" }, body()), (e) => e.status === 403);
  await assert.rejects(submitReport(deps(db), user("u1"), body({ subject_type: "food", subject_key: "made_up_food" })), (e) => e.status === 400);
  await submitReport(deps(db), user("u1"), body({ subject_type: "food", subject_key: "coffee" }));
  for (let i = 1; i < 10; i++) await submitReport(deps(db), user("u1"), body({ subject_key: `example_drug_${i}` }));
  await assert.rejects(submitReport(deps(db), user("u1"), body({ subject_key: "example_drug_x" })), (e) => e.status === 429);
});

test("submit: same key under another subject type is a separate report", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body({ subject_type: "medicine_ingredient", subject_key: "caffeine" }));
  await submitReport(deps(db), user("u1"), body({ subject_type: "food_ingredient", subject_key: "caffeine" }));
  assert.equal(db.tbl(T.reports).size, 2);
});

test("moderate: banned reporter's reports cannot be approved", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  await db.createDocument(T.credibility, "u1", { user_id: "u1", credibility: 0, banned: true });
  const id = [...db.tbl(T.reports).keys()][0];
  await assert.rejects(moderate(deps(db), user("rev", ["admin"]), { report_id: id, decision: "approve" }), (e) => e.status === 409);
});

test("recompute: unreviewed drafts and interaction claims never score", async () => {
  const db = fakeDb();
  const base = { subject_type: "medicine_ingredient", subject_key: "example_x", mood: "anxiety", source_type: "dailymed", citation_url: "https://dailymed.nlm.nih.gov/dailymed/EXAMPLE-ONLY", title: "EXAMPLE", frequency_band: "common" };
  for (let i = 0; i < 120; i++) await db.createDocument(T.claims, `draft${i}`, { ...base, reviewed_by: null });
  await db.createDocument(T.claims, "inter", { ...base, reviewed_by: "rev", interaction_with: "example_food" });
  await recompute(deps(db), user("rev", ["admin"]), { subject_type: "medicine_ingredient", subject_key: "example_x" });
  assert.equal([...db.tbl(T.scores).values()].find((r) => r.mood === "anxiety").research_confidence, "no_data");
  await db.createDocument(T.claims, "good", { ...base, reviewed_by: "rev" });
  await recompute(deps(db), user("rev", ["admin"]), { subject_type: "medicine_ingredient", subject_key: "example_x" });
  assert.equal([...db.tbl(T.scores).values()].find((r) => r.mood === "anxiety").research_score, 3);
});

test("my_reports: only reporter-safe fields", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body({ free_text: "suicide" }));
  const { reports } = await myReports(deps(db), user("u1"));
  assert.equal(reports.length, 1);
  assert.deepEqual(Object.keys(reports[0]).sort(), ["$createdAt", "$id", "dose", "duration_days", "status", "subject_key", "subject_type"]);
  assert.equal((await myReports(deps(db), user("u2"))).reports.length, 0);
});

test("queue is ordered by priority; urgent first", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  await submitReport(deps(db), user("u2"), body({ free_text: "I want to die" }));
  const { reports } = await listQueue(deps(db), user("rev", ["admin"]), {});
  assert.equal(reports[0].reporter_id, "u2");
  for (const cursor of ["bad-cursor!", 42, { x: 1 }]) {
    await assert.rejects(listQueue(deps(db), user("rev", ["admin"]), { cursor }), (e) => e.status === 400, "malformed cursor is a 400");
  }
});

test("recompute keeps the NEWEST reports when a subject passes the cap", async () => {
  const db = fakeDb();
  for (let i = 0; i < 2100; i++) {
    const created = new Date(Date.UTC(2020, 0, 1) + i * 3_600_000).toISOString();
    await db.createDocument(T.reports, `r${String(i).padStart(5, "0")}`, {
      $createdAt: created, reporter_id: `u${i}`, subject_type: "medicine_ingredient", subject_key: "example_cap", status: "approved", reporter_credibility: 80,
      score_anxiety: i >= 100 ? 4 : 0, score_low_mood: 0, score_irritability: 0, score_sleep_disruption: 0, score_euphoria: 0,
    });
  }
  await recompute(deps(db), user("rev", ["admin"]), { subject_type: "medicine_ingredient", subject_key: "example_cap" });
  const row = [...db.tbl(T.scores).values()].find((r) => r.mood === "anxiety");
  assert.equal(row.community_reports, 2000);
  assert.equal(row.community_score, 4, "the 100 oldest (score 0) were the ones dropped");
});

test("moderation only recomputes subjects whose scored set changes", async () => {
  const db = fakeDb();
  await submitReport(deps(db), user("u1"), body());
  const id = [...db.tbl(T.reports).keys()][0];
  const r = await moderate(deps(db), user("rev", ["admin"]), { report_id: id, decision: "reject" });
  assert.equal(r.score_changes, 0);
  assert.equal(db.tbl(T.scores).size, 0, "rejecting a pending report writes no public rows");
});

test("spam ban sweeps one bounded batch; sweep_banned continues; only scored subjects recomputed", async () => {
  const db = fakeDb();
  for (let i = 0; i < 230; i++) {
    await db.createDocument(T.reports, `s${i}`, { reporter_id: "bad", subject_type: "medicine_ingredient", subject_key: `example_k${i}`, status: i < 3 ? "approved" : "pending", reporter_credibility: 50,
      score_anxiety: 5, score_low_mood: 5, score_irritability: 5, score_sleep_disruption: 5, score_euphoria: 5 });
  }
  const rev = user("rev", ["admin"]);
  const r = await moderate(deps(db), rev, { report_id: "s200", decision: "spam" });
  assert.equal(r.more_spam_reports, true);
  assert.equal(r.reporter_id, "bad");
  assert.equal(new Set([...db.tbl(T.scores).values()].map((x) => x.subject_key)).size, 3, "only the 3 approved subjects");
  const s1 = await sweepBanned(deps(db), rev, { reporter_id: "bad" });
  const s2 = await sweepBanned(deps(db), rev, { reporter_id: "bad" });
  assert.equal(s1.swept + s2.swept, 129);
  assert.equal(s2.more_spam_reports, false);
  assert.ok([...db.tbl(T.reports).values()].every((x) => x.status === "spam"));
  await assert.rejects(sweepBanned(deps(db), rev, { reporter_id: "u_not_banned" }), (e) => e.status === 409);
  await assert.rejects(sweepBanned(deps(db), user("x"), { reporter_id: "bad" }), (e) => e.status === 403);
});
