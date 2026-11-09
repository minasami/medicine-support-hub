import assert from "node:assert/strict";
import { test } from "node:test";
import { assertAppwritePermissions } from "../../../../../scripts/tests/appwrite-permission-rules.mjs";
import {
  actorFor, aggregateDemand, appendTimeline, buildDemandSignal, canMessageOnQuote, canTransition, COLLECTION_PERMISSIONS, isAdminLabels, listingDocPermissions, categorizeRequest,
  isQuoteValid, matchProviders, messageDocPermissions, nextStatuses, providerDocPermissions, providerMatches,
  demandDocPermissions, quoteDocPermissions, reportDocPermissions, requestDocPermissions, validateQuoteInput,
} from "./rules.ts";

test("categorizeRequest: EN + AR keywords, null when unknown", () => {
  assert.equal(categorizeRequest("Need a nurse for wound dressing"), "home_nursing");
  assert.equal(categorizeRequest("عايز أأجر كرسي متحرك"), "equipment_rental");
  assert.equal(categorizeRequest("سحب دم وتحاليل في البيت"), "lab_home_collection");
  assert.equal(categorizeRequest("physiotherapy rehab after surgery"), "physio_home");
  assert.equal(categorizeRequest("hello"), null);
});

const P = (id: string, extra: Partial<Parameters<typeof providerMatches>[0]> = {}) => ({
  $id: id, categories: ["home_nursing"], areas: ["Cairo"], active: true, ...extra,
});

test("providerMatches: category + area rules", () => {
  assert.ok(providerMatches(P("a"), { category: "home_nursing", city: "cairo" }));
  assert.ok(!providerMatches(P("a"), { category: "caregiving", city: "Cairo" }));
  assert.ok(!providerMatches(P("a"), { category: "home_nursing", city: "Giza" }));
  assert.ok(providerMatches(P("a", { areas: ["*"] }), { category: "home_nursing", city: "Aswan" }));
  assert.ok(providerMatches(P("a", { areas: ["مدينة نصر"] }), { category: "home_nursing", city: "x", area: "مدينه نصر" }));
  assert.ok(!providerMatches(P("a", { suspended: true }), { category: "home_nursing", city: "Cairo" }));
  assert.ok(!providerMatches(P("a", { active: false }), { category: "home_nursing", city: "Cairo" }));
});

test("matchProviders: verified + exact area first", () => {
  const list = [P("c"), P("b", { verified: true }), P("a", { areas: ["Cairo", "Maadi"] }), P("z", { categories: ["x"] })];
  assert.deepEqual(matchProviders(list, { category: "home_nursing", city: "Cairo", area: "Maadi" }).map((p) => p.$id), ["b", "a", "c"]);
});

test("status transitions", () => {
  assert.ok(canTransition("requested", "quoted", "system"));
  assert.ok(canTransition("quoted", "accepted", "buyer"));
  assert.ok(!canTransition("quoted", "accepted", "provider"));
  assert.ok(canTransition("accepted", "in_progress", "provider"));
  assert.ok(!canTransition("accepted", "in_progress", "buyer"));
  assert.ok(canTransition("in_progress", "completed", "provider"));
  assert.ok(!canTransition("completed", "cancelled", "admin"));
  assert.ok(!canTransition("requested", "completed", "buyer"));
  assert.deepEqual(nextStatuses("requested", "buyer"), ["cancelled"]);
  let tl = appendTimeline([], "requested", "buyer", "t0");
  tl = appendTimeline(tl, "quoted", "system", "t1");
  tl = appendTimeline(tl, "accepted", "buyer", "t2");
  assert.equal(tl.length, 3);
  assert.throws(() => appendTimeline(tl, "completed", "buyer"));
  assert.throws(() => appendTimeline([], "quoted", "system"));
});

test("quotes: validation + expiry", () => {
  assert.equal(validateQuoteInput({ price_egp: 350, valid_hours: 24 }), null);
  assert.equal(validateQuoteInput({ price_egp: 0, valid_hours: 24 }), "price");
  assert.equal(validateQuoteInput({ price_egp: 10, valid_hours: 0 }), "validity");
  const now = new Date("2026-11-02T10:00:00Z");
  assert.ok(isQuoteValid({ status: "pending", valid_until: "2026-11-02T11:00:00Z" }, now));
  assert.ok(!isQuoteValid({ status: "pending", valid_until: "2026-11-02T09:00:00Z" }, now));
  assert.ok(!isQuoteValid({ status: "declined", valid_until: "2026-11-03T00:00:00Z" }, now));
});

