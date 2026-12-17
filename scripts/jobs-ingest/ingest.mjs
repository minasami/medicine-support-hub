#!/usr/bin/env node
/**
 * Jobs ingestion for the MedS Hub Jobs board.
 *
 * Reads scripts/jobs-ingest/sources.json, fetches each enabled source's own public vacancy list,
 * and writes apps/web/public/data/jobs-external.json: a short excerpt, the job title, the employer,
 * the location and the canonical link to the employer's own page.
 *
 * Rules this file exists to keep:
 *  - Only an employer's own careers site, or the careers portal of the ATS it runs itself.
 *  - robots.txt is read for every source on every run and enforced; a disallowed path is skipped.
 *  - A short excerpt only (EXCERPT_LIMIT characters), never the full posting.
 *  - No applicant data is read or stored from anyone's system.
 *
 * Usage: node scripts/jobs-ingest/ingest.mjs [--dry-run] [--only <source-id>] [--verbose]
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, "../..");
const SOURCES_PATH = path.join(HERE, "sources.json");
const OUTPUT_PATH = path.join(ROOT, "apps/web/public/data/jobs-external.json");

const EXCERPT_LIMIT = 300;
// A posting nobody has touched in half a year is not a vacancy a candidate should act on.
const STALE_AFTER_DAYS = 180;
// Roles the board is for, and roles that sit next to them in a pharmacy or pharma business.
const PHARMACY_ROLE = /pharmac|صيدل|صيدلي|صيدلية|معاون|pharmacy/i;
const ADJACENT_ROLE = /medical rep|مندوب طبي|دليفري|توصيل|delivery|call cent|كول سنتر|branch manager|مدير فرع|assistant|مساعد|quality|جودة|\bqc\b|\bqa\b|validation|compliance|regulatory|registration|تسجيل|production|تصنيع|manufactur|formulation|clinical|microbiolog|pharmacovigilance|drug safety|medical content|product manager|key account|sales representative|disease area|supply chain|warehouse|مخازن/i;
const FETCH_TIMEOUT_MS = 20000;
const USER_AGENT =
  "MedSHubJobsBot/1.0 (+https://medshub.tech/jobs; employer careers pages only; contact ms@medicinesupport.app)";

const argv = new Set(process.argv.slice(2));
const DRY_RUN = argv.has("--dry-run");
const VERBOSE = argv.has("--verbose");
const onlyIndex = process.argv.indexOf("--only");
const ONLY = onlyIndex > -1 ? process.argv[onlyIndex + 1] : null;

const log = (...args) => {
  if (VERBOSE) console.error(...args);
};

/* ------------------------------------------------------------------ fetching */

async function fetchText(url, accept = "text/html,application/json;q=0.9,*/*;q=0.8") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept, "accept-language": "ar,en;q=0.8" },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ robots.txt */

const OUR_AGENTS = ["medshubjobsbot"];

/**
 * Minimal robots.txt evaluation: longest matching rule wins, Allow beats Disallow on a tie.
 * Returns {allowed, reason}. A missing robots.txt (404) means nothing is disallowed.
 */
export function evaluateRobots(text, pathname) {
  const groups = [];
  let current = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      current = { agents: [value.toLowerCase()], rules: [] };
      groups.push(current);
      continue;
    }
    if (!current) continue;
    if (field === "allow" || field === "disallow") {
      if (value === "" && field === "disallow") continue; // "Disallow:" with no path allows everything
      current.rules.push({ type: field, path: value });
    }
  }
  const applies = groups.filter(group => group.agents.some(agent => OUR_AGENTS.includes(agent) || agent === "*"));
  // A specific group for our own agent wins over the wildcard group.
  const specific = applies.filter(group => group.agents.some(agent => OUR_AGENTS.includes(agent)));
  const chosen = specific.length ? specific : applies.filter(group => group.agents.includes("*"));
  const rules = chosen.flatMap(group => group.rules);
  if (!rules.length) return { allowed: true, reason: "no rule applies" };
  let best = null;
  for (const rule of rules) {
    if (!rule.path) continue;
    const pattern = rule.path.replace(/\*/g, "");
    const matches = rule.path.endsWith("$")
      ? pathname === pattern.replace(/\$$/, "")
      : pathname.startsWith(pattern) || pattern === "";
    if (!matches) continue;
    const length = pattern.length;
    if (!best || length > best.length || (length === best.length && rule.type === "allow")) {
      best = { type: rule.type, length, path: rule.path };
    }
  }
  if (!best) return { allowed: true, reason: "no rule matches this path" };
  return { allowed: best.type === "allow", reason: `${best.type} ${best.path}` };
}

