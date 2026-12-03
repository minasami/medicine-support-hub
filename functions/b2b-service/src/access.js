/**
 * Auth, validation and pure rules for b2b-service (B2B order-request pilot).
 *
 * MedS Hub is NOT a seller. An order request is forwarded to the pharma company, which
 * handles supply, pricing and invoicing directly under applicable regulations. There is
 * no checkout, cart, payment, price or markup in this service.
 *
 * The caller comes from a verified Appwrite Account JWT (header only). Body-supplied
 * user ids, roles, verification flags, statuses or commission values are ignored.
 */

export const FUNCTION_ID = "b2b-service";
export const DATABASE_ID = "medicine_support_hub";

export const COLLECTIONS = {
  buyers: "b2b_buyer_accounts",
  orders: "b2b_order_requests",
  ledger: "b2b_order_ledger",
  companies: "industry_company_profiles",
};

/**
 * Admin-approved company slug aliases (written by company-directory-admin; override_kind "alias").
 * Read-only here and optional: a missing collection (HTTP 404) means no overrides; any other read error fails the order closed.
 */
export const DIRECTORY_OVERRIDES_COLLECTION = "company_directory_overrides";

/** Read-only catalog collections that define a company's product portfolio (see portfolio.js). */
export const PORTFOLIO_COLLECTIONS = {
  medicines: "medicines",
  verified: "company_verified_medicine_products",
  relationships: "medicine_company_relationships",
};

/** Medicine Support Hub Management team (same reviewer team as company claims and mood moderation). */
export const REVIEWER_TEAM_ID = "6a69695400002dade84d";

export const BUYER_TYPES = new Set(["pharmacy", "distributor"]);
export const BUYER_STATUSES = new Set(["pending", "verified", "rejected"]);
export const ORDER_STATUSES = new Set(["new", "contacted", "agreed", "fulfilled", "cancelled"]);

export const COMMISSION_RATE = 0.02;
export const MAX_QUANTITY = 1_000_000;
export const MAX_AGREED_VALUE_EGP = 1_000_000_000;
/** Anti-spam: at most this many requests per buyer in a rolling 24 h window. */
export const DAILY_REQUEST_LIMIT = 5;
/** Anti-spam: the same buyer + company + product cannot be re-sent inside this window. */
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
export const JWT_MAX_LENGTH = 8192;

const ADMIN_LABELS = new Set(["admin", "platform_admin", "super_admin"]);

const FOUNDER_ADMIN_EMAILS = new Set([
  "jesussavedmina@gmail.com",
  "mina.s.saad@pharma.asu.edu.eg",
  "mina.s.tawfik@armaniousfoundation.org",
]);

const DEFAULT_ADMIN_USER_IDS = new Set(["6a6c9bf7001a0db7fa4e", "6a6306760014d22851d8"]);

const DEFAULT_ALLOWED_ORIGINS = [
  "https://medicinesupport.app",
  "https://www.medicinesupport.app",
  "https://ms.appwrite.network",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

/**
 * Version of the consent copy shown on the forms (apps/web/src/lib/b2b/rules.ts B2B_CONSENT_VERSION;
 * scripts/tests/b2b-pilot.test.mjs checks they match). Stored with consented_at on the registration.
 */
export const CONSENT_VERSION = "b2b-consent-2026-12-v1";

/** Server-side consent evidence, written on registration and on the first-time order. */
export function consentRecord(nowMs) {
  return { consented_at: new Date(nowMs).toISOString(), consent_version: CONSENT_VERSION };
}

export class B2BError extends Error {
  /**
   * @param {number} status HTTP status returned to the client.
   * @param {string} message English message (kept for existing callers).
   * @param {{ code?: string, messageAr?: string }} [extra] Stable machine code and the Arabic message.
   */
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = extra.code || "";
    this.messageAr = extra.messageAr || "";
  }
}

