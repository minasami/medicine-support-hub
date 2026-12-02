import assert from "node:assert/strict";
import { test } from "node:test";
import { CATEGORIES, PROGRAMS, referralEnvKey, resolveAllowedUrl, resolveProgramLink } from "./programs.ts";

const mercor = PROGRAMS.find((p) => p.id === "mercor_medical")!;
const outlier = PROGRAMS.find((p) => p.id === "outlier")!;

test("data is valid", () => {
  const ids = new Set<string>();
  for (const p of PROGRAMS) {
    assert.match(p.id, /^[a-z0-9_]+$/, p.id);
    assert.ok(!ids.has(p.id), `duplicate ${p.id}`);
    ids.add(p.id);
    assert.ok(CATEGORIES.includes(p.category), p.id);
    assert.ok(p.egyptEligibility === "yes" || p.egyptEligibility === "no" || p.egyptEligibility === "unknown", p.id);
    assert.match(p.lastVerified, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(!Number.isNaN(Date.parse(p.lastVerified)));
    assert.ok(Date.parse(p.lastVerified) <= Date.now());
    for (const b of [p.suits, p.typicalWork, p.payNotes, p.payoutMethods]) {
      assert.ok(b.en.trim() && b.ar.trim(), p.id);
      assert.match(b.ar, /[\u0600-\u06FF]/, `${p.id} ar text`);
    }
    assert.ok(p.allowedHosts.length > 0);
    assert.ok(resolveAllowedUrl(p.officialUrl, p.allowedHosts), `${p.id} official url not allowlisted`);
    if (p.referralUrl) assert.ok(resolveAllowedUrl(p.referralUrl, p.allowedHosts), `${p.id} referral url`);
    assert.ok(p.sources.length > 0);
    for (const s of p.sources) assert.ok(s.startsWith("https://"), s);
    assert.ok(resolveProgramLink(p), p.id);
  }
  for (const c of CATEGORIES) assert.ok(PROGRAMS.some((p) => p.category === c), c);
});

test("seeded Mercor links", () => {
  assert.equal(mercor.referralUrl, "https://t.mercor.com/ApSu3");
  assert.equal(PROGRAMS.find((p) => p.id === "mercor_general")!.referralUrl, "https://t.mercor.com/WMfx9");
});

test("referral used, else official", () => {
  assert.deepEqual(resolveProgramLink(mercor), { href: "https://t.mercor.com/ApSu3", isReferral: true });
  assert.deepEqual(resolveProgramLink(outlier), { href: "https://outlier.ai/", isReferral: false });
});

test("env override", () => {
  assert.equal(referralEnvKey("mercor_medical"), "VITE_REFERRAL_MERCOR_MEDICAL");
  assert.deepEqual(resolveProgramLink(outlier, { VITE_REFERRAL_OUTLIER: "https://outlier.ai/r/abc" }), {
    href: "https://outlier.ai/r/abc",
    isReferral: true,
  });
  // invalid override falls back
  assert.equal(resolveProgramLink(mercor, { VITE_REFERRAL_MERCOR_MEDICAL: "https://evil.com/" })!.href, "https://t.mercor.com/ApSu3");
  // another program's host is not allowed
  assert.equal(resolveProgramLink(outlier, { VITE_REFERRAL_OUTLIER: "https://t.mercor.com/x" })!.href, "https://outlier.ai/");
});

test("every program has a static env entry in the page", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../pages/careers-ai.tsx", import.meta.url), "utf8");
  for (const p of PROGRAMS) {
    const key = referralEnvKey(p.id);
    assert.ok(src.includes(`${key}: import.meta.env.${key}`), key);
  }
});

test("allowlist rejects bad urls", () => {
  for (const bad of [
    "http://t.mercor.com/ApSu3",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://t.mercor.com.evil.com/",
    "https://evilmercor.com/",
    "https://evil.com/?u=t.mercor.com",
    "https://user:pw@t.mercor.com/",
    "//t.mercor.com/x",
    "not a url",
    "",
  ]) {
    assert.equal(resolveAllowedUrl(bad, mercor.allowedHosts), null, bad);
  }
  assert.equal(resolveAllowedUrl("HTTPS://T.MERCOR.COM/ApSu3", mercor.allowedHosts), "https://t.mercor.com/ApSu3");
});

test("micro1 uses its built-in refer.micro1.ai referral link", () => {
  const micro1 = PROGRAMS.find((p) => p.id === "micro1")!;
  const url = "https://refer.micro1.ai/referral/jobs?referralCode=143ae3d7-243c-4400-b5bd-13a47c68586f&utm_source=referral&utm_medium=share&utm_campaign=job_referral";
  assert.equal(micro1.referralUrl, url);
  assert.deepEqual(resolveProgramLink(micro1), { href: url, isReferral: true });
  assert.equal(micro1.egyptEligibility, "unknown");
});

