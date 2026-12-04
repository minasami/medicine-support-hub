/**
 * Company subdomains such as maran.medicinesupport.app.
 *
 * Appwrite Sites serves this Vite SPA statically (fallbackFile index.html).
 * There is no Next.js (or other) middleware, so tenant routing is client-side:
 * a single-label host under medicinesupport.app is mapped to an existing
 * company_profiles slug, and the existing /companies/:slug page is rendered
 * as the subdomain home.
 */
import { canonicalPublicUrl } from "./public-site.ts";
import { companyPublicPath, isSafeCompanySlug } from "./seo-entities.ts";

export const PUBLIC_APEX_HOST = "medicinesupport.app";

/**
 * Infra and reserved labels that must never be treated as a company tenant.
 * Drawn from repo/DNS usage (appwrite API, MCP, www, planned api, mail)
 * plus common infrastructure names.
 */
export const RESERVED_COMPANY_SUBDOMAINS = new Set([
  "www",
  "www2",
  "api",
  "appwrite",
  "mcp",
  "mail",
  "email",
  "webmail",
  "ms",
  "cdn",
  "app",
  "admin",
  "staging",
  "dev",
  "test",
  "preview",
  "beta",
  "ftp",
  "smtp",
  "imap",
  "pop",
  "ns1",
  "ns2",
  "ns3",
  "ns4",
  "autodiscover",
  "status",
  "docs",
  "blog",
  "static",
  "assets",
  "fra",
  "cloud",
  "console",
  "functions",
  "storage",
  "auth",
  "oauth",
  "login",
  "account",
  "vercel",
  "shop",
  "remote",
  "gateway",
  "proxy",
  "origin",
  "edge",
  "aws",
  "amplify",
  "mobile",
  "m",
]);

/** Compact marketing hosts → existing company_profiles / public page slugs. */
export const COMPANY_SUBDOMAIN_ALIASES: Record<string, string> = {
  maran: "maran-assa",
  evapharma: "eva-pharma",
  soulpharma: "soul-pharma",
};

/** Exact public-page fallbacks only. Do not substring-match host labels. */
export const KNOWN_COMPANY_FALLBACK_SLUGS = new Set(["eva-pharma", "soul-pharma"]);

export type CompanySubdomainHost =
  | { kind: "not-tenant" }
  | { kind: "candidate"; label: string };

export type CompanySlugLookupResult = "found" | "private" | "missing" | "error";

export type CompanySlugLookup = (slug: string) => Promise<CompanySlugLookupResult>;

export type CompanySubdomainResolution =
  | { status: "not-tenant" }
  | { status: "resolved"; slug: string; label: string }
  | { status: "not-found"; label: string; attemptedSlug: string };

export function normalizeHostname(hostname: string): string {
  return String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

export function parseCompanySubdomainHost(hostname: string): CompanySubdomainHost {
  const host = normalizeHostname(hostname);
  if (!host || host === PUBLIC_APEX_HOST || host === `www.${PUBLIC_APEX_HOST}`) {
    return { kind: "not-tenant" };
  }
  const suffix = `.${PUBLIC_APEX_HOST}`;
  if (!host.endsWith(suffix)) return { kind: "not-tenant" };
  const label = host.slice(0, -suffix.length);
  // Only a single DNS label: foo.bar.medicinesupport.app is not a company tenant.
  if (!label || label.includes(".")) return { kind: "not-tenant" };
  if (RESERVED_COMPANY_SUBDOMAINS.has(label)) return { kind: "not-tenant" };
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
    return { kind: "not-tenant" };
  }
  return { kind: "candidate", label };
}

export function companySlugForSubdomainLabel(label: string): string | null {
  const raw = String(label || "").trim().toLowerCase();
  if (!raw) return null;
  const mapped = Object.prototype.hasOwnProperty.call(COMPANY_SUBDOMAIN_ALIASES, raw)
    ? COMPANY_SUBDOMAIN_ALIASES[raw]
    : raw;
  return isSafeCompanySlug(mapped) ? mapped : null;
}

export function companyCanonicalPath(slug: string): string {
  return companyPublicPath(slug) || `/companies/${String(slug).trim()}`;
}

/** Apex trailing-slash URL; never a subdomain host. */
export function companyCanonicalUrl(slug: string): string {
  return canonicalPublicUrl(companyCanonicalPath(slug));
}

export function isKnownCompanyFallbackSlug(slug: string): boolean {
  return KNOWN_COMPANY_FALLBACK_SLUGS.has(String(slug || "").trim().toLowerCase());
}

export function classifyCompanyProfileDocument(
  doc: Record<string, unknown> | null | undefined,
  expectedSlug: string,
): CompanySlugLookupResult {
  if (!doc) return "missing";
  const got = String(doc.company_slug || "").trim().toLowerCase();
  if (got !== String(expectedSlug || "").trim().toLowerCase()) return "missing";
  if (doc.is_public === false || doc.is_hidden === true || !String(doc.display_name || "").trim()) {
    return "private";
  }
  return "found";
}

export async function resolveCompanySubdomain(
  hostname: string,
  lookup: CompanySlugLookup,
): Promise<CompanySubdomainResolution> {
  const parsed = parseCompanySubdomainHost(hostname);
  if (parsed.kind === "not-tenant") return { status: "not-tenant" };
  const slug = companySlugForSubdomainLabel(parsed.label);
  if (!slug) {
    return { status: "not-found", label: parsed.label, attemptedSlug: parsed.label };
  }
  const outcome = await lookup(slug);
  if (
    outcome === "found" ||
    ((outcome === "missing" || outcome === "error") && isKnownCompanyFallbackSlug(slug))
  ) {
    return { status: "resolved", slug, label: parsed.label };
  }
  return { status: "not-found", label: parsed.label, attemptedSlug: slug };
}
