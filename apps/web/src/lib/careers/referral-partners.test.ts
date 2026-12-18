import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PROGRAMS } from "./programs.ts";
import {
  LINK_STALE_AFTER_DAYS,
  NoReferralLinkError,
  REFERRAL_PARTNERS,
  StaleReferralLinkError,
  UnknownReferralPartnerError,
  buildReferralCopy,
  claimViolations,
  commissionDisclosure,
  daysSince,
  linkStatus,
  lintCopy,
  referralPartner,
  stalePartners,
} from "./referral-partners.ts";

const TODAY = new Date("2026-12-18T12:00:00Z");

test("every partner entry is complete and points at an allowlisted page", () => {
  const ids = new Set<string>();
  for (const partner of REFERRAL_PARTNERS) {
    assert.match(partner.id, /^[a-z0-9_]+$/, partner.id);
    assert.ok(!ids.has(partner.id), `duplicate ${partner.id}`);
    ids.add(partner.id);

    assert.ok(partner.displayName.trim(), partner.id);
    assert.ok(partner.brand.trim(), partner.id);
    assert.ok(!partner.brand.includes("("), `${partner.id} brand is the bare name`);
    assert.ok(["public_link", "per_job_link", "none"].includes(partner.programme), partner.id);
    assert.match(partner.verifiedAt, /^\d{4}-\d{2}-\d{2}$/, partner.id);
    assert.ok(!Number.isNaN(Date.parse(partner.verifiedAt)), partner.id);
    assert.ok(Date.parse(`${partner.verifiedAt}T00:00:00Z`) <= TODAY.getTime(), `${partner.id} verifiedAt is in the future`);

    for (const field of ["payoutTerms", "disclaimer"] as const) {
      assert.ok(partner[field].en.trim(), `${partner.id} ${field}.en`);
      assert.ok(partner[field].ar.trim(), `${partner.id} ${field}.ar`);
      assert.match(partner[field].ar, /[\u0600-\u06FF]/, `${partner.id} ${field}.ar is Arabic`);
    }
    // One line: no paragraph breaks in the payout terms.
    assert.ok(!partner.payoutTerms.en.includes("\n") && !partner.payoutTerms.ar.includes("\n"), `${partner.id} payout terms`);

    const hostOf = (url: string) => new URL(url).hostname;
    assert.ok(partner.allowedHosts.includes(hostOf(partner.platformUrl)), `${partner.id} platformUrl host`);
    if (partner.referralUrl) assert.ok(partner.allowedHosts.includes(hostOf(partner.referralUrl)), `${partner.id} referralUrl host`);
    for (const link of partner.extraLinks ?? []) {
      assert.ok(partner.allowedHosts.includes(hostOf(link.url)), `${partner.id} extra link host`);
      assert.ok(link.label.en.trim() && link.label.ar.trim(), `${partner.id} extra link label`);
    }

    assert.ok(partner.claimRules.length > 0, `${partner.id} claim rules`);
    const ruleIds = new Set<string>();
    for (const rule of partner.claimRules) {
      assert.ok(!ruleIds.has(rule.id), `${partner.id} duplicate rule ${rule.id}`);
      ruleIds.add(rule.id);
      assert.ok(rule.rule.en.trim() && rule.rule.ar.trim(), `${partner.id} ${rule.id} rule text`);
      assert.ok(rule.forbiddenPhrases.length > 0, `${partner.id} ${rule.id} phrases`);
    }
    assert.ok(partner.sources.length > 0, `${partner.id} sources`);
    for (const source of partner.sources) assert.ok(source.startsWith("https://"), source);
  }
});

test("partner ids are /careers-ai program ids, and the page's links come from the registry", () => {
  for (const partner of REFERRAL_PARTNERS) {
    const program = PROGRAMS.find((p) => p.id === partner.id);
    assert.ok(program, `no program for partner ${partner.id}`);
    assert.equal(program!.referralUrl ?? null, partner.referralUrl, `${partner.id} referral link`);
    assert.deepEqual([...program!.allowedHosts], [...partner.allowedHosts], `${partner.id} allowed hosts`);
  }
});

