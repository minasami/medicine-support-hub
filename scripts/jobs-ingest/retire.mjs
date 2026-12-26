#!/usr/bin/env node
/**
 * Keep the record of vacancies that left the jobs board.
 *
 * The board's feed (apps/web/public/data/jobs-external.json) only ever holds what the employers'
 * own careers pages list right now. That is the right source for what is open, but it is a bad
 * record of what used to be: a listing that disappears leaves a URL behind that Google may already
 * know, and serving the app shell there would read as an open vacancy forever.
 *
 * So this script diffs the feed against the previous committed version and appends every listing
 * that went away to apps/web/public/data/jobs-retired.json. The prerender (scripts/prerender-job-openings.mjs)
 * then writes a closed page at that URL, and the Cloudflare Worker answers 410 Gone for it.
 *
 * Two rules keep it honest:
 *  - A listing is retired only when its source reported `ok` in the new run. A source that failed,
 *    timed out or was skipped tells us nothing about its vacancies, so those are left alone rather
 *    than declared closed.
 *  - A slug that is back in the feed is removed from the list. Re-posting un-retires it.
 *
 * Usage: node scripts/jobs-ingest/retire.mjs [--old-ref HEAD] [--dry-run]
 */
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { jobSlug } from "../prerender-job-openings.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const FEED_RELATIVE = "apps/web/public/data/jobs-external.json";
const FEED_PATH = path.join(ROOT, FEED_RELATIVE);
const RETIRED_PATH = path.join(ROOT, "apps/web/public/data/jobs-retired.json");

const argv = process.argv.slice(2);
const DRY_RUN = argv.includes("--dry-run");
const oldRefIndex = argv.indexOf("--old-ref");
const OLD_REF = oldRefIndex > -1 ? argv[oldRefIndex + 1] : "HEAD";

const today = new Date().toISOString().slice(0, 10);

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function readPreviousFeed() {
  try {
    const raw = execFileSync("git", ["show", `${OLD_REF}:${FEED_RELATIVE}`], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function readRetired() {
  try {
    const parsed = await readJson(RETIRED_PATH);
    return Array.isArray(parsed?.listings) ? parsed.listings : [];
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
}

const previousFeed = readPreviousFeed();
const feed = await readJson(FEED_PATH);
const currentJobs = Array.isArray(feed?.jobs) ? feed.jobs : [];
const currentUrls = new Set(currentJobs.map((job) => job.url));
const currentSlugs = new Set(currentJobs.map((job) => jobSlug(job)));
const sourceStatus = new Map(
  (Array.isArray(feed?.sources) ? feed.sources : []).map((source) => [
    source.id,
    source.status,
  ]),
);

const retired = (await readRetired()).filter(
  (entry) => entry && typeof entry.slug === "string" && !currentSlugs.has(entry.slug),
);
const retiredSlugs = new Set(retired.map((entry) => entry.slug));

const previousJobs = Array.isArray(previousFeed?.jobs) ? previousFeed.jobs : [];
let added = 0;
let heldBack = 0;
for (const job of previousJobs) {
  if (!job || typeof job.url !== "string" || currentUrls.has(job.url)) continue;
  const status = sourceStatus.get(job.source_id);
  if (status !== "ok") {
    // The source did not answer this run, so its listings are unknown, not closed.
    heldBack += 1;
    continue;
  }
  const slug = jobSlug(job);
  if (retiredSlugs.has(slug)) continue;
  retiredSlugs.add(slug);
  retired.push({
    slug,
    title: typeof job.title === "string" ? job.title : "",
    employer: typeof job.employer === "string" ? job.employer : "",
    url: job.url,
    retired_on: today,
  });
  added += 1;
}

// Oldest last: the file stays readable and the diff of a normal run is one or two lines at the end.
retired.sort((left, right) => String(left.retired_on).localeCompare(String(right.retired_on)));

const payload = {
  updated_at: today,
  note: "Vacancies that left the jobs board. scripts/jobs-ingest/retire.mjs maintains this list; scripts/prerender-job-openings.mjs renders a closed page for each slug, and the Cloudflare Worker answers 410 for it.",
  listings: retired,
};

const previousPayload = await readRetired().catch(() => []);
const unchanged =
  JSON.stringify(previousPayload) === JSON.stringify(retired.listings);

if (DRY_RUN) {
  console.log(
    `dry run: ${retired.length} retired listings, ${added} newly retired, ${heldBack} held back (source not ok)`,
  );
} else if (unchanged) {
  console.log(`no change: ${retired.length} retired listings`);
} else {
  await writeFile(RETIRED_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(
    `wrote ${path.relative(ROOT, RETIRED_PATH)}: ${retired.length} retired listings (${added} newly retired, ${heldBack} held back)`,
  );
}
