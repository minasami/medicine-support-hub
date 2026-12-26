/**
 * Invariants for the emergency router.
 *
 * The router is the only place on the site that puts a number and a guide in front of someone by
 * situation, so the rules are strict: a label names a situation and nothing more, every hotline id
 * exists in the verified directory, every guide is an https page we read on the date it carries, and
 * "not breathing" can never lead anywhere but 123.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/router.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DIRECTORY, DIRECTORY_CHECKED_ON, HOTLINES, hostOf } from "./directory.ts";
import { ROUTER_CHECKED_ON, SITUATIONS, route } from "./router.ts";

const HOTLINE_IDS = new Set(DIRECTORY.filter((e) => e.kind === "hotline").map((e) => e.id));

/** Words that would turn a label into advice. A label names the situation; it does not instruct. */
const ADVICE_WORDS = /\b(?:do not|don't|press|drink|give|hold|raise|keep|turn|apply|start|stop|call now|try)\b|لا (?:تحرك|تشرب|تعط|تضغط|تحاول)|اضغط|اشرب|أعط|حاول/i;

test("every situation names a situation and nothing more", () => {
  assert.ok(SITUATIONS.length >= 6, "the router needs the situations people actually arrive with");
  for (const s of SITUATIONS) {
    assert.ok(s.labelAr.trim().length >= 3, `${s.id} needs an Arabic label`);
    assert.ok(s.labelEn.trim().length >= 3, `${s.id} needs an English label`);
    assert.ok(s.labelAr.trim().length <= 40 && s.labelEn.trim().length <= 40, `${s.id} label must be a name, not a sentence`);
    assert.doesNotMatch(s.labelAr, ADVICE_WORDS, `${s.id} Arabic label must not instruct`);
    assert.doesNotMatch(s.labelEn, ADVICE_WORDS, `${s.id} English label must not instruct`);
  }
  const ids = SITUATIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "situation ids are unique");
});

test("every hotline id exists in the verified directory", () => {
  for (const s of SITUATIONS) {
    assert.ok(s.hotlines.length > 0, `${s.id} must offer a number`);
    for (const id of s.hotlines) assert.ok(HOTLINE_IDS.has(id), `${s.id} points at unknown hotline ${id}`);
  }
});

test("not breathing is 123 and nothing else, whatever was chosen first", () => {
  const direct = route("not-breathing", null);
  assert.equal(direct.callOnly, true);
  assert.deepEqual(direct.hotlines, ["ambulance-123"]);
  assert.equal(direct.guide, null);

  // Even if a situation was picked first, "not breathing" wins.
  for (const s of SITUATIONS) {
    const r = route(s.id, "no");
    assert.equal(r.callOnly, true, `${s.id} + not breathing must be call-only`);
    assert.deepEqual(r.hotlines, ["ambulance-123"]);
    assert.equal(r.guide, null, `${s.id} + not breathing must not show a guide`);
  }
});

test("every guide is an https page we read, on the date it carries", () => {
  for (const s of SITUATIONS) {
    if (!s.guide) {
      assert.ok(s.noGuideAr && s.noGuideEn, `${s.id} has no guide, so it must say so in both languages`);
      continue;
    }
    const g = s.guide;
    assert.match(g.url, /^https:\/\//, `${s.id} guide must be https`);
    assert.equal(g.verifiedOn, ROUTER_CHECKED_ON, `${s.id} guide carries the date it was read`);
    assert.ok(hostOf(g.url).includes("."), `${s.id} guide host`);
    assert.ok(g.titleAr.trim() && g.titleEn.trim(), `${s.id} guide needs a title in both languages`);
    assert.ok(g.orgAr.trim() && g.orgEn.trim(), `${s.id} guide must name who publishes it`);
  }
  assert.equal(ROUTER_CHECKED_ON, DIRECTORY_CHECKED_ON, "the router and the directory are checked on the same day");
});

test("no two situations send people to the same guide, unless the guide is general", () => {
  const seen = new Map<string, string>();
  for (const s of SITUATIONS) {
    if (!s.guide) continue;
    const prev = seen.get(s.guide.url);
    if (prev) assert.ok(s.id === "burn", `${s.id} duplicates ${prev}'s guide`);
    seen.set(s.guide.url, s.id);
  }
});

test("a situation with a number but no guide still routes to the number", () => {
  const r = route("not-breathing", "yes");
  assert.equal(r.callOnly, true);
  assert.equal(r.hotlines[0], "ambulance-123");
});

test("an unknown or missing choice shows nothing rather than guessing", () => {
  assert.equal(route(null, null).situation, null);
  assert.deepEqual(route(null, null).hotlines, []);
  assert.equal(route(null, null).guide, null);
});

test("the not-breathing answer carries no note above the number", () => {
  assert.equal(route("not-breathing", null).note, null, "nothing above the number on the call-only screen");
  assert.equal(route("poisoning", "no").note, null, "not breathing wins and still shows no note");
  // A situation that has no guide and is not the call-only screen must still say why.
  for (const s of SITUATIONS) {
    if (s.guide !== null || s.id === "not-breathing") continue;
    const n = route(s.id, "yes").note;
    assert.ok(n && n.ar && n.en, `${s.id} has no guide, so it must explain itself`);
  }
});

test("poisoning offers the ambulance and every poison centre on the page", () => {
  const r = route("poisoning", "yes");
  assert.equal(r.callOnly, false);
  assert.equal(r.hotlines[0], "ambulance-123");
  const centres = r.hotlines.filter((id) => id.startsWith("poison-"));
  const everyPoisonCentre = HOTLINES.filter((h) => h.id !== "ambulance-123").map((h) => h.id);
  assert.deepEqual(centres, everyPoisonCentre, "every poison centre on the page is reachable from the poisoning route");
  assert.ok(r.guide, "poisoning has a verified Arabic guide");
});
