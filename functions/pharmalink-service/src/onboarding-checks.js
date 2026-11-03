/**
 * Automatic onboarding checks. Results are SHOWN to the admin; they never approve anything.
 * The admin decision (review_onboarding) is always a separate, explicit, audited action.
 */
export const FREE_MAIL_DOMAINS = Object.freeze([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "hotmail.com", "outlook.com", "live.com", "msn.com",
  "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "yandex.com", "mail.com", "gmx.com", "zoho.com",
]);

/**
 * TODO(owner): PLACEHOLDER document checklist. The owner has not yet said which documents employers
 * must provide; these ids are examples only and must be replaced before the flag is turned on.
 */
export const REQUIRED_DOCUMENTS_PLACEHOLDER = Object.freeze(["todo_document_1", "todo_document_2"]);

export const normalizeDomain = (d) => String(d ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
export const isValidDomain = (d) => /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d);
export const emailDomain = (email) => {
  const m = /^[^@\s]+@([^@\s]+)$/.exec(String(email ?? "").trim().toLowerCase());
  return m ? normalizeDomain(m[1]) : "";
};
export const normalizeCompanyName = (n) =>
  String(n ?? "").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/\b(s\.?a\.?e|llc|ltd|co|company|inc|pharma|pharmaceuticals?)\b\.?/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Email domain equals the company domain or is a subdomain of it. */
export function domainMatches(email, companyDomain) {
  const ed = emailDomain(email);
  const cd = normalizeDomain(companyDomain);
  return !!ed && !!cd && (ed === cd || ed.endsWith(`.${cd}`));
}
export const isFreeMail = (email) => FREE_MAIL_DOMAINS.includes(emailDomain(email));

async function mxResolves(resolveMx, domain, timeoutMs = 3000) {
  if (!resolveMx || !isValidDomain(domain)) return false;
  let timer;
  try {
    const r = await Promise.race([resolveMx(domain), new Promise((_, rej) => (timer = setTimeout(() => rej(new Error("timeout")), timeoutMs)))]);
    return Array.isArray(r) && r.some((x) => x && x.exchange);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param req { contact_email, company_domain, company_name, documents[] }
 * @param ctx { resolveMx(domain), existingCompanies[], pendingRequests[] }
 * @returns { checks: [{ id, pass, detail }], all_passed, auto_approved: false }
 */
export async function runOnboardingChecks(req, ctx = {}) {
  const domain = normalizeDomain(req.company_domain);
  const docs = new Set(Array.isArray(req.documents) ? req.documents : []);
  const missing = REQUIRED_DOCUMENTS_PLACEHOLDER.filter((d) => !docs.has(d));
  const name = normalizeCompanyName(req.company_name);
  const dup = [...(ctx.existingCompanies || []), ...(ctx.pendingRequests || [])].find(
    (c) => (c.$id !== req.$id) && ((domain && normalizeDomain(c.domain || c.company_domain) === domain) || (name && normalizeCompanyName(c.name || c.company_name) === name)),
  );
  const checks = [
    { id: "email_domain_matches", pass: domainMatches(req.contact_email, domain), detail: `${emailDomain(req.contact_email) || "?"} vs ${domain || "?"}` },
    { id: "not_free_mail", pass: !!emailDomain(req.contact_email) && !isFreeMail(req.contact_email), detail: emailDomain(req.contact_email) || "?" },
    { id: "dns_mx_resolves", pass: await mxResolves(ctx.resolveMx, domain), detail: domain || "?" },
    { id: "documents_present", pass: missing.length === 0, detail: missing.length ? `missing: ${missing.join(", ")} (placeholder list, TODO owner)` : "all placeholder items present (TODO owner)" },
    { id: "not_duplicate", pass: !dup, detail: dup ? `matches existing ${dup.$id}` : "no match" },
  ];
  return { checks, all_passed: checks.every((c) => c.pass), auto_approved: false };
}