test("seeded partners carry the links already in use, and never an invented one", () => {
  assert.equal(referralPartner("mercor_medical").referralUrl, "https://t.mercor.com/ApSu3");
  assert.equal(referralPartner("mercor_general").referralUrl, "https://t.mercor.com/WMfx9");
  assert.equal(referralPartner("begun").referralUrl, "https://app.begun.com/refer/hpddfqdpeiaj");
  assert.equal(
    referralPartner("micro1").referralUrl,
    "https://refer.micro1.ai/referral/jobs?referralCode=7bc164c3-1d88-4522-8382-1c8d2eb8599f&utm_source=referral&utm_medium=share&utm_campaign=job_referral",
  );
  // Turing issues referral links per job and we hold no Outlier link: both are recorded as such.
  assert.equal(referralPartner("turing").referralUrl, null);
  assert.equal(referralPartner("turing").programme, "per_job_link");
  assert.equal(referralPartner("outlier").referralUrl, null);
  assert.equal(referralPartner("outlier").programme, "none");
  assert.throws(() => referralPartner("nope"), UnknownReferralPartnerError);
});

test("micro1 carries the ms@ referral code, the vetting board, and a note that retires the old code", () => {
  const micro1 = referralPartner("micro1");
  const current = "7bc164c3-1d88-4522-8382-1c8d2eb8599f";
  const retired = "143ae3d7-243c-4400-b5bd-13a47c68586f";

  assert.ok(micro1.referralUrl!.includes(current), "current referral code");
  assert.ok(!micro1.referralUrl!.includes(retired), "the retired code is not the live link");
  assert.deepEqual(
    micro1.extraLinks?.map((l) => l.url),
    [`https://refer.micro1.ai/referral/company-vetting/jobs?referralCode=${current}`],
  );
  assert.ok(micro1.note?.includes(retired), "the note names the retired code");
  assert.match(micro1.note ?? "", /cannot sign into/i);
  assert.match(micro1.note ?? "", /do not restore/i);

  // No partner hands out the retired code on any live link.
  for (const partner of REFERRAL_PARTNERS) {
    assert.ok(!(partner.referralUrl ?? "").includes(retired), `${partner.id} referralUrl`);
    for (const link of partner.extraLinks ?? []) assert.ok(!link.url.includes(retired), `${partner.id} extra link`);
  }
  // The page and the copy builders follow the registry, so they follow the swap.
  assert.ok(buildReferralCopy(micro1, { surface: "pinned_comment", language: "en", today: TODAY }).includes(current));
});

test("link age and staleness", () => {
  assert.equal(daysSince("2026-12-18", TODAY), 0);
  assert.equal(daysSince("2026-12-17", TODAY), 1);
  const partner = referralPartner("micro1");
  const fresh = linkStatus({ ...partner, verifiedAt: "2026-12-18" }, TODAY);
  assert.equal(fresh.state, "fresh");
  assert.equal(fresh.daysLeft, LINK_STALE_AFTER_DAYS);

  const boundary = linkStatus({ ...partner, verifiedAt: "2026-09-19" }, TODAY); // exactly 90 days
  assert.equal(boundary.ageDays, LINK_STALE_AFTER_DAYS);
  assert.equal(boundary.state, "fresh");

  const stale = linkStatus({ ...partner, verifiedAt: "2026-09-18" }, TODAY); // 91 days
  assert.equal(stale.state, "stale");
  assert.equal(stale.daysLeft, 0);

  assert.deepEqual(stalePartners(TODAY), []);
  assert.deepEqual(
    stalePartners(new Date("2027-04-01T00:00:00Z")).map((p) => p.id).sort(),
    REFERRAL_PARTNERS.map((p) => p.id).sort(),
  );
});

test("every surface's copy carries the link, the disclosure and the disclaimer", () => {
  for (const partner of REFERRAL_PARTNERS.filter((p) => p.programme === "public_link")) {
    for (const surface of ["video_description", "pinned_comment", "outreach_email"] as const) {
      for (const language of ["en", "ar"] as const) {
        const text = buildReferralCopy(partner, { surface, language, today: TODAY });
        assert.ok(text.includes(partner.referralUrl!), `${partner.id} ${surface} ${language} link`);
        assert.ok(text.includes(commissionDisclosure(language)), `${partner.id} ${surface} ${language} disclosure`);
        assert.ok(text.includes(language === "ar" ? partner.disclaimer.ar : partner.disclaimer.en), `${partner.id} ${surface} ${language} disclaimer`);
        assert.deepEqual(lintCopy(text, partner, language), [], `${partner.id} ${surface} ${language} lint`);
      }
    }
  }
});

