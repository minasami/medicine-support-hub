import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const DEFAULT_FEED_PATH = path.join(
  REPOSITORY_ROOT,
  "apps/web/public/data/jobs-external.json",
);
const DEFAULT_PUBLIC_DIRECTORY = path.join(
  REPOSITORY_ROOT,
  "apps/web/dist/public",
);
// The vacancies that left the feed, kept in the repository so a URL that Google already knows can say
// "this one is closed" instead of falling back to the app shell and reading as an open vacancy forever.
// scripts/jobs-ingest/retire.mjs maintains it; this script only renders it.
const DEFAULT_RETIRED_PATH = path.join(
  REPOSITORY_ROOT,
  "apps/web/public/data/jobs-retired.json",
);
const DEFAULT_SITE_ORIGIN = "https://medshub.tech";
const EMPLOYER_JOBS_PATH = "/jobs/employers/";

const CSS = `:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f8fafc;color:#0f172a;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,Arial,sans-serif}a{color:#0f766e}header{border-bottom:1px solid #e2e8f0;background:#fff}header a{display:block;max-width:42rem;margin:0 auto;padding:14px 20px;text-decoration:none;font-weight:600}main{max-width:42rem;margin:0 auto;padding:24px 20px 48px}.eyebrow{margin:0 0 6px;font-size:13px;color:#64748b}h1{margin:0 0 10px;font-size:26px;line-height:1.35}ul.meta{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0 0 18px;padding:0;list-style:none;font-size:13px;color:#475569}.excerpt{margin:0 0 18px;white-space:pre-wrap}.note{margin:0 0 16px;font-size:14px;color:#64748b}.cta{display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:600}.claim{margin:28px 0 0;padding:16px 18px;background:#fff;border:1px dashed #cbd5e1;border-radius:12px}.claim p{margin:0 0 10px;font-size:14px}.back{margin:26px 0 0;font-size:14px}footer{max-width:42rem;margin:0 auto;padding:0 20px 40px;font-size:12px;color:#64748b}`;