test("begun uses its built-in app.begun.com referral link", () => {
  const begun = PROGRAMS.find((p) => p.id === "begun")!;
  const url = "https://app.begun.com/refer/hpddfqdpeiaj";
  assert.equal(begun.name, "Begun (formerly Ethos)");
  assert.equal(begun.category, "ai_training");
  assert.equal(begun.referralUrl, url);
  assert.deepEqual(resolveProgramLink(begun), { href: url, isReferral: true });
  assert.equal(begun.egyptEligibility, "unknown");
  assert.equal(referralEnvKey("begun"), "VITE_REFERRAL_BEGUN");
  assert.deepEqual(begun.allowedHosts, ["app.begun.com", "begun.com", "www.begun.com"]);
  assert.ok(begun.sources.includes("https://begun.com/referral-terms"));
  assert.ok(begun.sources.includes("https://app.begun.com/news/begun"));
  assert.ok(begun.sources.every((s) => !s.includes("/opportunities/")));
  // env override on an allowed host; disallowed host falls back to the built-in referral
  assert.deepEqual(resolveProgramLink(begun, { VITE_REFERRAL_BEGUN: "https://app.begun.com/refer/other" }), {
    href: "https://app.begun.com/refer/other",
    isReferral: true,
  });
  assert.deepEqual(resolveProgramLink(begun, { VITE_REFERRAL_BEGUN: "https://evil.com/" }), { href: url, isReferral: true });
});

test("opentrain, handshake, mindrift, and prolific use official signup URLs with no built-in referral", () => {
  const opentrain = PROGRAMS.find((p) => p.id === "opentrain")!;
  const handshake = PROGRAMS.find((p) => p.id === "handshake_ai")!;
  const mindrift = PROGRAMS.find((p) => p.id === "mindrift")!;
  const prolific = PROGRAMS.find((p) => p.id === "prolific")!;

  assert.equal(opentrain.name, "OpenTrain AI");
  assert.equal(opentrain.egyptEligibility, "yes");
  assert.equal(opentrain.officialUrl, "https://www.opentrain.ai/become-freelancer/");
  assert.equal(opentrain.referralUrl, undefined);
  assert.deepEqual(resolveProgramLink(opentrain), {
    href: "https://www.opentrain.ai/become-freelancer/",
    isReferral: false,
  });
  assert.equal(referralEnvKey("opentrain"), "VITE_REFERRAL_OPENTRAIN");
  assert.ok(opentrain.sources.includes("https://www.opentrain.ai/docs/payments/payout-country-availability/"));

  assert.equal(handshake.name, "Handshake AI Fellowship");
  assert.equal(handshake.egyptEligibility, "no");
  assert.equal(handshake.officialUrl, "https://joinhandshake.com/ai/");
  assert.equal(handshake.referralUrl, undefined);
  assert.deepEqual(resolveProgramLink(handshake), { href: "https://joinhandshake.com/ai/", isReferral: false });
  assert.equal(referralEnvKey("handshake_ai"), "VITE_REFERRAL_HANDSHAKE_AI");
  assert.ok(handshake.sources.includes("https://support.joinhandshake.com/hc/en-us/articles/32263614087575-Handshake-AI-payments-processing"));
  assert.ok(handshake.sources.every((s) => !s.includes("/opportunities/")));
  assert.ok(!/\$\d/.test(handshake.payNotes.en), "no listing-specific rates");
  assert.ok(!/\d+\s*دولار|\$\d/.test(handshake.payNotes.ar), "no listing-specific rates in Arabic");

  assert.equal(mindrift.name, "Mindrift (by Toloka)");
  assert.equal(mindrift.egyptEligibility, "unknown");
  assert.equal(mindrift.officialUrl, "https://mindrift.ai/apply");
  assert.equal(mindrift.referralUrl, undefined);
  assert.deepEqual(resolveProgramLink(mindrift), { href: "https://mindrift.ai/apply", isReferral: false });
  assert.equal(referralEnvKey("mindrift"), "VITE_REFERRAL_MINDRIFT");
  assert.ok(mindrift.sources.includes("https://mindrift.ai/project/medicine"));
  assert.ok(mindrift.typicalWork.en.includes("on hold"));
  assert.ok(mindrift.typicalWork.ar.includes("معلَّق"));

  assert.equal(prolific.name, "Prolific");
  assert.equal(prolific.egyptEligibility, "yes");
  assert.equal(prolific.officialUrl, "https://www.prolific.com/participants");
  assert.equal(prolific.referralUrl, undefined);
  assert.deepEqual(resolveProgramLink(prolific), {
    href: "https://www.prolific.com/participants",
    isReferral: false,
  });
  assert.equal(referralEnvKey("prolific"), "VITE_REFERRAL_PROLIFIC");
  assert.ok(prolific.sources.includes("https://participant-help.prolific.com/en/articles/445007-who-can-participate-in-studies-on-prolific"));

  // env override on an allowed host is treated as a referral; a disallowed host falls back to the official URL
  assert.deepEqual(resolveProgramLink(opentrain, { VITE_REFERRAL_OPENTRAIN: "https://www.opentrain.ai/app" }), {
    href: "https://www.opentrain.ai/app",
    isReferral: true,
  });
  assert.deepEqual(resolveProgramLink(opentrain, { VITE_REFERRAL_OPENTRAIN: "https://evil.com/" }), {
    href: "https://www.opentrain.ai/become-freelancer/",
    isReferral: false,
  });
});

test("page renders a distinct label for each Egypt eligibility value", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../pages/careers-ai.tsx", import.meta.url), "utf8");
  assert.ok(src.includes('"Yes (per official page)"'));
  assert.ok(src.includes('"نعم (حسب الصفحة الرسمية)"'));
  assert.ok(src.includes('"No (per official page)"'));
  assert.ok(src.includes('"لا (حسب الصفحة الرسمية)"'));
  assert.ok(src.includes('"Unknown"'));
  assert.ok(src.includes('"غير معروف"'));
  assert.ok(src.includes('eligibility === "no"'));
  assert.ok(PROGRAMS.some((p) => p.egyptEligibility === "no"));
});
