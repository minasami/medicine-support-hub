import assert from "node:assert/strict";
import { test } from "node:test";
import { assertAppwritePermissions } from "../../../../../scripts/tests/appwrite-permission-rules.mjs";
import { CRISIS_RESOURCES, flagReport, redactFreeText, reportPermissions, validateReport, type MoodReportInput } from "./report.ts";

const ok: MoodReportInput = {
  subject_type: "medicine_ingredient", subject_key: "prednisolone", dose: "20 mg daily", duration_days: 14, age_band: "25_34", sex: "prefer_not_to_say",
  scores: { anxiety: 1, low_mood: 0, irritability: 2, sleep_disruption: 3, euphoria: 0 }, attested: true, free_text: "",
};

test("valid report passes; attestation, dose and duration are required", () => {
  assert.deepEqual(validateReport(ok), []);
  assert.ok(validateReport({ ...ok, attested: false }).includes("attested"));
  assert.ok(validateReport({ ...ok, dose: " " }).includes("dose"));
  assert.ok(validateReport({ ...ok, duration_days: 0 }).includes("duration_days"));
  assert.ok(validateReport({ ...ok, scores: { ...ok.scores, anxiety: 6 } }).includes("scores.anxiety"));
  assert.ok(validateReport({ ...ok, age_band: "1990-01-01" as never }).includes("age_band"), "no date of birth");
  assert.ok(validateReport({ ...ok, subject_key: "Robert'); DROP" }).includes("subject_key"));
});

test("flags: all max, research divergence, dose advice, self-harm (EN + AR)", () => {
  assert.deepEqual(flagReport({ ...ok, scores: { anxiety: 5, low_mood: 5, irritability: 5, sleep_disruption: 5, euphoria: 5 } }).flags, ["all_max"]);
  assert.deepEqual(flagReport(ok, { sleep_disruption: 0 }).flags, []);
  assert.deepEqual(flagReport({ ...ok, scores: { ...ok.scores, sleep_disruption: 5 } }, { sleep_disruption: 1 }).flags, ["research_divergence"]);
  assert.ok(flagReport({ ...ok, free_text: "You should double the dose if it doesn't work" }).flags.includes("dose_advice"));
  assert.ok(flagReport({ ...ok, free_text: "قلل الجرعة لو حسيت بقلق" }).flags.includes("dose_advice"));
  const sh = flagReport({ ...ok, free_text: "I started having thoughts of suicide" });
  assert.equal(sh.priority, "urgent");
  assert.equal(sh.show_crisis_resources, true);
  assert.equal(flagReport({ ...ok, free_text: "كنت عايز اموت" }).show_crisis_resources, true);
  assert.equal(flagReport({ ...ok, free_text: "Felt wired and slept badly" }).priority, "normal");
});

test("free text: contact details are removed", () => {
  assert.equal(redactFreeText("mail me a@b.com or call +20 100 123 4567 https://x.y/z"), "mail me [removed] or call [removed] [removed]");
});

test("permissions: reviewers only (team + admin label), valid Appwrite strings", () => {
  const p = reportPermissions("u123", "6a69695400002dade84d");
  assertAppwritePermissions(p);
  assert.deepEqual(p, ['read("team:6a69695400002dade84d")', 'read("label:admin")']);
  assert.ok(!p.some((x) => x.includes("any") || x.startsWith("update") || x.startsWith("delete")));
});

test("crisis resources include the Egypt 24h mental health line and an international option", () => {
  assert.ok(CRISIS_RESOURCES.some((r) => "phone" in r && r.phone === "16328"));
  assert.ok(CRISIS_RESOURCES.some((r) => "url" in r && r.url.startsWith("https://")));
});

test("Arabic self-harm variants: hamza, feminine, diacritics", () => {
  for (const text of ["أنتحر", "عايزة أموت", "عاوزه اموت", "إيذاء نفسي", "بفكر أؤذي نفسي", "مش عايزة أعيش", "اِنْتِحَار"]) {
    assert.equal(flagReport({ ...ok, free_text: text }).show_crisis_resources, true, text);
  }
  assert.equal(flagReport({ ...ok, free_text: "نمت كويس الحمد لله" }).show_crisis_resources, false);
  assert.ok(flagReport({ ...ok, free_text: "زوّد الجرعة" }).flags.includes("dose_advice"));
});

test("food keys with digits validate", () => {
  assert.deepEqual(validateReport({ ...ok, subject_type: "food_ingredient", subject_key: "omega_3" }), []);
});

test("type confusion and Arabic-Indic phone numbers", () => {
  assert.ok(validateReport({ ...ok, age_band: ["25_34"] as never }).includes("age_band"));
  assert.ok(validateReport({ ...ok, sex: ["female"] as never }).includes("sex"));
  assert.ok(validateReport({ ...ok, subject_key: ["prednisolone"] as never }).includes("subject_key"));
  assert.equal(redactFreeText("رقمي ٠١٠٠١٢٣٤٥٦٧"), "رقمي [removed]");
});

test("food search: Arabic spelling variants", async () => {
  const { searchFoods } = await import("./foods.ts");
  assert.equal(searchFoods("قهوه")[0]?.key, "coffee");
  assert.equal(searchFoods("grapefruit")[0]?.key, "grapefruit");
  assert.equal(searchFoods("  القهوة")[0]?.key, "coffee");
  assert.equal(searchFoods("أوميغا ٣")[0]?.key, "omega_3");
});

test("self-harm: Egyptian Arabic spellings", () => {
  for (const t of ["مش عاوز أعيش", "مش عاوزه أعيش", "مش عايز اعيش"]) {
    assert.ok(flagReport({ free_text: t } as any).flags.includes("self_harm"), t);
  }
});