export function jobSlug(job) {
  let hash = 2166136261;
  for (const character of job.url) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36).slice(0, 6);
  const base = job.title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "vacancy"}-${suffix}`;
}

export function firstLineDescription(job) {
  return (job.excerpt.split(/\r?\n/, 1)[0]?.trim() || job.title).slice(0, 300);
}

export function normalizeSiteOrigin(
  value = process.env.VITE_PUBLIC_SITE_URL || DEFAULT_SITE_ORIGIN,
) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("VITE_PUBLIC_SITE_URL must be a valid public origin.");
  }
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "VITE_PUBLIC_SITE_URL must be a clean HTTP(S) origin without credentials, path, query, or hash.",
    );
  }
  return url.origin;
}

export function validateJobRecord(job) {
  if (!job || typeof job !== "object") {
    throw new Error("Vacancy record must be an object.");
  }
  for (const key of ["title", "employer", "excerpt", "url"]) {
    if (typeof job[key] !== "string" || !job[key].trim()) {
      throw new Error(`Vacancy record is missing a non-empty ${key}.`);
    }
  }
  let externalUrl;
  try {
    externalUrl = new URL(job.url);
  } catch {
    throw new Error(`Vacancy ${job.title} has an invalid employer URL.`);
  }
  if (
    !/^https?:$/.test(externalUrl.protocol) ||
    externalUrl.username ||
    externalUrl.password
  ) {
    throw new Error(
      `Vacancy ${job.title} must link to an HTTP(S) employer URL without credentials.`,
    );
  }
  return externalUrl;
}

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>\"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

function safeJson(value) {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (character) =>
      ({
        "<": "\\u003c",
        ">": "\\u003e",
        "&": "\\u0026",
        "\u2028": "\\u2028",
        "\u2029": "\\u2029",
      })[character],
  );
}

function absoluteOpeningUrl(job, origin) {
  const segment = encodeURIComponent(jobSlug(job));
  return `${origin}/jobs/opening/${segment}/`;
}

function jobLocation(location) {
  if (typeof location !== "string" || !location.trim()) return null;
  const parts = location.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const countryValue = parts.at(-1).toLowerCase();
  const addressCountry =
    countryValue === "egypt" || countryValue === "eg"
      ? "EG"
      : countryValue === "saudi arabia" || countryValue === "sa"
        ? "SA"
        : null;
  if (!addressCountry) return null;
  const addressLocality = parts.slice(0, -1).join(", ");
  if (!addressLocality) return null;
  return {
    "@type": "Place",
    address: {
      "@type": "PostalAddress",
      addressLocality,
      addressCountry,
    },
  };
}

function buildJobPosting(job) {
  const location = jobLocation(job.location);
  if (!location) return null;
  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    ...(job.posted_at ? { datePosted: job.posted_at } : {}),
    ...(job.employment_type ? { employmentType: job.employment_type } : {}),
    hiringOrganization: { "@type": "Organization", name: job.employer },
    jobLocation: location,
    description: job.excerpt,
    url: job.url,
    directApply: false,
  };
}

export function renderJobOpeningHtml(job, origin = normalizeSiteOrigin()) {
  const externalUrl = validateJobRecord(job);
  const canonicalUrl = absoluteOpeningUrl(job, origin);
  const description = firstLineDescription(job);
  const ogTitle = `${job.title} — ${job.employer}`;
  const organizationName = job.employer_ar || job.employer;
  const jobPosting = buildJobPosting(job);
  const location = job.location ? `<li>${escapeHtml(job.location)}</li>` : "";
  const employmentType = job.employment_type
    ? `<li>${escapeHtml(job.employment_type)}</li>`
    : "";
  const postedAt = job.posted_at
    ? `<li>نُشرت ${escapeHtml(job.posted_at)}</li>`
    : "";
  const footerSource = `${job.employer} — ${externalUrl.hostname}`;

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${job.title} — ${job.employer} | MedS Hub Jobs`)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(canonicalUrl)}">
<meta name="robots" content="index,follow">
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(ogTitle)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(canonicalUrl)}">
${jobPosting ? `<script type="application/ld+json">${safeJson(jobPosting)}</script>` : ""}
<style>${CSS}</style>
</head>
<body>
<header><a href="/jobs">MedS Hub · الوظائف</a></header>
<main>
<p class="eyebrow">وظيفة من ${escapeHtml(organizationName)}</p>
<h1>${escapeHtml(job.title)}</h1>
<ul class="meta">${location}${employmentType}${postedAt}</ul>
<p class="excerpt">${escapeHtml(job.excerpt)}</p>
<p class="note">ده مختصر من الإعلان. النص الكامل والتقديم على صفحة الشركة نفسها.</p>
<a class="cta" href="${escapeHtml(externalUrl.href)}" rel="noopener noreferrer nofollow" target="_blank">افتح الوظيفة على موقع ${escapeHtml(organizationName)}</a>
<section class="claim">
<p><strong>صاحب شركة؟</strong> الوظيفة دي منشورة على موقعكم. تقدر تنشرها على ميدس هب وتشوف المتقدمين بنفسك: النشر مجاني، والمتقدم بيوصلك باسمه وطريقة ترد عليه.</p>
<a href="${escapeHtml(`${origin}${EMPLOYER_JOBS_PATH}`)}">اعمل حساب شركة على MedS Hub</a>
</section>
<p class="back"><a href="/jobs">كل الوظائف على ميدس هب</a></p>
</main>
<footer>المصدر: ${escapeHtml(footerSource)}</footer>
</body>
</html>
`;
}

/**
 * A vacancy that is no longer in the feed.
 *
 * The page stays at the same URL the listing had, says plainly that it is closed, and carries
 * noindex and no JobPosting block, so a crawler that still holds the old URL drops it instead of
 * re-reading it as an open role. The marker meta tag is what the Cloudflare Worker reads to answer
 * 410 Gone rather than 200.
 */
export function renderClosedOpeningHtml(entry, origin = normalizeSiteOrigin()) {
  const slug = String(entry?.slug ?? "");
  if (!/^[A-Za-z0-9\u0600-\u06FF][A-Za-z0-9\u0600-\u06FF_-]*$/.test(slug)) {
    throw new Error(`Invalid retired vacancy slug: ${slug}`);
  }
  const title = typeof entry.title === "string" ? entry.title.trim() : "";
  const employer = typeof entry.employer === "string" ? entry.employer.trim() : "";
  const label = [title, employer].filter(Boolean).join(" — ");
  const heading = label
    ? `الوظيفة دي اتقفلت: ${label}`
    : "الوظيفة دي مش منشورة دلوقتي";
  const retiredOn =
    typeof entry.retired_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.retired_on)
      ? entry.retired_on
      : "";
  const retiredLine = retiredOn
    ? `<p class="note">شلناها من اللوحة في <time datetime="${escapeHtml(retiredOn)}">${escapeHtml(retiredOn)}</time>.</p>`
    : "";

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${heading} | MedS Hub Jobs`)}</title>
<meta name="description" content="${escapeHtml("الإعلان ده مش منشور على ميدس هب دلوقتي. شوف الوظائف المتاحة حالًا على لوحة ميدس هب.")}">
<meta name="robots" content="noindex,follow">
<meta name="msh-listing-status" content="closed">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(heading)}">
<meta property="og:url" content="${escapeHtml(`${origin}/jobs/opening/${encodeURIComponent(slug)}/`)}">
<style>${CSS}</style>
</head>
<body>
<header><a href="/jobs">MedS Hub · الوظائف</a></header>
<main>
<p class="eyebrow">إعلان قديم</p>
<h1>${escapeHtml(heading)}</h1>
<p class="excerpt">الإعلان ده كان منشور على ميدس هب، وبقى مش موجود على صفحة الشركة، فشلناه من اللوحة. سايبين اللينك ده بيقول الحقيقة بدل ما يفضل شغال كأن الوظيفة لسه مفتوحة.</p>
${retiredLine}
<p class="note">لو الشركة لسه بتوظف، وظايفها الحالية هتلاقيها على اللوحة.</p>
<a class="cta" href="/jobs">شوف الوظائف المتاحة دلوقتي</a>
<p class="back"><a href="/jobs">كل الوظائف على ميدس هب</a></p>
</main>
<footer>${escapeHtml(employer ? `الشركة: ${employer}` : "MedS Hub Jobs")}</footer>
</body>
</html>
`;
}

function escapeXml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character],
  );
}

export function buildJobsSitemap(jobs, origin = normalizeSiteOrigin()) {
  const urls = jobs.map((job) => absoluteOpeningUrl(job, origin));
  const uniqueUrls = [...new Set(urls)].sort();
  const entries = uniqueUrls
    .map((url) => `  <url><loc>${escapeXml(url)}</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