test("permission helpers: no client update on server-owned docs", () => {
  assert.deepEqual(providerDocPermissions(), ['read("any")']);
  assert.deepEqual(requestDocPermissions(), ['read("users")']);
  const q = quoteDocPermissions("b", "p");
  assert.ok(q.includes('read("user:b")') && q.includes('read("user:p")') && !q.some((x) => x.includes('"any"') || x.includes('"users"')));
  for (const set of [providerDocPermissions(), requestDocPermissions(), q, messageDocPermissions("b", "p")])
    assert.ok(!set.some((x) => x.startsWith("update") || x.startsWith("delete")));
  assert.deepEqual(listingDocPermissions(), ['read("any")']);
  assert.ok(reportDocPermissions("r").includes('read("user:r")'));
  assert.ok(reportDocPermissions("r").includes('read("team:marketplace_admins")'));
  assert.ok(q.includes('read("team:marketplace_admins")'));
  assert.ok(q.includes('read("label:admin")'));
  const permissionSets = [
    providerDocPermissions(),
    listingDocPermissions(),
    requestDocPermissions(),
    q,
    messageDocPermissions("b", "p"),
    reportDocPermissions("r"),
    demandDocPermissions(),
    ...Object.values(COLLECTION_PERMISSIONS),
  ];
  for (const set of permissionSets) {
    assert.equal(set.some((permission) => /label:(platform_admin|super_admin)/.test(permission)), false);
    assertAppwritePermissions(set);
  }
  assert.ok(Object.values(COLLECTION_PERMISSIONS).every((p) => p.length === 0));
  assert.deepEqual(COLLECTION_PERMISSIONS.mkt_requests, []);
  assert.deepEqual(COLLECTION_PERMISSIONS.mkt_providers, []);
  assert.throws(() => reportDocPermissions('x") , read("any'));
  assert.ok(isAdminLabels(["platform_admin"]) && !isAdminLabels(["provider"]));
  assert.equal(actorFor("b", { buyer_id: "b" }), "buyer");
  assert.equal(actorFor("p", { buyer_id: "b", accepted_provider_user_id: "p" }), "provider");
  assert.equal(actorFor("x", { buyer_id: "b", accepted_provider_user_id: "p" }), null);
  assert.equal(actorFor("x", { buyer_id: "b" }, true), "admin");
});

test("per-quote chat threads", () => {
  const q1 = { $id: "q1", buyer_id: "b", provider_user_id: "p1" };
  const q2 = { $id: "q2", buyer_id: "b", provider_user_id: "p2" };
  const open = { status: "quoted" as const };
  assert.ok(canMessageOnQuote("b", q1, open) && canMessageOnQuote("b", q2, open));
  assert.ok(canMessageOnQuote("p1", q1, open) && !canMessageOnQuote("p1", q2, open));
  const accepted = { status: "accepted" as const, accepted_quote_id: "q1" };
  assert.ok(canMessageOnQuote("b", q1, accepted) && !canMessageOnQuote("b", q2, accepted) && !canMessageOnQuote("p2", q2, accepted));
  assert.ok(!canMessageOnQuote("b", q1, { status: "cancelled" }));
  assert.ok(!canMessageOnQuote("p1", { ...q1, status: "declined" }, open));
  assert.ok(!canMessageOnQuote("b", { ...q1, status: "declined" }, open));
});

test("demand signals carry no PII and aggregate unmet demand", () => {
  const s = buildDemandSignal("no_match", "caregiving", "  Giza ", new Date("2026-11-02T10:00:00Z"));
  assert.deepEqual(Object.keys(s).sort(), ["area", "category", "day", "kind"]);
  assert.equal(s.area, "giza");
  assert.equal(buildDemandSignal("request_created", "bogus", "x").category, "uncategorized");
  const agg = aggregateDemand([s, s, buildDemandSignal("request_created", "caregiving", "giza")]);
  assert.deepEqual(agg[0], { category: "caregiving", area: "giza", unmet: 2, total: 1 });
});
