import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildJobsSitemap,
  firstLineDescription,
  jobSlug,
  normalizeSiteOrigin,
  prerenderJobOpenings,
  renderClosedOpeningHtml,
  renderJobOpeningHtml,
} from "../prerender-job-openings.mjs";

const job = {
  id: "example-1",
  source_id: "example-careers",
  employer: "Example & Co.",
  title: "Senior Pharmacist <Care>",
  location: "Cairo, Egypt",
  employment_type: "Full time",
  posted_at: "2026-12-23",
  excerpt: "First line <role> & details\nSecond line stays visible.",
  url: "https://careers.example/jobs/321?team=rx&region=eg",
};

test("the prerender slug follows the app's deterministic title+URL convention", () => {
  assert.equal(jobSlug(job), "senior-pharmacist-care-144ee4");
  assert.match(jobSlug(job), /^senior-pharmacist-care-[a-z0-9]{1,6}$/);
});

test("description uses only the excerpt's first line and safely escapes visible HTML", () => {
  assert.equal(firstLineDescription(job), "First line <role> & details");
  const html = renderJobOpeningHtml(job, "https://medshub.tech");
  assert.match(
    html,
    /<meta name="description" content="First line &lt;role&gt; &amp; details">/,
  );
  assert.match(html, /<h1>Senior Pharmacist &lt;Care&gt;<\/h1>/);
  assert.match(html, /Second line stays visible\./);
  assert.equal(
    (html.match(/<script\b/g) ?? []).length,
    1,
    "only inert JSON-LD is included, no JavaScript is needed",
  );
});

test("JSON-LD preserves the client JobPosting fields and safely escapes script text", () => {
  const hostile = {
    ...job,
    excerpt: "role </script><script>alert(1)</script>",
  };
  const html = renderJobOpeningHtml(hostile, "https://medshub.tech");
  const match = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  );
  assert.ok(match);
  const jsonLd = JSON.parse(match[1]);
  assert.deepEqual(jsonLd, {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: hostile.title,
    datePosted: hostile.posted_at,
    employmentType: hostile.employment_type,
    hiringOrganization: { "@type": "Organization", name: hostile.employer },
    jobLocation: {
      "@type": "Place",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Cairo",
        addressCountry: "EG",
      },
    },
    description: hostile.excerpt,
    url: hostile.url,
    directApply: false,
  });
  assert.deepEqual(jsonLd.jobLocation.address, {
    "@type": "PostalAddress",
    addressLocality: "Cairo",
    addressCountry: "EG",
  });
  assert.doesNotMatch(match[1], /<\/script/i);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/i);
});

test("Saudi Arabia location suffix maps to its country code", () => {
  const html = renderJobOpeningHtml(
    { ...job, location: "Riyadh, Saudi Arabia" },
    "https://medshub.tech",
  );
  const match = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  );
  assert.ok(match);
  assert.equal(JSON.parse(match[1]).jobLocation.address.addressCountry, "SA");
});

test("entries without a feed location or supported country omit JobPosting JSON-LD", () => {
  for (const location of [undefined, "Cairo", "Cairo, Unknownland"]) {
    const html = renderJobOpeningHtml({ ...job, location }, "https://medshub.tech");
    assert.doesNotMatch(html, /application\/ld\+json/);
    assert.match(html, /<h1>Senior Pharmacist/);
  }
});

test("canonical and sitemap URLs use the public origin and the same encoded job slug", () => {
  const slug = jobSlug(job);
  const url = `https://medshub.tech/jobs/opening/${encodeURIComponent(slug)}/`;
  const html = renderJobOpeningHtml(job, "https://medshub.tech");
  const sitemap = buildJobsSitemap([job], "https://medshub.tech");
  assert.ok(html.includes(`<link rel="canonical" href="${url}">`));
  assert.deepEqual(
    [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]),
    [url],
  );
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 1);
  assert.equal(
    normalizeSiteOrigin("https://medshub.tech/"),
    "https://medshub.tech",
  );
  assert.throws(
    () => normalizeSiteOrigin("https://medshub.tech/path"),
    /clean HTTP\(S\) origin/,
  );
});

