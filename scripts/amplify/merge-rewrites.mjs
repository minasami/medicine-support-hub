#!/usr/bin/env node
/**
 * Insert the jobs vacancy-page rewrite into an Amplify app's existing rule list.
 *
 * The vacancy pages are static files at `jobs/opening/<slug>/index.html`. The app's last rule rewrites every
 * extension-less path to the app shell, so without a rule above it those pages can never be served and a
 * shared vacancy link has no title for WhatsApp or any other chat app to show.
 *
 * This inserts exactly one rule, before the catch-all, and changes nothing else. Running it twice is a no-op.
 *
 * Usage: node scripts/amplify/merge-rewrites.mjs current.json next.json
 */
import { readFileSync, writeFileSync } from "node:fs";

export const VACANCY_RULE = {
  source: "/jobs/opening/<*>/",
  target: "/jobs/opening/<*>/index.html",
  status: "200",
};

/** Amplify's catch-all is written as a regex inside angle brackets, e.g. </^[^.]+$|.../>. */
const isCatchAll = (rule) => String(rule?.source ?? "").trim().startsWith("<");

export function mergeRewrites(rules) {
  const list = Array.isArray(rules) ? rules : [];
  if (list.some((rule) => String(rule?.source ?? "").trim() === VACANCY_RULE.source)) {
    return { rules: list, changed: false };
  }
  const at = list.findIndex(isCatchAll);
  const next = [...list];
  next.splice(at === -1 ? next.length : at, 0, { ...VACANCY_RULE });
  return { rules: next, changed: true };
}

const [, , inputPath, outputPath] = process.argv;
if (inputPath && outputPath) {
  const current = JSON.parse(readFileSync(inputPath, "utf8"));
  const { rules, changed } = mergeRewrites(current);
  writeFileSync(outputPath, `${JSON.stringify(rules, null, 2)}\n`, "utf8");
  console.log(changed ? `inserted ${VACANCY_RULE.source} before the catch-all` : "rule already present; nothing to do");
}