/** Stable error codes + bilingual messages for product validation (client shows the localized one). */
export const PRODUCT_ERRORS = {
  PRODUCT_REQUIRED: {
    status: 400,
    en: "Choose a product from this company's portfolio.",
    ar: "اختر منتجاً من قائمة منتجات الشركة.",
  },
  PRODUCT_NOT_FOUND: {
    status: 422,
    en: "This product was not found in the medicine catalog. Choose a product from this company's portfolio.",
    ar: "لم يتم العثور على هذا المنتج في دليل الأدوية. اختر منتجاً من قائمة منتجات الشركة.",
  },
  PRODUCT_NOT_IN_PORTFOLIO: {
    status: 422,
    en: "This product does not belong to this company's portfolio. Choose a product from the company's list.",
    ar: "هذا المنتج لا يتبع قائمة منتجات هذه الشركة. اختر منتجاً من قائمة الشركة.",
  },
  PRODUCT_FREE_TEXT_DISABLED: {
    status: 400,
    en: "Typed product names are not accepted. Choose a product from this company's portfolio.",
    ar: "لا يتم قبول أسماء المنتجات المكتوبة يدوياً. اختر منتجاً من قائمة منتجات الشركة.",
  },
  PRODUCT_CHECK_UNAVAILABLE: {
    status: 503,
    en: "The product could not be verified right now. Nothing was saved. Please try again later.",
    ar: "تعذّر التحقق من المنتج الآن. لم يتم حفظ أي شيء. حاول مرة أخرى لاحقاً.",
  },
};

export function productError(code) {
  const def = PRODUCT_ERRORS[code];
  return new B2BError(def.status, def.en, { code, messageAr: def.ar });
}

export function normalizeEmail(email) {
  return String(email || "").toLowerCase().trim();
}

/** Trim, strip control characters, collapse whitespace, and cap length. */
export function clip(value, size) {
  const text = String(value ?? "")
    // eslint-disable-next-line no-control-regex -- strip C0 controls and DEL from buyer-typed text
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, size) : "";
}

export function lowerHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers || {})) out[String(key).toLowerCase()] = value;
  return out;
}

/** JWT is read from headers only. A body-supplied jwt is ignored. */
export function jwtFromHeaders(headers) {
  const map = lowerHeaders(headers);
  const raw = String(map["x-appwrite-user-jwt"] || map["x-appwrite-jwt"] || "");
  if (raw.length < 20 || raw.length > JWT_MAX_LENGTH) return "";
  return raw;
}

export function corsHeadersFor(req, allowed = DEFAULT_ALLOWED_ORIGINS) {
  const origin = String(lowerHeaders(req?.headers).origin || "");
  const allow = allowed.includes(origin) ? origin : "https://medicinesupport.app";
  return {
    "access-control-allow-origin": allow,
    vary: "Origin",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-jwt,x-appwrite-user-jwt",
  };
}

