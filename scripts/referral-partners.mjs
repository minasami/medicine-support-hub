#!/usr/bin/env node
/**
 * Referral partner registry CLI. Reads apps/web/src/lib/careers/referral-partners.ts,
 * so the video descriptions, pinned comments and outreach emails are built from
 * the same entry the /careers-ai page renders.
 *
 *   pnpm referral:check                      # registry + generated copy; no network. Exit 1 on a stale link or a claim-rule break.
 *   pnpm referral:verify                     # fetch every link and platform page; exit 1 when one does not resolve.
 *   pnpm referral:copy --partner micro1 --surface pinned_comment --lang ar
 *   pnpm referral:lint-text --partner micro1 --file description.txt
 *
 * `check` is the gate to run before publishing anything about a partner;
 * `verify` is the only step that proves a link still resolves, and it is the
 * step that earns a new `verifiedAt` date.
 */
import { readFileSync } from "node:fs";
import {
  LINK_STALE_AFTER_DAYS,
  REFERRAL_PARTNERS,
  buildReferralCopy,
  claimViolations,
  commissionDisclosure,
  linkStatus,
  lintCopy,
  referralPartner,
} from "../apps/web/src/lib/careers/referral-partners.ts";

const SURFACES = ["video_description", "pinned_comment", "outreach_email"];
const LANGS = ["en", "ar"];

const argv = process.argv.slice(2);
const command = argv[0] ?? "check";
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

function pad(value, width) {
  const s = String(value);
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

function check() {
  let failures = 0;
  const fail = (message) => {
    failures += 1;
    console.log(`FAIL ${message}`);
  };

  console.log(`Referral partners (stale after ${LINK_STALE_AFTER_DAYS} days)\n`);
  console.log(`${pad("partner", 18)} ${pad("programme", 13)} ${pad("checked", 12)} ${pad("age", 5)} state`);
  for (const partner of REFERRAL_PARTNERS) {
    const status = linkStatus(partner);
    console.log(
      `${pad(partner.id, 18)} ${pad(partner.programme, 13)} ${pad(partner.verifiedAt, 12)} ${pad(`${status.ageDays}d`, 5)} ${status.state}`,
    );
    if (status.state === "stale") {
      fail(
        `${partner.id}: link last verified ${partner.verifiedAt} (${status.ageDays} days ago). Re-verify it with \`pnpm referral:verify\`, then update verifiedAt.`,
      );
    }
    if (partner.programme === "public_link" && !partner.referralUrl) fail(`${partner.id}: public_link without a referralUrl`);
    for (const link of partner.extraLinks ?? []) {
      const host = new URL(link.url).hostname;
      if (!partner.allowedHosts.includes(host)) fail(`${partner.id}: extra link host ${host} is not allowlisted`);
      if (!link.label?.en?.trim() || !link.label?.ar?.trim()) fail(`${partner.id}: extra link needs an en and ar label`);
    }
    if (partner.programme !== "public_link" && partner.referralUrl) fail(`${partner.id}: ${partner.programme} should not carry a referralUrl`);
    for (const field of ["payoutTerms", "disclaimer"]) {
      if (!partner[field]?.en?.trim() || !partner[field]?.ar?.trim()) fail(`${partner.id}: ${field} needs en and ar text`);
    }
    if (!partner.claimRules.length) fail(`${partner.id}: no claim rules recorded`);
    if (!partner.sources.length) fail(`${partner.id}: no sources recorded`);
  }

  console.log("\nGenerated copy\n");
  for (const partner of REFERRAL_PARTNERS) {
    for (const surface of SURFACES) {
      for (const language of LANGS) {
        let text;
        try {
          text = buildReferralCopy(partner, { surface, language });
        } catch (error) {
          // A partner with no public link is expected to refuse; anything else is a failure.
          if (partner.programme !== "public_link") continue;
          fail(`${partner.id} ${surface} ${language}: ${error.message}`);
          continue;
        }
        const problems = lintCopy(text, partner, language);
        if (problems.length) fail(`${partner.id} ${surface} ${language}: ${problems.join(", ")}`);
      }
    }
  }

  const notes = REFERRAL_PARTNERS.filter((p) => p.note);
  if (notes.length) {
    console.log("\nNotes carried with the entries\n");
    for (const partner of notes) console.log(`${partner.id}: ${partner.note}`);
  }

  console.log(failures ? `\n${failures} problem(s)` : "\nAll partners fresh, every surface carries the disclosure, no claim-rule breaks.");
  return failures ? 1 : 0;
}

async function verify() {
  let failures = 0;
  for (const partner of REFERRAL_PARTNERS) {
    const urls = [partner.platformUrl, ...(partner.referralUrl ? [partner.referralUrl] : [])];
    for (const url of urls) {
      let line;
      try {
        const response = await fetch(url, {
          redirect: "follow",
          headers: {
            "user-agent":
              "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
            accept: "text/html,application/xhtml+xml",
          },
        });
        const ok = response.status >= 200 && response.status < 400;
        line = `${response.status} ${response.url === url ? "" : `-> ${response.url}`}`.trim();
        if (!ok) {
          failures += 1;
          line += response.status === 403 || response.status === 429 ? "  (bot protection: confirm in a browser before trusting it)" : "  FAILED";
        }
      } catch (error) {
        failures += 1;
        line = `error: ${error.message}`;
      }
      console.log(`${pad(partner.id, 18)} ${pad(url.slice(0, 96), 98)} ${line}`);
    }
  }
  console.log(
    failures
      ? `\n${failures} link(s) did not resolve. Fix or replace them, then update verifiedAt in referral-partners.ts.`
      : `\nAll links resolved. Record today's date as verifiedAt in referral-partners.ts for each partner you checked.`,
  );
  return failures ? 1 : 0;
}

function copy() {
  const id = flag("partner");
  if (!id) throw new Error("--partner is required");
  const surface = flag("surface", "video_description");
  if (!SURFACES.includes(surface)) throw new Error(`--surface must be one of ${SURFACES.join(", ")}`);
  const language = flag("lang", "en");
  if (!LANGS.includes(language)) throw new Error("--lang must be en or ar");
  console.log(buildReferralCopy(referralPartner(id), { surface, language }));
  return 0;
}

function lintText() {
  const id = flag("partner");
  if (!id) throw new Error("--partner is required");
  const file = flag("file");
  const text = file ? readFileSync(file, "utf8") : flag("text", "");
  if (!text.trim()) throw new Error("pass --file <path> or --text <copy>");
  const language = flag("lang", "en");
  const partner = referralPartner(id);
  const problems = lintCopy(text, partner, language);
  const ruleHits = claimViolations(text, partner);
  if (problems.length) {
    console.log(`FAIL ${id}: ${problems.join(", ")}`);
    for (const hit of ruleHits) console.log(`  claim rule broken: ${hit}`);
    console.log(`\nThe commission disclosure for this copy is:\n${commissionDisclosure(language)}`);
    return 1;
  }
  console.log(`OK ${id}: disclosure present, no claim-rule breaks.`);
  return 0;
}

try {
  const code =
    command === "verify" ? await verify() : command === "copy" ? copy() : command === "lint-text" ? lintText() : command === "check" ? check() : (() => {
      throw new Error(`Unknown command: ${command}. Use check, verify, copy or lint-text.`);
    })();
  process.exit(code);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
