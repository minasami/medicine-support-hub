#!/usr/bin/env node
/**
 * Insert explicit rewrites for static public pages into an Amplify app's existing rule list.
 * The SPA catch-all would otherwise send extension-less URLs to the app shell instead of their
 * route-specific HTML files. This keeps the vacancy pages and emergency directory reachable while
 * preserving the other current rules.
 *
 * Missing rules are inserted before the catch-all. Running the merge twice is a no-op.
 *
 * Usage: node scripts/amplify/merge-rewrites.mjs current.json next.json
 */
import { readFileSync, writeFileSync } from "node:fs";

export const VACANCY_RULE = {
  source: "/jobs/opening/<*>/",
  target: "/jobs/opening/<*>/index.html",
  status: "200",
};

/** The employer page: one static file, served at /jobs/employers/ so a chat app can preview it. */
export const EMPLOYER_RULE = {
  source: "/jobs/employers/",
  target: "/jobs/employers/index.html",
  status: "200",
};

/**
 * The emergency directory: the hub, and one prerendered page per governorate
 * (`/emergency/<governorate>`). The two exact rules come first; the two wildcard rules below them
 * serve the governorate shells. Without them the SPA catch-all would answer a governorate URL with
 * the root document, whose title and canonical belong to the home page.
 */
export const EMERGENCY_RULES = [
  { source: "/emergency", target: "/emergency/index.html", status: "200" },
  { source: "/emergency/", target: "/emergency/index.html", status: "200" },
  // No wildcard rule here. Amplify rejects a wildcard followed by a slash ("/emergency/<*>"), so
  // the pair could never be written, and the single wildcard that is valid rewrites a trailing-slash
  // governorate URL to ".../aswan//index.html". The governorate documents are served today without
  // these rules; adding half of the pair would risk the pages that work. The exact rules are the ones
  // that are missing and safe.
  // The router's alias for the same screen. It has its own prerendered document (noindex, canonical
  // to /emergency) so that a visitor who opens /poisoning is not sent the site's root document, which
  // carries the analytics snippet and the home page's title.
  { source: "/poisoning", target: "/poisoning/index.html", status: "200" },
  { source: "/poisoning/", target: "/poisoning/index.html", status: "200" },
];

/**
 * What this workflow may write. Amplify refuses any rule whose source ends in a wildcard followed by
 * a slash ("The wildcard pattern in custom rules expression is invalid when followed by a /"), which
 * is why the vacancy rule and the emergency wildcard pair are not in this list: a set containing them
 * is rejected whole, so the exact rules below could never be written either. They stay above as the
 * record of what those routes need once their source form is fixed.
 */
const OUR_RULES = [EMPLOYER_RULE, ...EMERGENCY_RULES];

/** Amplify's catch-all is written as a regex inside angle brackets, e.g. </^[^.]+$|.../>. */
const isCatchAll = (rule) => String(rule?.source ?? "").trim().startsWith("<");

export function mergeRewrites(rules) {
  const list = Array.isArray(rules) ? rules : [];
  const missing = OUR_RULES.filter(
    (rule) => !list.some((existing) => String(existing?.source ?? "").trim() === rule.source),
  );
  if (!missing.length) return { rules: list, changed: false };
  const at = list.findIndex(isCatchAll);
  const next = [...list];
  next.splice(at === -1 ? next.length : at, 0, ...missing.map((rule) => ({ ...rule })));
  return { rules: next, changed: true };
}

const [, , inputPath, outputPath] = process.argv;
if (inputPath && outputPath) {
  const current = JSON.parse(readFileSync(inputPath, "utf8"));
  const { rules, changed } = mergeRewrites(current);
  writeFileSync(outputPath, `${JSON.stringify(rules, null, 2)}\n`, "utf8");
  console.log(changed ? `inserted ${OUR_RULES.map((rule) => rule.source).join(", ")} before the catch-all` : "rules already present; nothing to do");
}