export function isB2BAdmin(account, env = {}) {
  if (!account || !account.$id) return false;
  if (DEFAULT_ADMIN_USER_IDS.has(account.$id)) return true;
  const extra = String(env.B2B_ADMIN_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (extra.includes(account.$id)) return true;
  // Founder emails only count on a verified Appwrite email.
  if (account.emailVerification === true && FOUNDER_ADMIN_EMAILS.has(normalizeEmail(account.email))) return true;
  const labels = Array.isArray(account.labels) ? account.labels : [];
  return labels.some((label) => ADMIN_LABELS.has(String(label || "").toLowerCase().trim()));
}

export function requireUser(account) {
  if (!account || !account.$id) throw new B2BError(401, "Sign in to continue.");
  return account;
}

export function requireAdmin(account, env = {}) {
  const user = requireUser(account);
  if (!isB2BAdmin(user, env)) throw new B2BError(403, "Only platform administrators can do this.");
  return user;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function safeSlug(value) {
  const slug = String(value || "").trim().toLowerCase().slice(0, 120);
  return SLUG.test(slug) ? slug : "";
}

const APPWRITE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
export function safeId(value) {
  const id = String(value || "").trim();
  if (!id || id === "." || id === ".." || !APPWRITE_ID.test(id)) return "";
  return id;
}

/** Digits with an optional leading +, spaces and dashes allowed; 7-15 digits. */
export function normalizePhone(value) {
  const raw = clip(value, 32);
  if (!/^\+?[0-9\s-]+$/.test(raw)) return "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return "";
  return (raw.startsWith("+") ? "+" : "") + digits;
}

/** Positive whole number of packs. Booleans, decimals and non-numeric strings are rejected. */
export function parseQuantity(value) {
  if (typeof value === "boolean" || value == null || value === "") return null;
  const text = String(value).trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_QUANTITY) return null;
  return n;
}

/** Admin-entered agreed value in EGP (what the company and buyer agreed; MedS Hub sets no price). */
export function parseAgreedValue(value) {
  if (value === null || value === "") return null;
  if (typeof value === "boolean") throw new B2BError(400, "Agreed value must be a number.");
  const text = String(value).trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) throw new B2BError(400, "Agreed value must be a positive number with up to 2 decimals.");
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0 || n > MAX_AGREED_VALUE_EGP) throw new B2BError(400, "Agreed value is out of range.");
  return n;
}

/** 2% commission due on an admin-entered agreed value. null when no value is set. */
export function commissionDue(agreedValue, rate = COMMISSION_RATE) {
  if (agreedValue === null || agreedValue === undefined || agreedValue === "") return null;
  const n = Number(agreedValue);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * rate * 100) / 100;
}

/** Buyer identity fields shared by registration and the order form. */
export function validateBuyer(body) {
  const buyerType = clip(body?.buyer_type, 20);
  if (!BUYER_TYPES.has(buyerType)) throw new B2BError(400, "Choose pharmacy or distributor / warehouse.");
  const name = clip(body?.buyer_name, 160);
  if (name.length < 2) throw new B2BError(400, "Enter the pharmacy or distributor name.");
  const licence = clip(body?.licence_number, 64);
  if (licence.length < 3 || !/^[\p{L}\p{N}\s/._-]+$/u.test(licence)) throw new B2BError(400, "Enter a valid licence number.");
  const phone = normalizePhone(body?.phone);
  if (!phone) throw new B2BError(400, "Enter a valid phone number.");
  const city = clip(body?.city, 80);
  if (city.length < 2) throw new B2BError(400, "Enter the city.");
  if (body?.licence_declared !== true) {
    throw new B2BError(400, "Confirm that you hold a valid licence to purchase medicines for this business.");
  }
  if (body?.data_consent !== true) {
    throw new B2BError(400, "Confirm that you consent to MedS Hub using these business details as described.");
  }
  // The client says which consent text the user saw; refuse a stale page so the stored version is true.
  if (clip(body?.consent_version, 64) !== CONSENT_VERSION) {
    throw new B2BError(409, "The consent notice was updated. Reload the page and confirm again.");
  }
  return { buyer_type: buyerType, buyer_name: name, licence_number: licence, phone, city };
}

/**
 * Shape check only. Which product the order is for is decided later by resolveOrderProduct
 * (portfolio.js) against the company's portfolio in Appwrite; client product text is never trusted.
 *
 * product:
 *   { kind: "portfolio", canonical_id }  the client picked a catalog product (id must verify server-side)
 *   { kind: "free_text", name }          the client typed a name (accepted only when explicitly enabled)
 *   { kind: "missing" }                  nothing usable was sent
 */
