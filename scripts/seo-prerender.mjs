/**
 * Build-time SEO shells and typed sitemaps for Appwrite Sites static hosting.
 *
 * Live site (https://medicinesupport.app) is Appwrite Sites site 6a54aff6001bbfd70383:
 * adapter=static, fallbackFile=index.html, outputDirectory=apps/web/dist/public,
 * buildCommand=pnpm run build:appwrite, auto-deploys from main. Response headers
 * are x-appwrite-traffic-type=site / swoole-http-server. vercel.json is unused.
 *
 * Existing files are served as-is (robots.txt, sitemap.xml, nested assets). Missing
 * paths fall back to the root index.html, which is why every public route previously
 * returned the home title and a canonical of "/". This module writes per-route
 * {path}/index.html shells so crawlers receive distinct title, description,
 * self-canonical, Open Graph/Twitter tags, and Product JSON-LD in raw HTML.
 *
 * Product pages are a capped Appwrite-only read (no Supabase, no new resources).
 * Limits (overridable by env): SEO_PRERENDER_PRODUCT_LIMIT (default 1000) and
 * SEO_PRERENDER_COMPANY_LIMIT (default 250), paginated. Hidden, merged, withdrawn,
 * archived, nameless, or otherwise unpublishable records are skipped (noindex +
 * no JSON-LD, not added to sitemaps).
 *
 * Alternatives pages (/alternatives/:canonicalId) are seeded independently of
 * the first-N product batch. A capped, paginated guest Query.notEqual on the
 * existing scientific_name key index skips the dominant "Active Ingredient"
 * placeholder (the only single-value exclusion the API allows); empty and
 * other placeholders are filtered client-side. Unique usable INNs from that
 * seed window are expanded with paginated Query.equal (same index), never a
 * full-catalog scan, and never for placeholder INNs. Each ingredient group
 * emits one page for its canonical seed (lowest canonical_id) when at least
 * two other publishable products share that recorded scientific_name. Caps
 * (env-overridable): SEO_PRERENDER_ALTERNATIVES_LIMIT (default 400 pages),
 * SEO_PRERENDER_ALTERNATIVES_INGREDIENT_QUERY_LIMIT (default 400 unique INN
 * queries), SEO_PRERENDER_ALTERNATIVES_PER_INGREDIENT_LIMIT (default 100 rows
 * per INN), SEO_PRERENDER_ALTERNATIVES_SEED_SCAN_LIMIT (default 4000 seed rows).
 *
 * This step is invoked from prepare-appwrite-static.mjs only — not from
 * `pnpm run build` — so the Android Capacitor package (webDir=apps/web/dist/public
 * after a plain build) is not bloated with thousands of HTML shells.
 *
 * Language is in-app (localStorage / device locale), not separate /ar or ?lang=
 * URLs, so hreflang ar/en pairs are not invented. JSON-LD still includes verified
 * Arabic alternateName values when present.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { liveExclusionReason } from "../apps/web/src/lib/catalog-visibility-policy.mjs";
import {
  buildProductPageSeo,
  productJsonLdHasForbiddenKeys,
  serializeJsonLd,
} from "../apps/web/src/lib/product-jsonld.ts";
import {
  alternativesShellSeo,
  ingredientKey,
  isUsableAlternativeRecord,
  prioritizeRecordedIngredients,
  selectCanonicalAlternativePages,
  uniqueRecordedIngredients,
} from "../apps/web/src/lib/medicine-alternatives.ts";
import {
  companyPublicPath,
  companyStoredPath,
} from "../apps/web/src/lib/seo-entities.ts";
import { absolutePublicAssetUrl, canonicalPublicUrl } from "../apps/web/src/lib/public-site.ts";

export const SITE_ORIGIN = "https://medicinesupport.app";
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/medicine-support-hub-logo.png`;
export const DEFAULT_PRODUCT_LIMIT = 1000;
export const DEFAULT_COMPANY_LIMIT = 250;
export const DEFAULT_ALTERNATIVES_LIMIT = 400;
export const DEFAULT_ALTERNATIVES_INGREDIENT_QUERY_LIMIT = 400;
export const DEFAULT_ALTERNATIVES_PER_INGREDIENT_LIMIT = 100;
export const DEFAULT_ALTERNATIVES_SEED_SCAN_LIMIT = 4000;
/** Dominant stored placeholder; Appwrite notEqual accepts exactly one value. */
export const ACTIVE_INGREDIENT_PLACEHOLDER = "Active Ingredient";
export const DEFAULT_PAGE_SIZE = 100;
export const PRODUCT_SITEMAP = "products.xml";
export const COMPANY_SITEMAP = "companies.xml";
export const ALTERNATIVES_SITEMAP = "alternatives.xml";
export const STATIC_SITEMAP = "static.xml";

const publicRobots =
  "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1";