async function readRetiredList(retiredPath) {
  let raw;
  try {
    raw = JSON.parse(await readFile(retiredPath, "utf8"));
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  const listings = Array.isArray(raw?.listings) ? raw.listings : [];
  return listings.filter(
    (entry) => entry && typeof entry.slug === "string" && entry.slug.length > 0,
  );
}

export async function prerenderJobOpenings({
  feedPath = DEFAULT_FEED_PATH,
  retiredPath = DEFAULT_RETIRED_PATH,
  publicDirectory = DEFAULT_PUBLIC_DIRECTORY,
  siteOrigin = normalizeSiteOrigin(),
} = {}) {
  const feed = JSON.parse(await readFile(feedPath, "utf8"));
  if (!feed || !Array.isArray(feed.jobs)) {
    throw new Error(`Jobs feed must contain a jobs array: ${feedPath}`);
  }
  const retired = await readRetiredList(retiredPath);

  const openingRoot = path.join(publicDirectory, "jobs", "opening");
  const sitemapPath = path.join(publicDirectory, "sitemaps", "jobs.xml");
  const seenSlugs = new Set();
  const pages = [];

  for (const job of feed.jobs) {
    validateJobRecord(job);
    const slug = jobSlug(job);
    if (seenSlugs.has(slug)) {
      throw new Error(`Duplicate vacancy slug in feed: ${slug}`);
    }
    seenSlugs.add(slug);
    pages.push({ slug, html: renderJobOpeningHtml(job, siteOrigin) });
  }

  // A slug in the retired list that is back in the feed is open again; the retire step removes those,
  // but the page is written from the feed either way, so the order here does not matter.
  const closed = retired.filter((entry) => !seenSlugs.has(entry.slug));

  await rm(openingRoot, { recursive: true, force: true });
  await mkdir(openingRoot, { recursive: true });
  for (const page of pages) {
    const pageDirectory = path.join(openingRoot, page.slug);
    await mkdir(pageDirectory, { recursive: true });
    await writeFile(path.join(pageDirectory, "index.html"), page.html, "utf8");
  }
  const closedSlugs = new Set();
  for (const entry of closed) {
    if (closedSlugs.has(entry.slug)) continue;
    closedSlugs.add(entry.slug);
    const pageDirectory = path.join(openingRoot, entry.slug);
    await mkdir(pageDirectory, { recursive: true });
    await writeFile(
      path.join(pageDirectory, "index.html"),
      renderClosedOpeningHtml(entry, siteOrigin),
      "utf8",
    );
  }

  await mkdir(path.dirname(sitemapPath), { recursive: true });
  await writeFile(sitemapPath, buildJobsSitemap(feed.jobs, siteOrigin), "utf8");
  return {
    pages: pages.length,
    closedPages: closedSlugs.size,
    sitemapUrls: pages.length,
    siteOrigin,
    sitemapPath,
  };
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  prerenderJobOpenings()
    .then((result) => {
      console.log(
        `Prerendered ${result.pages} vacancy pages and ${result.closedPages} closed-vacancy pages, and refreshed ${result.sitemapPath} for ${result.siteOrigin}.`,
      );
    })
    .catch((error) => {
      console.error("Jobs prerender failed:", error);
      process.exitCode = 1;
    });
}