export function validateOrder(body) {
  const companySlug = safeSlug(body?.company_slug);
  if (!companySlug) throw new B2BError(400, "Unknown company.");
  const quantity = parseQuantity(body?.quantity);
  if (quantity == null) throw new B2BError(400, `Quantity must be a whole number between 1 and ${MAX_QUANTITY}.`);
  const note = clip(body?.note, 500);

  const rawId = clip(body?.product_canonical_id, 64);
  const typedName = clip(body?.product_name, 200);
  let product = { kind: "missing" };
  if (rawId) {
    // Present but malformed ids can never match a catalog row: treat as a product that does not exist.
    product = { kind: "portfolio", canonical_id: parseCanonicalId(rawId) };
  } else if (clip(body?.product_source, 20) !== "portfolio" && typedName.length >= 2) {
    product = { kind: "free_text", name: typedName };
  }
  return {
    company_slug: companySlug,
    company_name_hint: clip(body?.company_name, 160),
    product,
    quantity,
    note,
  };
}

/** Catalog ids are positive integers (medicines.canonical_id). Anything else is null. */
export function parseCanonicalId(value) {
  const text = String(value ?? "").trim();
  if (!/^[1-9]\d{0,11}$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}

/** Honeypot: real users never fill the hidden `website` field. */
export function isHoneypotTripped(body) {
  return clip(body?.website, 200) !== "";
}

/** Rate limit + duplicate guard over the buyer's most recent requests (newest first). */
export function checkRateLimit(recent, order, now = Date.now()) {
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const inDay = (recent || []).filter((row) => Date.parse(row.$createdAt || "") >= dayAgo);
  if (inDay.length >= DAILY_REQUEST_LIMIT) {
    throw new B2BError(429, `You can send up to ${DAILY_REQUEST_LIMIT} requests per day. Please try again later.`);
  }
  const dup = inDay.find(
    (row) =>
      Date.parse(row.$createdAt || "") >= now - DUPLICATE_WINDOW_MS &&
      row.company_slug === order.company_slug &&
      String(row.product_name || "").toLowerCase() === order.product_name.toLowerCase(),
  );
  if (dup) throw new B2BError(409, "You already sent this request a few minutes ago.");
}

/**
 * Document read permissions. Order requests carry only what the buyer typed and what the company
 * is emailed anyway, plus the status: the buyer reads their own; reviewers/admins read; the company's
 * Appwrite team reads only when the company profile is verified and has a team.
 * Internal fields (agreed value, commission, admin notes) live in b2b_order_ledger (admin-only).
 * Never `any`, `users` or `guests`. No client update/delete: all writes go through this function.
 */
export function orderPermissions(buyerId, companyTeamId) {
  const perms = [`read("user:${buyerId}")`, `read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")'];
  const team = safeId(companyTeamId);
  if (team) perms.push(`read("team:${team}")`);
  return perms;
}

/** Admin-only documents: buyer registrations (buyers read theirs through my_b2b_status) and the ledger. */
export function adminOnlyPermissions() {
  return [`read("team:${REVIEWER_TEAM_ID}")`, 'read("label:admin")'];
}

/** A company is only emailed / given team read when its profile is verified AND public. */
export function companyContact(profile) {
  if (!profile || profile.verification_status !== "verified" || profile.is_public !== true) {
    return { email: "", teamId: "", verified: false };
  }
  const email = normalizeEmail(profile.contact_email);
  return {
    email: /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) && email.length <= 254 ? email : "",
    teamId: safeId(profile.team_id),
    verified: true,
  };
}

/** Fields the buyer sees about their own requests (no commission or admin notes). */
export function buyerView(row) {
  return {
    $id: row.$id,
    $createdAt: row.$createdAt,
    company_slug: row.company_slug,
    company_name: row.company_name,
    product_name: row.product_name,
    quantity: row.quantity,
    status: row.status,
  };
}

export function buyerAccountView(row) {
  if (!row) return null;
  return {
    $id: row.$id,
    buyer_type: row.buyer_type,
    buyer_name: row.buyer_name,
    licence_number: row.licence_number,
    phone: row.phone,
    city: row.city,
    status: row.status,
  };
}