/** Titles/descriptions aligned with apps/web/src/components/route-seo.tsx plus /connector. */
export const STATIC_ROUTE_SEO = {
  "/": {
    title: "Medicine Support Hub | Connected Healthcare and Medicines Platform",
    description:
      "A connected healthcare platform for medicine discovery, verified product intelligence, company profiles, patient support, pharmacy operations, NGO programs, and impact reporting.",
  },
  "/manifesto": {
    title: "Medicine Support Hub Manifesto | Connected Healthcare by Design",
    description:
      "Read the principles behind a connected, evidence-led platform for medicines, patient support, pharmacies, NGOs, and healthcare programs.",
    type: "article",
  },
  "/careers-ai": {
    title: "Medical AI & Freelance Opportunities | Medicine Support Hub",
    description:
      "Remote AI-training, freelance and medical-writing opportunities for pharmacists, doctors, nurses and medical writers in Egypt and MENA, with verified pay and payout notes.",
  },
  "/vision": {
    title: "Vision | Medicine Support Hub",
    description:
      "See the vision for an interconnected healthcare platform joining medicines, patients, pharmacies, NGOs, programs, evidence, and impact.",
  },
  "/platform": {
    title: "Connected Healthcare Platform | Medicine Support Hub",
    description:
      "Explore the platform connecting medicine intelligence, patient support, pharmacy operations, NGO programs, procurement, and reporting.",
  },
  "/solutions": {
    title: "Healthcare Solutions | Medicine Support Hub",
    description:
      "Discover connected solutions for medicine search, patient assistance, pharmacy operations, NGO delivery, procurement, and impact reporting.",
  },
  "/security": {
    title: "Security and Data Protection | Medicine Support Hub",
    description:
      "Review the security, privacy, authorization, source attribution, and data-protection principles used by Medicine Support Hub.",
  },
  "/research": {
    title: "Healthcare Research and Evidence | Medicine Support Hub",
    description:
      "Explore the evidence, source methodology, medicine data quality, and research foundations behind Medicine Support Hub.",
    type: "article",
  },
  "/contact": {
    title: "Contact Medicine Support Hub",
    description:
      "Contact Medicine Support Hub about healthcare partnerships, medicine data, NGO programs, pharmacy operations, and platform collaboration.",
  },
  "/brand": {
    title: "Medicine Support Hub Brand",
    description:
      "Learn about the Medicine Support Hub identity, mission, positioning, and connected healthcare platform brand.",
  },
  "/learn": {
    title: "Healthcare Learning Center | Medicine Support Hub",
    description:
      "Role-based bilingual onboarding for patients, physicians, pharmacies, laboratories, radiology centers, payers, institutions, and platform administrators.",
  },
  "/journey": {
    title: "Connected Healthcare Journey | Medicine Support Hub",
    description:
      "Navigate the patient, physician, diagnostics, insurance, pharmacy, medicine-support, training, and governance journey with transparent release status and direct access paths.",
  },
  "/medicines": {
    title: "Medicine Encyclopedia | Medicine Support Hub",
    description:
      "Search the medicine encyclopedia for verified product intelligence, company portfolios, and referral-based availability — not an online pharmacy or consumer medicine shop.",
  },
  "/marketplace": {
    title: "B2B Supplier Discovery | Medicine Support Hub",
    description:
      "Discover reviewed B2B quotation requests between verified suppliers. Medicine Support Hub does not sell or dispense medicines online.",
  },
  "/verified-products": {
    title: "Verified Medicine Products Database | Medicine Support Hub",
    description:
      "Search verified medicine products by name, generic, company, disease area, prescription status, and specification. Observed source prices are not an offer to sell medicines online.",
  },
  "/companies": {
    title: "Pharmaceutical and Healthcare Company Profiles | Medicine Support Hub",
    description:
      "Explore connected pharmaceutical and healthcare company profiles, official capabilities, product portfolios, generics, disease areas, support programs, and reviewed contributions.",
  },
  "/industry": {
    title: "Healthcare Industry Contribution Network | Medicine Support Hub",
    description:
      "Pharmaceutical, medical-product, device, diagnostics, biotech, supplier, distributor, and healthcare companies can claim verified profiles and contribute reviewed evidence, products, resources, and patient-support programs.",
  },
  "/industry/eptts": {
    title: "EPTTS CSV Workshop | Medicine Support Hub",
    description: "Prepare and check commissioning and packing CSV files locally in your browser.",
  },
  "/industry/pricing": {
    title: "Company Listing Pricing | Medicine Support Hub",
    description:
      "Starter company listing pricing for a public profile and product pages. Prices exclude VAT. This is not a medicine retail offering.",
  },
  "/industry/opportunities": {
    title: "Healthcare Industry Opportunities and Company Growth | Medicine Support Hub",
    description:
      "Explore reviewed patient-support, education, and partnership opportunities from verified healthcare companies, while company teams strengthen profile readiness, product connections, and stakeholder visibility.",
  },
  "/generics": {
    title: "Generic Medicine Directory | Medicine Support Hub",
    description:
      "Browse canonical generic medicine pages connecting verified source products, pharmaceutical companies, disease areas, and prescription signals.",
  },
  "/diseases": {
    title: "Medicine Disease-Area Directory | Medicine Support Hub",
    description:
      "Browse canonical disease-area pages connecting verified source products, generics, pharmaceutical companies, and prescription signals.",
  },
  "/therapeutic-categories": {
    title: "Therapeutic Categories and Medicine Classes | Medicine Support Hub",
    description:
      "Explore medicine classes and therapeutic-category profiles connected to canonical medicines and attributed public knowledge.",
  },
  "/clinics": {
    title: "Clinics, Physicians, and Hospitals | Medicine Support Hub",
    description:
      "Discover reviewed clinics, physicians, polyclinics, and hospitals, request appointments, and submit licensed entities for administrator approval.",
  },
  "/pharmacies": {
    title: "Reviewed Pharmacy Directory | Medicine Support Hub",
    description:
      "Discover reviewed pharmacies and coordinate consented prescription fulfillment with selected, connected, nearby, or contracted providers.",
  },
  "/labs": {
    title: "Laboratory Directory | Medicine Support Hub",
    description:
      "Discover reviewed medical laboratories and coordinate consented diagnostic orders and structured results.",
  },
  "/radiology": {
    title: "Radiology and Examination Centers | Medicine Support Hub",
    description:
      "Discover reviewed radiology and diagnostic centers and coordinate consented examination orders and reports.",
  },
  "/search": {
    title: "Medicines Search | Medicine Support Hub",
    description: "Search and browse the live medicines catalog — redirected to Medicines.",
  },
  "/notifications": {
    title: "Platform Notifications | Medicine Support Hub",
    description:
      "Review Medicine Support Hub announcements and manage medicine, company, learning, and favorite update preferences.",
  },
  "/disclosures": {
    title: "Advertising and Affiliate Disclosure | Medicine Support Hub",
    description:
      "Review Medicine Support Hub advertising, Google AdSense, Amazon affiliate, commercial-content separation, and safety disclosures.",
    type: "article",
  },
  "/network": {
    title: "Healthcare Knowledge Graph | Medicine Support Hub",
    description:
      "Explore a live graph linking medicines, verified products, companies, generics, disease areas, sources, pharmacy operations, programs, and reports.",
  },
  "/integrations": {
    title: "Healthcare Platform Integration Hub | Medicine Support Hub",
    description:
      "Navigate the command center connecting medicine discovery, product intelligence, industry contributions, pharmacy operations, healthcare programs, reporting, and staff workflows.",
  },
  "/data-sources/item-export-20260501": {
    title: "Medicine Data Source Record | Medicine Support Hub",
    description:
      "Review the provenance, verification rules, and public-safe fields for a medicine source dataset used by Medicine Support Hub.",
    type: "article",
  },
  "/impact": {
    title: "Healthcare Impact Reporting | Medicine Support Hub",
    description:
      "Connect medicine support, beneficiary outcomes, program delivery, partnerships, and evidence into clear healthcare impact reporting.",
  },
  "/request": {
    title: "Request Medicine Support | Medicine Support Hub",
    description:
      "Submit a medicine-support request using the connected Medicine Support Hub patient assistance workflow.",
  },
  "/clinical-assistant": {
    title: "Clinical Assistant | Medicine Support Hub",
    description:
      "Use a source-aware clinical support workspace connected to medicine records, evidence, and healthcare workflows.",
  },
  "/ngo": {
    title: "NGO Healthcare Operations | Medicine Support Hub",
    description:
      "Coordinate beneficiaries, medicine requests, budgets, procurement, partners, alternatives, and impact through one connected NGO healthcare platform.",
  },
  "/connector": {
    title: "Availability Connector | Medicine Support Hub",
    description:
      "Ask licensed providers about medicine availability. Medicine Support Hub does not sell or dispense medicines; any sale happens only at a licensed pharmacy.",
  },

  "/about": {
    title: "About Medicine Support Hub",
    description:
      "Learn about Medicine Support Hub, a connected healthcare and medicine platform for discovery, company intelligence, and referral-based availability.",
  },
  "/account-deletion": {
    title: "Delete Your Account | Medicine Support Hub",
    description:
      "How to delete your Medicine Support Hub account and data in the app or by email, what is deleted, what is kept, and for how long.",
  },
  "/jobs": {
    title: "Jobs and Opportunities | Medicine Support Hub",
    description:
      "Explore professional and medical AI opportunities related to Medicine Support Hub.",
  },
  "/mcp": {
    title: "MCP and AI Integrations | Medicine Support Hub",
    description:
      "Connect AI assistants to public Medicine Support Hub medicine intelligence through the Model Context Protocol.",
  },
  "/categories": {
    title: "Therapeutic Categories and Medicine Classes | Medicine Support Hub",
    description:
      "Explore medicine classes and therapeutic-category profiles connected to canonical medicines and attributed public knowledge.",
  },
  "/formulas": {
    title: "Baby Formulas | Medicine Support Hub",
    description:
      "Browse baby formula product information in the Medicine Support Hub encyclopedia.",
  },
  "/terms": {
    title: "Manufacturer Terms | Medicine Support Hub",
    description:
      "Review manufacturer and platform terms for Medicine Support Hub.",
  },
  "/combinations": {
    title: "Combination Medicines | Medicine Support Hub",
    description:
      "Explore combination medicine analytics and product relationships in Medicine Support Hub.",
  },
  "/world-search": {
    title: "World Medicine Search | Medicine Support Hub",
    description:
      "Search international medicine information through Medicine Support Hub.",
  },
  "/companies/eva-pharma": {
    title: "EVA Pharma | Medicine Support Hub",
    description:
      "EVA Pharma company profile, medicine portfolio, and official information on Medicine Support Hub.",
  },
  "/privacy": {
    title: "Privacy Policy | Medicine Support Hub",
    description:
      "How Medicine Support Hub collects, uses, protects and deletes personal data.",
  },
  "/privacy": {
    title: "Privacy Policy | Medicine Support Hub",
    description:
      "How Medicine Support Hub collects, uses, protects and deletes personal data.",
  },
};

