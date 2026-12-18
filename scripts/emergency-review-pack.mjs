#!/usr/bin/env node
/**
 * Generates docs/emergency/REVIEW_PACK.md from the content the app actually renders, so the
 * clinician reviews the exact wording and nothing transcribed by hand.
 *
 *   node --experimental-strip-types scripts/emergency-review-pack.mjs
 */
import { writeFileSync } from "node:fs";
import { EMERGENCY_CONTENT_VERSION, EMERGENCY_DISCLAIMER, POISONING_NOTES, PROTOCOL_SECTIONS, REVIEW_NOTICE } from "../apps/web/src/lib/emergency/content.ts";
import { EMERGENCY_NUMBERS, NUMBERS_CHECKED_ON } from "../apps/web/src/lib/emergency/numbers.ts";
import { OVERDOSE_RISK_ROWS } from "../apps/web/src/lib/emergency/overdose-risk.ts";
import { reviewBundleHash } from "../apps/web/src/lib/emergency/review.ts";

const hash = await reviewBundleHash();
const unreviewed = OVERDOSE_RISK_ROWS.filter((r) => !r.reviewed || !r.source).length;

const lines = [];
const push = (s = "") => lines.push(s);

push("# حزمة المراجعة الطبية — ميزة الطوارئ في MedS Hub");
push("## Emergency care — clinical review pack");
push();
push(`Content version: \`${EMERGENCY_CONTENT_VERSION}\` · Bundle SHA-256: \`${hash}\``);
push();
push("**Status: awaiting clinical review. Nothing on the page renders to visitors until this pack is");
push("signed.** The emergency numbers already render; the first-aid steps and the overdose-risk table");
push("do not.");
push();
push("---");
push();
push("## 1. What you are signing");
push();
push("One screen in the MedS Hub app and site (`/emergency`). It answers two questions for an Egyptian");
push("medicine — what is in it, and is it high risk in overdose — and puts 123 one tap away. It never");
push("asks who the person is, never stores anything, never gives a dose, and never names a diagnosis.");
push();
push("Signing covers: the five first-aid sections below, the poisoning do / do-not list, the mandatory");
push("line at the top of every screen, and the overdose-risk table (39 ingredients). Every risk row is");
push("currently **unreviewed and uncited**, so the page shows those ingredients as \"not classified in");
push("our list\" until you confirm them.");
push();
push("If any wording changes afterwards, the signature stops covering the page and it goes back behind");
push("the review notice automatically. That is deliberate: no silent edits after sign-off.");
push();
push("---");
push();
push("## 2. The mandatory line (every screen, above the fold)");
push();
push("> " + EMERGENCY_DISCLAIMER.ar);
push();
push("*English, for reference:* " + EMERGENCY_DISCLAIMER.en);
push();
push("---");
push();
push("## 3. The five sections");
push();
for (const [i, s] of PROTOCOL_SECTIONS.entries()) {
  push(`### ${i + 1}. ${s.titleAr}`);
  push(`*${s.titleEn}*`);
  push();
  push("**ما تراه**");
  for (const x of s.signsAr) push(`- ${x}`);
  push();
  push("**ما تفعله**");
  for (const [j, x] of s.stepsAr.entries()) push(`${j + 1}. ${x}`);
  push();
  push("**لا تفعل**");
  for (const x of s.dontsAr) push(`- ${x}`);
  push();
  push(`**السطر الأخير:** ${s.callNowAr}`);
  push();
}
push("---");
push();
push("## 4. Poisoning: do / do not");
push();
push("**لا تفعل**");
for (const x of POISONING_NOTES.doNotAr) push(`- ${x}`);
push();
push("**افعل**");
for (const x of POISONING_NOTES.doAr) push(`- ${x}`);
push();
push("---");
push();
push("## 5. Decisions we need from the reviewer");
push();
push("These are the places where the draft made a choice. Tick one, or write the change.");
push();
push("- [ ] **Tourniquet** (bleeding, step 5): the draft allows a tourniquet for a limb bleed that will not stop with hard pressure, if the person knows how to place one, and says to tell the doctor the time. Keep, cut, or reword?");
push("- [ ] **Choking in babies under one year**: the draft gives five back blows then five chest thrusts with the fingers and rules out abdominal thrusts. Keep the infant paragraph on the same screen as the adult one, or take it out?");
push("- [ ] **Seizure call threshold**: the draft says call 123 if the fit lasts more than five minutes, repeats, is the first ever, happens in water, causes injury, or the person does not come round. Is five minutes right for a lay reader here, or should the whole section say \"call 123\" without a threshold?");
push("- [ ] **Adrenaline injector** (allergic reaction): the draft says help them use their own prescribed injector. Egypt has limited availability. Keep as written?");
push("- [ ] **CPR**: the draft mentions chest compressions in the unresponsive and choking sections (rate only, no depth in cm). Keep, simplify, or remove?");
push("- [ ] **Risk table scope**: 39 ingredients, high-risk and caution. Add anything common in Egyptian households that is missing (e.g. other antihistamines, antimalarials, herbal products), or remove rows you would not stand behind?");
push();
push("---");
push();
push("## 6. Overdose-risk table — confirm, cite, or delete each row");
push();
push(`Every row is currently unreviewed and uncited, so none of them render. ${unreviewed} of ${OVERDOSE_RISK_ROWS.length} rows still need your confirmation.`);
push("Write the source you checked in the last column (a guideline, a formulary, a toxbase entry, your");
push("own department protocol — anything you would defend). A row without a source will not render.");
push();
push("| # | Tier | Ingredient | What an overdose can do (draft) | Your source / change |");
push("| --- | --- | --- | --- | --- |");
for (const [i, r] of OVERDOSE_RISK_ROWS.entries()) {
  push(`| ${i + 1} | ${r.tier === "high" ? "**high**" : "caution"} | ${r.labelEn} / ${r.labelAr} | ${r.mechanismEn} | |`);
}
push();
push("---");
push();
push("## 7. Numbers — confirm by calling");
push();
push(`Checked against published sources on ${NUMBERS_CHECKED_ON}. **None of them has been dialled yet** —`);
push("please call each one and mark whether a human answered, so the page never sends someone to a dead");
push("line.");
push();
push("| Number | Service | Where | Sources | Answered? |");
push("| --- | --- | --- | --- | --- |");
for (const n of EMERGENCY_NUMBERS) {
  const where = n.whereEn ? `${n.whereEn}` : "—";
  const also = n.alsoPublished?.length ? ` (also published: ${n.alsoPublished.join(", ")})` : "";
  push(`| ${n.display} | ${n.labelEn}${also} | ${where} | ${n.sources.join(" · ")} | |`);
}
push();
push("Note: 137 is the Ministry of Health emergency and critical care line (ICU beds, incubators,");
push("poisoning reports). It does not dispatch an ambulance — 123 does. The page says so.");
push();
push("---");
push();
push("## 8. How to sign");
push();
push("1. Run `pnpm run emergency:review:hash` — it prints the bundle hash for the current wording.");
push("2. For each risk row you accept: set `reviewed: true` and put your source in `source` in");
push("   `apps/web/src/lib/emergency/overdose-risk-rows.ts`.");
push("3. Run the hash command again (the rows are part of the bundle).");
push("4. Fill `apps/web/src/lib/emergency/review-approval.ts`: `approved: true`, your name, licence,");
push("   specialty, the date, the hash, and `scope` covering every section plus `overdose_risk` and");
push("   `disclaimer`.");
push("5. Open the pull request. `pnpm run test:emergency` runs in CI and fails on a half-signed state.");
push();
push("| Field | Value |");
push("| --- | --- |");
push("| Reviewer name | |");
push("| Licence / registration number | |");
push("| Specialty | |");
push("| Date signed | |");
push("| Bundle SHA-256 signed | |");
push("| Sections read (all five + risk table + disclaimer) | |");
push("| Changes requested | |");
push();
push("---");
push();
push(`The page's review notice while unsigned: **${REVIEW_NOTICE.titleAr}** — ${REVIEW_NOTICE.bodyAr}`);
push();

const target = "docs/emergency/REVIEW_PACK.md";
writeFileSync(target, lines.join("\n"), "utf8");
console.log(`wrote ${target} (${lines.length} lines, ${unreviewed} unreviewed rows)`);