test("copy builders refuse a stale link and a partner with no public link", () => {
  const micro1 = referralPartner("micro1");
  assert.throws(
    () => buildReferralCopy({ ...micro1, verifiedAt: "2026-01-01" }, { surface: "pinned_comment", today: TODAY }),
    StaleReferralLinkError,
  );
  assert.throws(() => buildReferralCopy(referralPartner("turing"), { surface: "pinned_comment", today: TODAY }), NoReferralLinkError);
  assert.throws(() => buildReferralCopy(referralPartner("outlier"), { surface: "video_description", today: TODAY }), NoReferralLinkError);
});

test("claim rules catch the overclaims the partners forbid", () => {
  const micro1 = referralPartner("micro1");
  assert.ok(claimViolations("I am a micro1 partner and can get you hired.", micro1).length > 0);
  assert.ok(claimViolations("Message me on behalf of micro1 to start.", micro1).length > 0);
  assert.ok(claimViolations("Guaranteed placement, guaranteed income.", micro1).length > 0);
  assert.ok(claimViolations("Apply and reach financial freedom.", micro1).length > 0);
  // The registry's own honest line is a negation, so it must not trip the rule.
  assert.deepEqual(claimViolations(micro1.disclaimer.en, micro1), []);
  assert.deepEqual(claimViolations(micro1.disclaimer.ar, micro1), []);
  // Begun: we never claim Egypt availability.
  assert.ok(claimViolations("Begun is available in Egypt, apply now.", referralPartner("begun")).length > 0);
  // A clean description passes.
  assert.deepEqual(
    claimViolations(
      "Mercor pays medical experts to review AI answers. Apply through my referral link; pay is set per listing.",
      referralPartner("mercor_medical"),
    ),
    [],
  );
});

test("lintCopy names what is missing", () => {
  const partner = referralPartner("mercor_medical");
  assert.deepEqual(lintCopy("Apply here: https://t.mercor.com/ApSu3", partner), ["missing_commission_disclosure"]);
  const noLink = `${commissionDisclosure("en")} Apply on Mercor's site.`;
  assert.deepEqual(lintCopy(noLink, partner), ["missing_referral_link"]);
  const overclaim = `Apply: ${partner.referralUrl} Guaranteed job. ${commissionDisclosure("en")}`;
  assert.ok(lintCopy(overclaim, partner).some((p) => p.startsWith("no_income_promise")));
});

test("the careers page renders the payout line and the stale notice from the registry", async () => {
  const src = await readFile(new URL("../../pages/careers-ai.tsx", import.meta.url), "utf8");
  assert.ok(src.includes('from "@/lib/careers/referral-partners"'), "page imports the registry");
  assert.ok(src.includes('row(t("Referral payout", "عائد الإحالة")'), "payout line rendered");
  assert.ok(src.includes("LINK_STALE_AFTER_DAYS"), "stale threshold rendered");
  assert.ok(src.includes("It may no longer work"), "stale notice rendered");
  assert.ok(src.includes("آخر تحقق من رابط الإحالة"), "stale notice rendered in Arabic");
  // The commission disclosure stays on the page.
  assert.ok(src.includes("we may earn a commission at no cost to you"));
  assert.ok(src.includes("MedS Hub is not affiliated with or endorsed by these companies"));
});

test("programs.ts does not hardcode a partner link any more", async () => {
  const src = await readFile(new URL("./programs.ts", import.meta.url), "utf8");
  for (const partner of REFERRAL_PARTNERS) {
    if (!partner.referralUrl) continue;
    assert.ok(!src.includes(partner.referralUrl), `${partner.id} link is duplicated in programs.ts`);
  }
  assert.ok(src.includes('from "./referral-partners.ts"'));
});