export const INDEXABLE_STATIC_ROUTES = [
  "/",
  "/about",
  "/account-deletion",
  "/brand",
  "/careers-ai",
  "/categories",
  "/clinical-assistant",
  "/combinations",
  "/companies",
  "/companies/eva-pharma",
  "/connector",
  "/contact",
  "/data-sources/item-export-20260501",
  "/disclosures",
  "/diseases",
  "/formulas",
  "/generics",
  "/impact",
  "/industry",
  "/industry/eptts",
  "/industry/opportunities",
  "/industry/pricing",
  "/integrations",
  "/jobs",
  "/journey",
  "/learn",
  "/manifesto",
  "/marketplace",
  "/mcp",
  "/medicines",
  "/network",
  "/ngo",
  "/privacy",
  "/request",
  "/terms",
  "/world-search",
];

/** @deprecated Use INDEXABLE_STATIC_ROUTES. Kept as an alias for tests and generate-seo sync. */
export const STATIC_SITEMAP_ROUTES = INDEXABLE_STATIC_ROUTES;

export const ALIAS_CANONICAL = {
  "/delete-account": "/account-deletion",
  "/privacy-policy": "/privacy",
  "/ai": "/mcp",
  "/manufacturer-terms": "/terms",
  "/search": "/medicines",
  "/regimens": "/combinations",
};

export const NOINDEX_PREFIXES = [
  "/mcp-oauth",
  "/annotations",
  "/prescription-ocr",
  "/ocr",
  "/scan",
  "/barcode",
  "/invite",
  "/notifications",
];


/** Exact or prefix matches that must not be indexed. Aligns with robots.txt and route-seo privatePrefixes. */
export const PRIVATE_PATHS = [
  "/workspace",
  "/admin",
  "/platform-admin",
  "/admin-users",
  "/dashboard",
  "/employee",
  "/reviewer",
  "/physician",
  "/pharmacist",
  "/pharmacy",
  "/branch-manager",
  "/cosmetician",
  "/data-entry",
  "/delivery",
  "/account",
  "/portal",
  "/login",
  "/track",
  "/ngo/",
  "/marketplace/manage",
  "/clinics/emr",
  "/pharmacies/pms",
  "/labs/lms",
  "/radiology/rms",
  "/profiles",
  "/patient-auth",
  "/company-workspace",
  "/industry/workspace",
  "/reset-password",
  "/coordinator",
  "/connector/stock",
  "/connector/inquiries",
  "/connector/business",
  "/rx/upload",
];

