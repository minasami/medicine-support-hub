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
/**
 * The SPA catch-all: every extension-less path no earlier rule claims has to reach the app document.
 * Without it Amplify answers those URLs with a 404 and an empty body. The set written here always
 * ends with this rule, so a merge can never leave the app without it. On 26 Dec the read asked for
 * `app.rewriteRules`, a field the Amplify app object does not have, so it came back null, the merge
 * started from an empty list, and the write replaced the whole list with the static-route rules
 * alone: 35 of the 36 public URLs went to a 404 with no body.
 */
export const SPA_CATCH_ALL = {
  source:
    "</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|xml|webmanifest|html|wasm|mjs|br)$)([^.]+$)/>",
  target: "/index.html",
  status: "200",
};

/**
 * The public static pages (`/about`, `/privacy`, the hub pages ...). One exact rule per URL, in both
 * the trailing-slash and bare forms, because the sitemap lists the slash form and shared links
 * arrive without it. The list lives in a JSON file so the prerender step and this merge cannot
 * drift: scripts/prerender-static-pages.mjs fails the build if a route in INDEXABLE_STATIC_ROUTES
 * has no rule here.
 */
export const STATIC_PAGE_RULES = JSON.parse(
  readFileSync(new URL("../../infra/aws-phase1/static-page-rules.json", import.meta.url), "utf8"),
);

const OUR_RULES = [EMPLOYER_RULE, ...STATIC_PAGE_RULES, ...EMERGENCY_RULES];

/** Amplify's catch-all is written as a regex inside angle brackets, e.g. </^[^.]+$|.../>. */
const isCatchAll = (rule) => String(rule?.source ?? "").trim().startsWith("<");

export function mergeRewrites(rules) {
  const list = Array.isArray(rules) ? rules : [];
  const missing = OUR_RULES.filter(
    (rule) => !list.some((existing) => String(existing?.source ?? "").trim() === rule.source),
  );
  const hasCatchAll = list.some(isCatchAll);
  if (!missing.length && hasCatchAll) return { rules: list, changed: false };
  const at = list.findIndex(isCatchAll);
  const next = [...list];
  next.splice(at === -1 ? next.length : at, 0, ...missing.map((rule) => ({ ...rule })));
  // The catch-all is not optional: a list without it serves 404s for every route that has no file.
  if (!hasCatchAll) next.push({ ...SPA_CATCH_ALL });
  return { rules: next, changed: true };
}

const [, , inputPath, outputPath] = process.argv;
if (inputPath && outputPath) {
  const current = JSON.parse(readFileSync(inputPath, "utf8"));
  const { rules, changed } = mergeRewrites(current);
  writeFileSync(outputPath, `${JSON.stringify(rules, null, 2)}\n`, "utf8");
  console.log(
    changed
      ? `wrote ${rules.length} rules: ${rules.map((rule) => rule.source).join(", ")}`
      : "rules already present; nothing to do",
  );
}