const robotsTextCache = new Map();

async function robotsVerdict(targetUrl) {
  const url = new URL(targetUrl);
  const robotsUrl = `${url.origin}/robots.txt`;
  let cached = robotsTextCache.get(robotsUrl);
  if (!cached) {
    try {
      cached = { text: await fetchText(robotsUrl, "text/plain,*/*;q=0.5") };
    } catch (error) {
      const message = String(error?.message ?? error);
      // A missing robots.txt is not a refusal; anything else we could not read is treated as a refusal.
      cached = /HTTP 404/.test(message) ? { missing: true } : { error: message };
    }
    robotsTextCache.set(robotsUrl, cached);
  }
  if (cached.missing) return { url: robotsUrl, allowed: true, reason: "no robots.txt (404)" };
  if (cached.error) return { url: robotsUrl, allowed: false, reason: `robots.txt unreadable: ${cached.error}` };
  const verdict = evaluateRobots(cached.text, url.pathname);
  return { url: robotsUrl, ...verdict };
}

/* ------------------------------------------------------------------ helpers */

export function stripHtml(value) {
  return String(value ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function excerpt(value, limit = EXCERPT_LIMIT) {
  const text = stripHtml(value);
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export function slugify(value) {
  const base = String(value ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
  return base || "vacancy";
}

const shortHash = value => {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
};

const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();

/** "Cairo, Cairo, Egypt, Egypt" is the same place said twice. */
function joinLocation(...parts) {
  const seen = new Set();
  const out = [];
  for (const part of parts.map(clean).filter(Boolean)) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out.join(", ");
}

/** Which of the board's two tabs a posting belongs in. Never a reason to drop it. */
export function categoryOf(title) {
  if (PHARMACY_ROLE.test(title)) return "pharmacy";
  if (ADJACENT_ROLE.test(title)) return "pharmacy_adjacent";
  return "other";
}

const isStale = postedAt => {
  if (!postedAt) return false;
  const when = Date.parse(`${postedAt}T00:00:00Z`);
  if (Number.isNaN(when)) return false;
  return Date.now() - when > STALE_AFTER_DAYS * 86400000;
};

function normaliseDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  // Zoho returns yyyy-mm-dd; Workable returns an ISO date.
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // Zoho's career site can also show dd/mm/yyyy.
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ parsers */

/** Zoho Recruit career sites ship the whole published job list as JSON in a hidden input. */
export function parseZoho(html) {
  const tag = /<input[^>]*id="jobs"[^>]*>/i.exec(html)?.[0];
  if (!tag) throw new Error("no jobs payload in the page");
  const value = /value="([^"]*)"/i.exec(tag)?.[1];
  if (!value) throw new Error("empty jobs payload");
  const decoded = value
    .replace(/&#34;/g, '"')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  const rows = JSON.parse(decoded);
  if (!Array.isArray(rows)) throw new Error("jobs payload is not a list");
  return rows
    .filter(row => row && row.Publish !== false && row.Posting_Title)
    .map(row => ({
      external_id: String(row.id ?? ""),
      title: clean(row.Posting_Title),
      location: joinLocation(row.City, row.State, row.Country),
      employment_type: clean(row.Job_Type),
      experience: clean(row.Work_Experience),
      posted_at: normaliseDate(row.Date_Opened),
      description: row.Job_Description ?? "",
    }));
}

/** Workable's public widget API is the same JSON its careers page renders. */
export function parseWorkable(json) {
  const rows = Array.isArray(json?.jobs) ? json.jobs : [];
  return rows.map(row => ({
    external_id: clean(row.shortcode || row.code || row.url),
    title: clean(row.title),
    location: joinLocation(row.city, row.state, row.country),
    employment_type: clean(row.employment_type),
    experience: clean(row.experience),
    posted_at: normaliseDate(row.published_on || row.created_at),
    description: row.description ?? "",
  }));
}

/** schema.org JobPosting blocks, for any employer ATS that publishes structured data. */
export function parseJsonLd(html) {
  const blocks = [...String(html).matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const found = [];
  const employmentLabels = {
    FULL_TIME: "Full time",
    PART_TIME: "Part time",
    CONTRACTOR: "Contract",
    TEMPORARY: "Temporary",
    INTERN: "Internship",
    VOLUNTEER: "Volunteer",
    PER_DIEM: "Per diem",
    JOB_SHARING: "Job sharing",
  };
  for (const block of blocks) {
    let parsed;
    try {
      parsed = JSON.parse(block[1].trim());
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed) ? parsed : parsed?.["@graph"] ?? [parsed];
    for (const node of nodes) {
      if (!node || node["@type"] !== "JobPosting") continue;
      const place = node.jobLocation?.address ?? node.jobLocation?.[0]?.address ?? null;
      const countryValue = place?.addressCountry;
      const country = typeof countryValue === "object"
        ? countryValue.name ?? countryValue.identifier ?? ""
        : countryValue;
      const countryName = String(country ?? "").toUpperCase() === "EG" ? "Egypt" : country;
      const employmentTypes = Array.isArray(node.employmentType) ? node.employmentType : [node.employmentType];
      found.push({
        external_id: clean(node.identifier?.value ?? node.url ?? node.title),
        title: clean(node.title),
        location: place ? joinLocation(place.addressLocality ?? place.addressRegion, countryName) : "",
        employment_type: employmentTypes.map(value => employmentLabels[String(value ?? "").toUpperCase()] ?? clean(value)).filter(Boolean).join(", "),
        experience: "",
        posted_at: normaliseDate(node.datePosted),
        description: node.description ?? "",
        url: node.url ?? null,
      });
    }
  }
  return found;
}

function parseAnchorHrefs(html) {
  return [...String(html).matchAll(/<a\b[^>]*\bhref=(["'])(.*?)\1[^>]*>/gis)]
    .map(match => match[2]
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'"));
}

/** Public Teamtailor career pages link to individual job pages with JobPosting JSON-LD. */
export function parseTeamtailorJobUrls(html, baseUrl) {
  const base = new URL(baseUrl);
  const links = new Set();
  for (const href of parseAnchorHrefs(html)) {
    let url;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (url.origin !== base.origin || !/^\/jobs\/\d+-[a-z0-9-]+\/?$/i.test(url.pathname)) continue;
    url.hash = "";
    links.add(url.href);
  }
  return [...links].sort();
}

export function parseTeamtailorNextPageUrl(html, baseUrl) {
  const base = new URL(baseUrl);
  for (const href of parseAnchorHrefs(html)) {
    let url;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (url.origin === base.origin && url.pathname === "/jobs/show_more" && url.searchParams.has("page")) {
      url.hash = "";
      return url.href;
    }
  }
  return null;
}

async function mapLimit(items, limit, operation) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await operation(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/* ------------------------------------------------------------------ main */

async function ingestSource(source, previous) {
  const robots = await robotsVerdict(source.list_url);
  if (!robots.allowed) {
    return { jobs: [], status: "skipped", reason: `robots.txt: ${robots.reason}`, robots };
  }

  const jobs = [];
  let sourceStatus = "ok";
  let sourceReason = null;
  if (source.kind === "zoho-recruit") {
    const html = await fetchText(source.list_url);
    for (const row of parseZoho(html)) {
      jobs.push({
        ...row,
        // Zoho serves the posting at /jobs/Careers/<id>; the slug in its own links is decorative and
        // sometimes Arabic, so the id alone keeps the URL stable and ASCII.
        url: (source.job_url_template ?? "").replace("{id}", row.external_id).replace("/{slug}", ""),
      });
    }
  } else if (source.kind === "workable") {
    const json = JSON.parse(await fetchText(source.widget_url ?? source.list_url, "application/json"));
    for (const row of parseWorkable(json)) {
      jobs.push({
        ...row,
        url: (source.job_url_template ?? "").replace("{shortcode}", row.external_id),
      });
    }
  } else if (source.kind === "jsonld") {
    const html = await fetchText(source.list_url);
    for (const row of parseJsonLd(html)) {
      jobs.push({ ...row, url: row.url ?? source.list_url });
    }
  } else if (source.kind === "linked-jsonld") {
    const jobUrls = new Set();
    const seenListingPages = new Set();
    let listingUrl = source.list_url;
    let paginationIssue = false;

    while (listingUrl && seenListingPages.size < 10) {
      if (seenListingPages.has(listingUrl)) break;
      seenListingPages.add(listingUrl);
      const listingRobots = listingUrl === source.list_url ? robots : await robotsVerdict(listingUrl);
      if (!listingRobots.allowed) {
        return { jobs: [], status: "skipped", reason: `robots.txt: ${listingRobots.reason}`, robots: listingRobots };
      }
      const html = listingUrl === source.list_url ? await fetchText(source.list_url) : await fetchText(listingUrl);
      for (const url of parseTeamtailorJobUrls(html, source.list_url)) jobUrls.add(url);
      const nextPage = parseTeamtailorNextPageUrl(html, source.list_url);
      if (!nextPage || seenListingPages.has(nextPage)) {
        listingUrl = null;
        break;
      }
      listingUrl = nextPage;
    }
    if (listingUrl && seenListingPages.size >= 10) paginationIssue = true;
    if (!jobUrls.size) throw new Error("no public job detail links in the careers page");

    const pages = await mapLimit([...jobUrls], 3, async url => {
      const jobRobots = await robotsVerdict(url);
      if (!jobRobots.allowed) return { url, refused: `robots.txt: ${jobRobots.reason}` };
      try {
        const detailHtml = await fetchText(url);
        const posting = parseJsonLd(detailHtml)[0];
        if (!posting) return { url, issue: "no JobPosting JSON-LD" };
        return { url, posting: { ...posting, url: posting.url ?? url } };
      } catch (error) {
        const reason = String(error?.message ?? error);
        if (/HTTP 403|HTTP 429/.test(reason)) return { url, refused: reason };
        return { url, issue: reason };
      }
    });

    const refused = pages.filter(page => page.refused);
    if (refused.length) {
      return {
        jobs: [], status: "skipped",
        reason: `source refused ${refused.length} linked job page(s); no listings ingested`, robots,
      };
    }
    for (const page of pages) if (page.posting) jobs.push(page.posting);
    const issues = pages.filter(page => page.issue);
    if (!jobs.length) {
      return { jobs: [], status: "failed", reason: `no readable job pages among ${jobUrls.size} links`, robots };
    }
    const reasons = [];
    if (paginationIssue) reasons.push("careers listing pagination exceeded the 10-page safety limit");
    if (issues.length) reasons.push(`${issues.length} of ${jobUrls.size} linked job page(s) unavailable or missing JobPosting data`);
    if (reasons.length) {
      sourceStatus = "partial";
      sourceReason = reasons.join("; ");
      log(`${source.id}: ${sourceReason}`);
    }
  } else {
    return { jobs: [], status: "unsupported", reason: `no parser for kind ${source.kind}`, robots };
  }

  const hasPostedDate = postedAt => typeof postedAt === "string" && !Number.isNaN(Date.parse(`${postedAt}T00:00:00Z`));
  const missingDateCount = jobs.filter(job => !hasPostedDate(job.posted_at)).length;
  const usable = jobs.filter(job => job.title && job.url && /^https?:\/\//.test(job.url) && hasPostedDate(job.posted_at));
  const detailRobots = await Promise.all(usable.map(job => robotsVerdict(job.url)));
  const disallowedDetails = detailRobots.filter(verdict => !verdict.allowed);
  if (disallowedDetails.length) {
    return {
      jobs: [], status: "skipped",
      reason: `robots.txt disallows ${disallowedDetails.length} job detail path(s); no listings ingested`, robots,
    };
  }
  const fresh = usable.filter(job => !isStale(job.posted_at));
  const stale = usable.length - fresh.length;
  if (missingDateCount) {
    sourceStatus = "partial";
    sourceReason = [sourceReason, `${missingDateCount} listing(s) without a source-posted date excluded`].filter(Boolean).join("; ");
  }
  return {
    stale,
    jobs: fresh.map(job => ({
      id: `${source.id}:${job.external_id || shortHash(job.url)}`,
      source_id: source.id,
      employer: source.employer,
      employer_ar: source.employer_ar ?? null,
      title: job.title,
      location: job.location || null,
      employment_type: job.employment_type || null,
      experience: job.experience || null,
      posted_at: job.posted_at ?? null,
      excerpt: excerpt(job.description),
      category: categoryOf(job.title),
      url: job.url,
      first_seen: previous?.first_seen ?? new Date().toISOString().slice(0, 10),
    })),
    status: sourceStatus,
    reason: sourceReason,
    robots,
  };
}

async function main() {
  const registry = JSON.parse(await readFile(SOURCES_PATH, "utf8"));
  let previousFeed = null;
  try {
    previousFeed = JSON.parse(await readFile(OUTPUT_PATH, "utf8"));
  } catch {
    previousFeed = null;
  }
  const previousById = new Map((previousFeed?.jobs ?? []).map(job => [job.id, job]));

  const summary = [];
  const jobs = [];
  for (const source of registry.sources) {
    if (!source.enabled) {
      summary.push({ id: source.id, employer: source.employer, status: "disabled", reason: source.reason ?? null, count: 0 });
      continue;
    }
    if (ONLY && source.id !== ONLY) continue;
    try {
      const result = await ingestSource(source, null);
      for (const job of result.jobs) {
        const prior = previousById.get(job.id);
        if (prior?.first_seen) job.first_seen = prior.first_seen;
        jobs.push(job);
      }
      summary.push({
        id: source.id,
        employer: source.employer,
        status: result.status,
        reason: result.reason,
        count: result.jobs.length,
        stale_dropped: result.stale ?? 0,
        robots: result.robots,
      });
      log(`${source.id}: ${result.status} ${result.jobs.length}`);
    } catch (error) {
      summary.push({
        id: source.id,
        employer: source.employer,
        status: "failed",
        reason: String(error?.message ?? error).slice(0, 200),
        count: 0,
      });
      log(`${source.id}: failed ${error?.message}`);
    }
  }

  // One listing per canonical URL, newest first.
  const byUrl = new Map();
  for (const job of jobs) if (!byUrl.has(job.url)) byUrl.set(job.url, job);
  const unique = [...byUrl.values()].sort((a, b) => {
    const left = a.posted_at ?? "";
    const right = b.posted_at ?? "";
    return right.localeCompare(left) || a.title.localeCompare(b.title);
  });

  const byCategory = unique.reduce((totals, job) => {
    totals[job.category] = (totals[job.category] ?? 0) + 1;
    return totals;
  }, {});

  const feed = {
    generated_at: new Date().toISOString(),
    policy_version: registry.version,
    counts: {
      listings: unique.length,
      employers: new Set(unique.map(job => job.employer)).size,
      sources_ok: summary.filter(entry => entry.status === "ok").length,
      sources_skipped: summary.filter(entry => entry.status === "skipped" || entry.status === "failed" || entry.status === "partial").length,
      stale_dropped: summary.reduce((total, entry) => total + (entry.stale_dropped ?? 0), 0),
      by_category: byCategory,
    },
    sources: summary,
    jobs: unique,
  };

  if (DRY_RUN) {
    console.log(JSON.stringify(feed.counts, null, 2));
    return;
  }
  // An unchanged listing set must not produce a commit: the daily run would otherwise rewrite the file
  // every day just because its timestamp moved, and every one of those commits would redeploy the site.
  if (previousFeed && JSON.stringify(previousFeed.jobs) === JSON.stringify(feed.jobs)) {
    console.log(`no change: ${unique.length} listings from ${feed.counts.employers} employers`);
    return;
  }
  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(feed, null, 2)}\n`, "utf8");
  console.log(`wrote ${path.relative(ROOT, OUTPUT_PATH)}: ${unique.length} listings from ${feed.counts.employers} employers`);
  for (const entry of summary) {
    console.log(`  ${entry.id}: ${entry.status}${entry.reason ? ` (${entry.reason})` : ""} ${entry.count ?? 0}`);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch(error => {
    console.error("ingest failed:", error);
    process.exitCode = 1;
  });
}