export function isPrivatePath(pathname) {
  const pathName = normalizePublicPath(pathname);
  for (const prefix of PRIVATE_PATHS) {
    if (prefix.endsWith("/")) {
      if (pathName === prefix.slice(0, -1)) continue; // /ngo stays public; /ngo/dashboard does not
      if (pathName.startsWith(prefix) || pathName.startsWith(prefix.slice(0, -1) + "/")) return true;
      continue;
    }
    if (pathName === prefix || pathName.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

export function isNoindexPath(pathname) {
  const pathName = normalizePublicPath(pathname);
  if (isPrivatePath(pathName)) return true;
  for (const prefix of NOINDEX_PREFIXES) {
    if (pathName === prefix || pathName.startsWith(`${prefix}/`)) return true;
  }
  return false;
}



export function xmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function escapeAttribute(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function absoluteUrl(pathname, origin = SITE_ORIGIN) {
  return canonicalPublicUrl(pathname || "/", origin);
}

export function normalizePublicPath(value) {
  const raw = String(value || "").split("#")[0].split("?")[0].trim() || "/";
  if (raw === "/") return "/";
  return raw.replace(/\/+$/, "") || "/";
}

export function pathSegments(pathname) {
  const normalized = normalizePublicPath(pathname);
  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === ".." || segment.includes("\\"))) {
    throw new Error(`Unsafe public path: ${pathname}`);
  }
  return segments;
}

export function htmlOutputPath(outputDirectory, pathname) {
  const segments = pathSegments(pathname);
  if (!segments.length) return path.join(outputDirectory, "index.html");
  return path.join(outputDirectory, ...segments, "index.html");
}

/**
 * Rewrite document-relative ./asset URLs to root-absolute paths so nested
 * shells (e.g. /medicines/index.html) do not request /medicines/manifest.webmanifest.
 * Already-absolute /assets and https URLs are left alone. Uses replace callbacks
 * so values containing $&, $', $`, or $$ cannot break out of the attribute.
 */
export function absolutizeRootAssets(html) {
  return html.replace(
    /(\s(?:href|src))=(["'])\.\/([^"']+)\2/gi,
    (_match, attr, quote, assetPath) =>
      `${attr}=${quote}/${String(assetPath).replace(/^\//, "")}${quote}`,
  );
}

function stripHeadTags(html, pattern) {
  return html.replace(pattern, () => "");
}

function insertBeforeHeadClose(html, snippet) {
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, (match) => `${snippet}\n  ${match}`);
  }
  return `${html}\n${snippet}\n`;
}

export function staticSeoForPath(pathname) {
  const key = normalizePublicPath(pathname);
  const aliasTarget = ALIAS_CANONICAL[key];
  const defined = STATIC_ROUTE_SEO[key] || (aliasTarget ? STATIC_ROUTE_SEO[aliasTarget] : null);
  if (defined) {
    const noindex = isNoindexPath(key) || Boolean(aliasTarget);
    return {
      path: key,
      title: defined.title,
      description: defined.description,
      type: defined.type || "website",
      robots: noindex ? "noindex,follow,noarchive" : publicRobots,
      canonicalPath: aliasTarget || key,
      image: DEFAULT_OG_IMAGE,
      jsonLd: null,
    };
  }
  const label =
    key
      .split("/")
      .filter(Boolean)
      .join(" / ")
      .replace(/[-_]/g, " ") || "Medicine Support Hub";
  const titled = label.replace(/\b\w/g, (char) => char.toUpperCase());
  const noindex = isNoindexPath(key) || Boolean(aliasTarget);
  return {
    path: key,
    title: `${titled} | Medicine Support Hub`,
    description: "Medicine Support Hub — connected healthcare and medicine intelligence.",
    type: "website",
    robots: noindex ? "noindex,follow,noarchive" : publicRobots,
    canonicalPath: aliasTarget || key,
    image: DEFAULT_OG_IMAGE,
    jsonLd: null,
  };
}

/**
 * Inject per-route SEO into a built SPA index.html without touching boot, GTM,
 * or module scripts. All string replacements use callbacks (never a string
 * replacement, which would expand $', $&, $` and $$).
 */
export function applySeoShell(templateHtml, seo) {
  if (typeof templateHtml !== "string" || !templateHtml.includes("<html")) {
    throw new Error("applySeoShell requires a full HTML document template.");
  }
  const pathname = normalizePublicPath(seo.path || "/");
  const title = String(seo.title || "Medicine Support Hub");
  const description = String(seo.description || "");
  const robots = String(seo.robots || publicRobots);
  const type = seo.type || "website";
  const image = (seo.image && absolutePublicAssetUrl(seo.image, SITE_ORIGIN)) || DEFAULT_OG_IMAGE;
  const canonical =
    seo.canonical === false
      ? null
      : absoluteUrl(seo.canonicalPath ? normalizePublicPath(seo.canonicalPath) : pathname);
  const ogType = type === "product" ? "product" : type === "article" ? "article" : "website";
  const twitterCard = seo.image ? "summary_large_image" : "summary";

  let html = absolutizeRootAssets(templateHtml);
  html = html.replace(/<html\b([^>]*)>/i, (_match, attrs) => {
    const cleaned = String(attrs || "")
      .replace(/\slang=(["'])[\s\S]*?\1/i, () => "")
      .trim();
    return cleaned ? `<html lang="en" ${cleaned}>` : `<html lang="en">`;
  });
  html = html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => {
    return `<title>${String(title)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")}</title>`;
  });

  html = stripHeadTags(html, /<meta\s+name=["']description["'][^>]*>\s*/gi);
  html = stripHeadTags(html, /<meta\s+name=["']robots["'][^>]*>\s*/gi);
  html = stripHeadTags(html, /<meta\s+property=["']og:[^"']+["'][^>]*>\s*/gi);
  html = stripHeadTags(html, /<meta\s+name=["']twitter:[^"']+["'][^>]*>\s*/gi);
  html = stripHeadTags(html, /<link\s+[^>]*rel=["']canonical["'][^>]*>\s*/gi);
  html = stripHeadTags(html, /<link\s+[^>]*rel=["']alternate["'][^>]*hreflang[^>]*>\s*/gi);
  html = stripHeadTags(
    html,
    /<script\s+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi,
  );

  const tags = [
    `<meta name="description" content="${escapeAttribute(description)}" />`,
    `<meta name="robots" content="${escapeAttribute(robots)}" />`,
    ...(canonical ? [`<link rel="canonical" href="${escapeAttribute(canonical)}" />`] : []),
    `<meta property="og:type" content="${escapeAttribute(ogType)}" />`,
    `<meta property="og:site_name" content="Medicine Support Hub" />`,
    `<meta property="og:title" content="${escapeAttribute(title)}" />`,
    `<meta property="og:description" content="${escapeAttribute(description)}" />`,
    ...(canonical ? [`<meta property="og:url" content="${escapeAttribute(canonical)}" />`] : []),
    `<meta property="og:image" content="${escapeAttribute(image)}" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta name="twitter:card" content="${escapeAttribute(twitterCard)}" />`,
    `<meta name="twitter:title" content="${escapeAttribute(title)}" />`,
    `<meta name="twitter:description" content="${escapeAttribute(description)}" />`,
    `<meta name="twitter:image" content="${escapeAttribute(image)}" />`,
  ];

  // Distinct Arabic URLs do not exist (language is in-app). Do not invent ?lang= or /ar/ alternates.
  if (Array.isArray(seo.hreflang) && seo.hreflang.length) {
    for (const entry of seo.hreflang) {
      if (!entry?.lang || !entry?.href) continue;
      tags.push(
        `<link rel="alternate" hreflang="${escapeAttribute(entry.lang)}" href="${escapeAttribute(absoluteUrl(entry.href))}" />`,
      );
    }
  }

  if (seo.jsonLd) {
    const forbidden = productJsonLdHasForbiddenKeys(seo.jsonLd);
    if (forbidden.length) {
      throw new Error(`Refusing to emit forbidden structured-data keys: ${forbidden.join(", ")}`);
    }
    tags.push(
      `<script type="application/ld+json" data-route-seo="true">${serializeJsonLd(seo.jsonLd)}</script>`,
    );
  }

  const snippet = tags.map((tag) => `    ${tag}`).join("\n");
  return insertBeforeHeadClose(html, snippet);
}

export function isPublishableProduct(record) {
  if (!record || typeof record !== "object") return false;
  const reason = liveExclusionReason(record, { onMissingKeys: "reason" });
  return reason == null;
}

export function productShellSeo(record) {
  const blocked = !isPublishableProduct(record);
  const page = buildProductPageSeo({
    product: record,
    blocked,
    fallbackPath: record?.canonical_id ? `/drug/${record.canonical_id}` : "/medicines",
  });
  const pathname = normalizePublicPath(page.canonicalPath || "/medicines");
  return {
    path: pathname,
    title: page.title,
    description: page.description,
    robots: page.robots,
    type: page.type || "product",
    image: page.image || DEFAULT_OG_IMAGE,
    jsonLd: blocked ? null : page.jsonLd,
  };
}

export function companyShellSeo(record) {
  const slug = String(record?.company_slug || "").trim();
  const name = String(record?.display_name || "").trim();
  const pathName = companyPublicPath(slug);
  const storedPath = companyStoredPath(slug);
  if (!pathName || !name || record?.is_public === false) {
    return {
      path: pathName || "/companies",
      canonicalPath: pathName || "/companies",
      storedPath: storedPath && storedPath !== pathName ? storedPath : null,
      title: "Company profile | Medicine Support Hub",
      description: "This company profile is not available in the public directory.",
      robots: "noindex,follow,noarchive",
      type: "website",
      image: DEFAULT_OG_IMAGE,
      jsonLd: null,
    };
  }
  const origin = String(record.origin || "").trim();
  const description = origin
    ? `${name} — pharmaceutical and healthcare company profile on Medicine Support Hub${origin ? ` (${origin})` : ""}.`
    : `${name} — pharmaceutical and healthcare company profile on Medicine Support Hub.`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name,
    url: absoluteUrl(pathName),
  };
  return {
    path: pathName,
    canonicalPath: pathName,
    storedPath: storedPath && storedPath !== pathName ? storedPath : null,
    title: `${name} | Medicine Support Hub`,
    description,
    robots: publicRobots,
    type: "website",
    image: DEFAULT_OG_IMAGE,
    jsonLd,
  };
}

export function urlSetXml(urls) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((url) => `  <url><loc>${xmlEscape(url)}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
}

export function sitemapIndexXml(files, origin = SITE_ORIGIN, lastmod = new Date()) {
  const day = lastmod.toISOString().slice(0, 10);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...files.map(
      (file) =>
        `  <sitemap><loc>${xmlEscape(absoluteUrl(`/sitemaps/${file}`, origin))}</loc><lastmod>${day}</lastmod></sitemap>`,
    ),
    "</sitemapindex>",
    "",
  ].join("\n");
}

export function productLimitFromEnv(env = process.env) {
  const parsed = Number(env.SEO_PRERENDER_PRODUCT_LIMIT);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_PRODUCT_LIMIT;
}

export function companyLimitFromEnv(env = process.env) {
  const parsed = Number(env.SEO_PRERENDER_COMPANY_LIMIT);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_COMPANY_LIMIT;
}

export function alternativesLimitFromEnv(env = process.env) {
  const parsed = Number(env.SEO_PRERENDER_ALTERNATIVES_LIMIT);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_ALTERNATIVES_LIMIT;
}

export function alternativesIngredientQueryLimitFromEnv(env = process.env) {
  const parsed = Number(env.SEO_PRERENDER_ALTERNATIVES_INGREDIENT_QUERY_LIMIT);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_ALTERNATIVES_INGREDIENT_QUERY_LIMIT;
}

export function alternativesPerIngredientLimitFromEnv(env = process.env) {
  const parsed = Number(env.SEO_PRERENDER_ALTERNATIVES_PER_INGREDIENT_LIMIT);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_ALTERNATIVES_PER_INGREDIENT_LIMIT;
}

export function alternativesSeedScanLimitFromEnv(env = process.env) {
  const parsed = Number(env.SEO_PRERENDER_ALTERNATIVES_SEED_SCAN_LIMIT);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_ALTERNATIVES_SEED_SCAN_LIMIT;
}

function countingFetcher(fetcher) {
  const stats = { reads: 0 };
  const counted = async (args) => {
    stats.reads += 1;
    return fetcher(args);
  };
  return { fetcher: counted, stats };
}

export function appwriteConfigFromEnv(env = process.env) {
  const endpoint = (
    env.VITE_APPWRITE_ENDPOINT ||
    env.APPWRITE_ENDPOINT ||
    "https://appwrite.medicinesupport.app/v1"
  ).replace(/\/+$/, "");
  const project =
    env.VITE_APPWRITE_PROJECT_ID || env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
  const database =
    env.VITE_APPWRITE_DATABASE_ID || env.APPWRITE_DATABASE_ID || "medicine_support_hub";
  const medicines =
    env.VITE_APPWRITE_MEDICINES_COLLECTION_ID || env.APPWRITE_MEDICINES_COLLECTION_ID || "medicines";
  const companies =
    env.VITE_APPWRITE_COMPANIES_COLLECTION_ID ||
    env.APPWRITE_COMPANIES_COLLECTION_ID ||
    "company_profiles";
  return { endpoint, project, database, medicines, companies };
}

function queryParam(query) {
  return `queries[]=${encodeURIComponent(JSON.stringify(query))}`;
}

async function fetchAppwriteDocuments({ endpoint, project, database, collection, queries }) {
  const qs = queries.map(queryParam).join("&");
  const url = `${endpoint}/databases/${database}/collections/${collection}/documents?${qs}`;
  const response = await fetch(url, {
    headers: {
      "X-Appwrite-Project": project,
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Appwrite ${collection} list failed: HTTP ${response.status} ${text.slice(0, 240)}`);
  }
  const body = await response.json();
  return Array.isArray(body.documents) ? body.documents : [];
}

function flattenDocument(doc) {
  if (!doc || typeof doc !== "object") return doc;
  if (doc.data && typeof doc.data === "object") {
    return { $id: doc.$id, $createdAt: doc.$createdAt, ...doc.data };
  }
  return doc;
}

export const MEDICINE_SEO_SELECT = [
  "$id",
  "$createdAt",
  "canonical_id",
  "name_en",
  "name_ar",
  "scientific_name",
  "strength",
  "dosage_form",
  "description",
  "image_url",
  "manufacturer",
  "barcode",
  "is_hidden",
  "lifecycle_status",
  "source_kind",
  "merged_into_id",
  "merged_into_canonical_id",
];

export async function fetchCappedMedicines(config, { limit = DEFAULT_PRODUCT_LIMIT, pageSize = DEFAULT_PAGE_SIZE, fetcher = fetchAppwriteDocuments } = {}) {
  const selected = [];
  const seen = new Set();
  let offset = 0;
  const needed = Math.max(1, limit);
  // Over-fetch a little so hidden/nameless rows can be skipped without undershooting the cap.
  const maxScan = needed * 3;
  while (selected.length < needed && offset < maxScan) {
    const page = await fetcher({
      ...config,
      collection: config.medicines,
      queries: [
        { method: "limit", values: [pageSize] },
        { method: "offset", values: [offset] },
        { method: "orderAsc", attribute: "canonical_id" },
        { method: "select", values: MEDICINE_SEO_SELECT },
      ],
    });
    if (!page.length) break;
    for (const raw of page) {
      const record = flattenDocument(raw);
      if (!isPublishableProduct(record)) continue;
      const id = Number(record.canonical_id);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      selected.push(record);
      if (selected.length >= needed) break;
    }
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return selected;
}

/** Paginated guest equal-query on the existing scientific_name key index. */
export async function fetchMedicinesByScientificName(
  config,
  scientificName,
  { limit = DEFAULT_ALTERNATIVES_PER_INGREDIENT_LIMIT, pageSize = DEFAULT_PAGE_SIZE, fetcher = fetchAppwriteDocuments } = {},
) {
  const name = String(scientificName || "").trim();
  if (!name || !ingredientKey({ scientific_name: name })) return [];
  const needed = Math.floor(limit);
  if (!Number.isFinite(needed) || needed <= 0) return [];
  const selected = [];
  const seen = new Set();
  let offset = 0;
  const maxScan = needed * 3;
  while (selected.length < needed && offset < maxScan) {
    const page = await fetcher({
      ...config,
      collection: config.medicines,
      queries: [
        { method: "equal", attribute: "scientific_name", values: [name] },
        { method: "limit", values: [pageSize] },
        { method: "offset", values: [offset] },
        { method: "orderAsc", attribute: "canonical_id" },
        { method: "select", values: MEDICINE_SEO_SELECT },
      ],
    });
    if (!page.length) break;
    for (const raw of page) {
      const record = flattenDocument(raw);
      if (!isPublishableProduct(record)) continue;
      const id = Number(record.canonical_id);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      selected.push(record);
      if (selected.length >= needed) break;
    }
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return selected;
}

/**
 * Paginated guest notEqual on the existing scientific_name key index, skipping
 * the dominant "Active Ingredient" placeholder. Other placeholders and nameless
 * rows are filtered client-side. Falls back to orderAsc scan-and-skip if
 * notEqual is rejected. Bounded by maxScan; never a full-catalog walk.
 */
export async function fetchAlternativeSeedRecords(
  config,
  { maxScan = DEFAULT_ALTERNATIVES_SEED_SCAN_LIMIT, pageSize = DEFAULT_PAGE_SIZE, fetcher = fetchAppwriteDocuments } = {},
) {
  const scanCap = Math.floor(maxScan);
  if (!Number.isFinite(scanCap) || scanCap <= 0) return { records: [], reads: 0, scanned: 0, usedNotEqual: false };
  const selected = [];
  const seen = new Set();
  let offset = 0;
  let reads = 0;
  let scanned = 0;
  let useNotEqual = true;

  while (offset < scanCap) {
    const queries = [
      ...(useNotEqual
        ? [{ method: "notEqual", attribute: "scientific_name", values: [ACTIVE_INGREDIENT_PLACEHOLDER] }]
        : []),
      { method: "limit", values: [Math.min(pageSize, scanCap - offset)] },
      { method: "offset", values: [offset] },
      { method: "orderAsc", attribute: "canonical_id" },
      { method: "select", values: MEDICINE_SEO_SELECT },
    ];
    let page;
    try {
      page = await fetcher({
        ...config,
        collection: config.medicines,
        queries,
      });
      reads += 1;
    } catch (error) {
      if (!useNotEqual) throw error;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[seo-prerender] scientific_name notEqual unavailable; scanning and skipping placeholders. ${message}`);
      useNotEqual = false;
      offset = 0;
      selected.length = 0;
      seen.clear();
      scanned = 0;
      continue;
    }
    if (!page.length) break;
    scanned += page.length;
    for (const raw of page) {
      const record = flattenDocument(raw);
      if (!isPublishableProduct(record) || !isUsableAlternativeRecord(record)) continue;
      const id = Number(record.canonical_id);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      selected.push(record);
    }
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return { records: selected, reads, scanned, usedNotEqual: useNotEqual };
}

/**
 * For usable ingredients found on seed subjects, fetch same-INN siblings
 * with indexed equal queries (no full scan, no placeholder INNs).
 */
export async function expandAlternativeCandidates(
  config,
  subjects,
  {
    fetcher = fetchAppwriteDocuments,
    queryLimit = DEFAULT_ALTERNATIVES_INGREDIENT_QUERY_LIMIT,
    perIngredientLimit = DEFAULT_ALTERNATIVES_PER_INGREDIENT_LIMIT,
    pageSize = DEFAULT_PAGE_SIZE,
    ingredientNames = null,
  } = {},
) {
  const catalog = [];
  const seen = new Set();
  const add = (record) => {
    if (!isPublishableProduct(record)) return false;
    const id = Number(record.canonical_id);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) return false;
    seen.add(id);
    catalog.push(record);
    return true;
  };
  for (const record of subjects) add(record);
  const requestedNames = [];
  if (Array.isArray(ingredientNames)) {
    const seen = new Set();
    for (const name of ingredientNames) {
      const key = ingredientKey({ scientific_name: name });
      if (!key || seen.has(key)) continue;
      seen.add(key);
      requestedNames.push(String(name).trim());
    }
  } else {
    requestedNames.push(...uniqueRecordedIngredients(catalog));
  }
  const names = requestedNames.slice(0, Math.max(0, queryLimit));
  let added = 0;
  for (const name of names) {
    try {
      const rows = await fetchMedicinesByScientificName(config, name, {
        limit: perIngredientLimit,
        pageSize,
        fetcher,
      });
      for (const row of rows) {
        if (add(row)) added += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[seo-prerender] scientific_name query failed for ${JSON.stringify(name)}; continuing. ${message}`);
    }
  }
  return { catalog, queries: names.length, added, ingredientNames: names };
}

export async function fetchCappedCompanies(config, { limit = DEFAULT_COMPANY_LIMIT, pageSize = DEFAULT_PAGE_SIZE, fetcher = fetchAppwriteDocuments } = {}) {
  const selected = [];
  const seen = new Set();
  let offset = 0;
  const needed = Math.max(1, limit);
  const maxScan = needed * 3;
  const tryOrder = async (orderQuery) => {
    const local = [];
    let localOffset = 0;
    while (local.length < needed && localOffset < maxScan) {
      const queries = [
        { method: "limit", values: [pageSize] },
        { method: "offset", values: [localOffset] },
        {
          method: "select",
          values: ["company_slug", "display_name", "verification_status", "is_public", "origin", "product_count"],
        },
      ];
      if (orderQuery) queries.push(orderQuery);
      const page = await fetcher({
        ...config,
        collection: config.companies,
        queries,
      });
      if (!page.length) break;
      for (const raw of page) {
        const record = flattenDocument(raw);
        const slug = String(record.company_slug || "").trim();
        const name = String(record.display_name || "").trim();
        if (!slug || !name) continue;
        if (record.is_public === false) continue;
        if (seen.has(slug) || local.some((row) => row.company_slug === slug)) continue;
        local.push(record);
        if (local.length >= needed) break;
      }
      if (page.length < pageSize) break;
      localOffset += page.length;
    }
    return local;
  };
  try {
    const ordered = await tryOrder({ method: "orderDesc", attribute: "product_count" });
    return ordered;
  } catch (error) {
    console.warn(
      `[seo-prerender] company product_count order failed; falling back to default order. ${error instanceof Error ? error.message : error}`,
    );
  }
  const fallback = await tryOrder(null);
  for (const record of fallback) {
    if (!seen.has(record.company_slug)) {
      seen.add(record.company_slug);
      selected.push(record);
    }
  }
  return selected;
}

export async function writeHtmlShell(outputDirectory, seo, templateHtml) {
  const target = htmlOutputPath(outputDirectory, seo.path);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, applySeoShell(templateHtml, seo), "utf8");
  return target;
}

export async function writeTypedSitemaps(outputDirectory, { staticRoutes, productUrls, companyUrls, alternativeUrls = [] }) {
  const sitemapsDir = path.join(outputDirectory, "sitemaps");
  await mkdir(sitemapsDir, { recursive: true });
  const files = [STATIC_SITEMAP];
  await writeFile(
    path.join(sitemapsDir, STATIC_SITEMAP),
    urlSetXml(staticRoutes.map((route) => absoluteUrl(route))),
    "utf8",
  );
  if (productUrls.length) {
    await writeFile(path.join(sitemapsDir, PRODUCT_SITEMAP), urlSetXml(productUrls), "utf8");
    files.push(PRODUCT_SITEMAP);
  }
  if (companyUrls.length) {
    await writeFile(path.join(sitemapsDir, COMPANY_SITEMAP), urlSetXml(companyUrls), "utf8");
    files.push(COMPANY_SITEMAP);
  }
  if (alternativeUrls.length) {
    await writeFile(path.join(sitemapsDir, ALTERNATIVES_SITEMAP), urlSetXml(alternativeUrls), "utf8");
    files.push(ALTERNATIVES_SITEMAP);
  }
  await writeFile(path.join(outputDirectory, "sitemap.xml"), sitemapIndexXml(files), "utf8");
  return {
    files,
    staticCount: staticRoutes.length,
    productCount: productUrls.length,
    companyCount: companyUrls.length,
    alternativesCount: alternativeUrls.length,
  };
}

export function discoverStaticRoutes(routerSource, extra = []) {
  const routes = new Set(extra);
  const pattern = /<Route\s+path="([^"]+)"/g;
  for (const match of routerSource.matchAll(pattern)) {
    const route = match[1];
    if (route === "/" || route.includes(":") || route.includes("*")) continue;
    if (route.startsWith("/admin") || route.startsWith("/workspace")) continue;
    routes.add(route);
  }
  return [...routes].sort((a, b) => a.localeCompare(b));
}

export async function prerenderPublicSeo({
  outputDirectory,
  templateHtml,
  routerSource = "",
  products = null,
  companies = null,
  fetchLive = false,
  fetcher,
} = {}) {
  const discovered = discoverStaticRoutes(routerSource, [
    ...INDEXABLE_STATIC_ROUTES,
    ...Object.keys(ALIAS_CANONICAL),
    ...NOINDEX_PREFIXES,
  ]).map((route) => normalizePublicPath(route));
  const staticRoutes = [...new Set(discovered)].sort((a, b) => a.localeCompare(b));
  const sitemapStaticRoutes = INDEXABLE_STATIC_ROUTES.map(normalizePublicPath);
  const productLimit = productLimitFromEnv();
  const companyLimit = companyLimitFromEnv();
  let productRecords = Array.isArray(products) ? products : [];
  let companyRecords = Array.isArray(companies) ? companies : [];
  let fetchError = null;
  const live = countingFetcher(fetcher || fetchAppwriteDocuments);
  const counted = { fetcher: live.fetcher };
  if (fetchLive) {
    const config = appwriteConfigFromEnv();
    try {
      const [liveProducts, liveCompanies] = await Promise.all([
        fetchCappedMedicines(config, { limit: productLimit, ...counted }),
        fetchCappedCompanies(config, { limit: companyLimit, ...counted }),
      ]);
      productRecords = liveProducts;
      companyRecords = liveCompanies;
    } catch (error) {
      fetchError = error instanceof Error ? error.message : String(error);
      console.warn(`[seo-prerender] Appwrite catalog fetch failed; prerendering static routes only. ${fetchError}`);
      productRecords = [];
      companyRecords = [];
    }
  }

  for (const route of staticRoutes) {
    await writeHtmlShell(outputDirectory, staticSeoForPath(route), templateHtml);
  }

  const productUrls = [];
  const seenProductPaths = new Set();
  for (const record of productRecords) {
    if (!isPublishableProduct(record)) continue;
    const seo = productShellSeo(record);
    if (!seo.jsonLd || seenProductPaths.has(seo.path)) continue;
    seenProductPaths.add(seo.path);
    await writeHtmlShell(outputDirectory, seo, templateHtml);
    productUrls.push(absoluteUrl(seo.path));
  }

  const companyUrls = [];
  const seenCompanyPaths = new Set();
  const seenSitemapPaths = new Set();
  for (const record of companyRecords) {
    const seo = companyShellSeo(record);
    if (!seo.jsonLd) continue;
    let publicPath = seo.path;
    if (seenSitemapPaths.has(publicPath)) {
      // Two stored slugs collapsed to the same canonical route. Keep the
      // original stored path so the companies are not silently merged.
      if (!seo.storedPath || seenCompanyPaths.has(seo.storedPath)) continue;
      publicPath = seo.storedPath;
      await writeHtmlShell(outputDirectory, { ...seo, path: publicPath, canonicalPath: publicPath }, templateHtml);
      seenCompanyPaths.add(publicPath);
      seenSitemapPaths.add(publicPath);
      companyUrls.push(absoluteUrl(publicPath));
      continue;
    }
    seenSitemapPaths.add(publicPath);
    if (!seenCompanyPaths.has(publicPath)) {
      seenCompanyPaths.add(publicPath);
      await writeHtmlShell(outputDirectory, seo, templateHtml);
    }
    companyUrls.push(absoluteUrl(publicPath));
    // Appwrite Sites is a static SPA: true HTTP 301s need site deploy-config
    // redirects, which this change does not touch. Keep a noindex shell at the
    // stored id-suffixed path so already-indexed URLs still boot the client
    // and advertise the canonical slug (fallbackFile=index.html would
    // otherwise inherit the home canonical).
    if (seo.storedPath && !seenCompanyPaths.has(seo.storedPath)) {
      seenCompanyPaths.add(seo.storedPath);
      await writeHtmlShell(
        outputDirectory,
        {
          ...seo,
          path: seo.storedPath,
          canonicalPath: publicPath,
          robots: "noindex,follow,noarchive",
        },
        templateHtml,
      );
    }
  }

  const alternativesLimit = alternativesLimitFromEnv();
  const alternativeUrls = [];
  const seenAlternativePaths = new Set();
  const publishableProducts = productRecords.filter((record) => isPublishableProduct(record));
  const ingredientQueryLimit = alternativesIngredientQueryLimitFromEnv();
  const perIngredientLimit = alternativesPerIngredientLimitFromEnv();
  const seedScanLimit = alternativesSeedScanLimitFromEnv();
  let alternativeCatalog = publishableProducts;
  let alternativesIngredientQueries = 0;
  let alternativesExpanded = 0;
  let alternativesSeedScanned = 0;
  let alternativesSeedRecords = 0;
  let alternativesSeedReads = 0;
  if (fetchLive && !fetchError) {
    try {
      const config = appwriteConfigFromEnv();
      const seed = await fetchAlternativeSeedRecords(config, {
        ...counted,
        maxScan: seedScanLimit,
      });
      alternativesSeedScanned = seed.scanned;
      alternativesSeedRecords = seed.records.length;
      alternativesSeedReads = seed.reads;
      const seedSubjects = seed.records.length ? seed.records : publishableProducts;
      const ingredientNames = prioritizeRecordedIngredients(seedSubjects, ingredientQueryLimit);
      if (seedSubjects.length && ingredientNames.length) {
        const expansion = await expandAlternativeCandidates(config, seedSubjects, {
          ...counted,
          queryLimit: ingredientQueryLimit,
          perIngredientLimit,
          ingredientNames,
        });
        alternativeCatalog = expansion.catalog;
        alternativesIngredientQueries = expansion.queries;
        alternativesExpanded = expansion.added;
        console.log(
          `[seo-prerender] Seeded ${seed.records.length} real-INN medicines (${seed.scanned} rows scanned, ${seed.reads} reads), expanded ${expansion.queries} scientific_name queries, added ${expansion.added} sibling rows for alternatives.`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[seo-prerender] Ingredient expansion failed; using the capped batch only. ${message}`);
    }
  }
  for (const page of selectCanonicalAlternativePages(alternativeCatalog, {
    limit: alternativesLimit,
  })) {
    const seo = alternativesShellSeo(page.subject, page.alternatives);
    if (!seo?.jsonLd || seenAlternativePaths.has(seo.path)) continue;
    seenAlternativePaths.add(seo.path);
    await writeHtmlShell(outputDirectory, seo, templateHtml);
    alternativeUrls.push(absoluteUrl(seo.path));
  }

  const staticUrlSet = new Set(sitemapStaticRoutes.map((route) => absoluteUrl(route)));
  const sitemaps = await writeTypedSitemaps(outputDirectory, {
    staticRoutes: sitemapStaticRoutes,
    productUrls,
    companyUrls: companyUrls.filter((url) => !staticUrlSet.has(url)),
    alternativeUrls,
  });

  return {
    staticRoutes: staticRoutes.length,
    products: productUrls.length,
    companies: companyUrls.length,
    alternatives: alternativeUrls.length,
    sitemaps,
    productLimit,
    companyLimit,
    alternativesLimit,
    alternativesIngredientQueries,
    alternativesExpanded,
    alternativesSeedScanned,
    alternativesSeedRecords,
    alternativesSeedReads,
    appwriteReads: live.stats.reads,
    fetchError,
  };
}

export function notFoundShellSeo() {
  return {
    path: "/404",
    title: "Page not found | Medicine Support Hub",
    description: "This page is not available on Medicine Support Hub.",
    robots: "noindex,nofollow,noarchive",
    canonical: false,
  };
}