test("build output contains current-feed pages only and refreshes the jobs sitemap", async (t) => {
  const temporaryRoot = await mkdtemp(
    path.join(os.tmpdir(), "jobs-prerender-"),
  );
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const feedPath = path.join(temporaryRoot, "jobs-external.json");
  const publicDirectory = path.join(temporaryRoot, "dist", "public");
  const stalePath = path.join(
    publicDirectory,
    "jobs",
    "opening",
    "stale-listing",
    "index.html",
  );
  const staleSitemapPath = path.join(publicDirectory, "sitemaps", "jobs.xml");
  const secondJob = {
    ...job,
    id: "example-2",
    title: "Pharmacist Morning",
    url: "https://careers.example/jobs/322",
  };
  await mkdir(path.dirname(stalePath), { recursive: true });
  await mkdir(path.dirname(staleSitemapPath), { recursive: true });
  await writeFile(stalePath, "stale", "utf8");
  await writeFile(
    staleSitemapPath,
    "<urlset><url><loc>https://medshub.tech/jobs/opening/stale-listing/</loc></url></urlset>",
    "utf8",
  );
  await writeFile(feedPath, JSON.stringify({ jobs: [job, secondJob] }), "utf8");

  const result = await prerenderJobOpenings({
    feedPath,
    retiredPath: path.join(temporaryRoot, "no-retired-list.json"),
    publicDirectory,
    siteOrigin: "https://medshub.tech",
  });
  assert.equal(result.pages, 2);
  assert.equal(result.closedPages, 0);
  assert.equal(result.sitemapUrls, 2);
  await assert.rejects(readFile(stalePath, "utf8"));

  const generatedPath = path.join(
    publicDirectory,
    "jobs",
    "opening",
    jobSlug(job),
    "index.html",
  );
  const generated = await readFile(generatedPath, "utf8");
  assert.ok(
    generated.includes(
      job.title.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    ),
  );
  assert.ok(generated.includes("Second line stays visible."));
  const sitemap = await readFile(
    path.join(publicDirectory, "sitemaps", "jobs.xml"),
    "utf8",
  );
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 2);
  const sitemapLocs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (match) => match[1],
  );
  const expectedSitemapLocs = [job, secondJob]
    .map(
      (currentJob) =>
        `https://medshub.tech/jobs/opening/${encodeURIComponent(jobSlug(currentJob))}/`,
    )
    .sort();
  assert.deepEqual(sitemapLocs, expectedSitemapLocs);
  assert.doesNotMatch(sitemap, /stale-listing|jobs\/employers/);
});

test("a vacancy that left the feed keeps its URL and says it is closed", async (t) => {
  const temporaryRoot = await mkdtemp(
    path.join(os.tmpdir(), "jobs-retired-"),
  );
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const feedPath = path.join(temporaryRoot, "jobs-external.json");
  const retiredPath = path.join(temporaryRoot, "jobs-retired.json");
  const publicDirectory = path.join(temporaryRoot, "dist", "public");
  const closedSlug = "branch-manager-old-abc123";
  const reopened = { ...job, id: "example-3", title: "Reopened Role" };
  await writeFile(feedPath, JSON.stringify({ jobs: [job, reopened] }), "utf8");
  await writeFile(
    retiredPath,
    JSON.stringify({
      listings: [
        { slug: closedSlug, title: "Branch Manager", employer: "Example & Co.", retired_on: "2026-12-20" },
        { slug: jobSlug(reopened), title: "Reopened Role", retired_on: "2026-12-01" },
      ],
    }),
    "utf8",
  );

  const result = await prerenderJobOpenings({
    feedPath,
    retiredPath,
    publicDirectory,
    siteOrigin: "https://medshub.tech",
  });
  assert.equal(result.pages, 2);
  assert.equal(result.closedPages, 1, "a slug back in the feed is open, not closed");

  const closed = await readFile(
    path.join(publicDirectory, "jobs", "opening", closedSlug, "index.html"),
    "utf8",
  );
  assert.match(closed, /<meta name="robots" content="noindex,follow">/);
  assert.match(closed, /<meta name="msh-listing-status" content="closed">/);
  assert.match(closed, /Branch Manager/);
  assert.match(closed, /<time datetime="2026-12-20">/);
  assert.doesNotMatch(closed, /application\/ld\+json/, "a closed page must not carry JobPosting");
  assert.doesNotMatch(closed, /<link rel="canonical"/);

  const reopenedHtml = await readFile(
    path.join(publicDirectory, "jobs", "opening", jobSlug(reopened), "index.html"),
    "utf8",
  );
  assert.match(reopenedHtml, /application\/ld\+json/);
  assert.doesNotMatch(reopenedHtml, /msh-listing-status/);

  const sitemap = await readFile(
    path.join(publicDirectory, "sitemaps", "jobs.xml"),
    "utf8",
  );
  assert.doesNotMatch(sitemap, new RegExp(closedSlug), "closed pages stay out of the sitemap");
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 2);
});

test("a retired slug that could escape its directory is refused", () => {
  assert.throws(
    () => renderClosedOpeningHtml({ slug: "../jobs" }, "https://medshub.tech"),
    /Invalid retired vacancy slug/,
  );
  assert.throws(
    () => renderClosedOpeningHtml({ slug: "a/b" }, "https://medshub.tech"),
    /Invalid retired vacancy slug/,
  );
});
