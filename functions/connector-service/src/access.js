/**
 * Auth and validation for connector-service.
 * Body-supplied roles or user ids are ignored. The caller comes from a
 * verified Appwrite Account JWT only (header, never the request body).
 */

export const FUNCTION_ID = "connector-service";
export const AVAILABILITY_FUNCTION_ID = "connector-availability";
export const DATABASE_ID = "medicine_support_hub";

export const COLLECTIONS = {
  providers: "connector_providers",
  lots: "connector_stock_lots",
  inquiries: "connector_inquiries",
};

export const PROVIDER_ROLES = new Set([
  "pharmacy",
  "retailer",
  "warehouse",
  "distributor",
  "manufacturer",
]);
export const RETAIL_PROVIDER_ROLES = new Set(["pharmacy", "retailer"]);
export const PRODUCT_CLASSES = new Set(["medicine_rx", "medicine_non_rx", "fmcg"]);
export const MEDICINE_CLASSES = new Set(["medicine_rx", "medicine_non_rx"]);
export const INQUIRY_STATUSES = new Set(["sent", "seen", "closed"]);
export const BUYER_TYPES = new Set(["b2c", "b2b"]);
export const SORTS = new Set(["nearest", "discount", "expiry"]);
export const JWT_MAX_LENGTH = 8192;

const ADMIN_LABELS = new Set([
  "admin",
  "platform_admin",
  "super_admin",
  // Same labels as company-directory-admin (staff/reviewer can onboard).
  "reviewer",
  "staff",
]);

const FOUNDER_ADMIN_EMAILS = new Set([
  "jesussavedmina@gmail.com",
  "mina.s.saad@pharma.asu.edu.eg",
  "mina.s.tawfik@armaniousfoundation.org",
]);

const DEFAULT_REVIEWER_USER_IDS = new Set([
  "6a6c9bf7001a0db7fa4e",
  "6a6306760014d22851d8",
]);

const DEFAULT_ALLOWED_ORIGINS = [
  "https://medicinesupport.app",
  "https://www.medicinesupport.app",
  "https://ms.appwrite.network",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

export class ConnectorError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function normalizeEmail(email) {
  return String(email || "").toLowerCase().trim();
}

export function clip(value, size) {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, size) : "";
}

export function asNumber(value) {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") {
    throw new ConnectorError(400, "A numeric value cannot be a boolean.");
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new ConnectorError(400, "A numeric value is required.");
    }
    return value;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return null;
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
      throw new ConnectorError(400, "A numeric value is required.");
    }
    const n = Number(text);
    if (!Number.isFinite(n)) {
      throw new ConnectorError(400, "A numeric value is required.");
    }
    return n;
  }
  throw new ConnectorError(400, "A numeric value is required.");
}

export function asLatitude(value) {
  const n = asNumber(value);
  if (n == null) return null;
  if (n < -90 || n > 90) {
    throw new ConnectorError(400, "Latitude must be between -90 and 90.");
  }
  return n;
}

export function asLongitude(value) {
  const n = asNumber(value);
  if (n == null) return null;
  if (n < -180 || n > 180) {
    throw new ConnectorError(400, "Longitude must be between -180 and 180.");
  }
  return n;
}

export function parseExpiry(value) {
  const text = clip(value, 40);
  if (!text) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) {
    throw new ConnectorError(400, "Expiry must be a valid date.");
  }
  return new Date(ms).toISOString();
}

export function lowerHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers || {})) {
    out[String(key).toLowerCase()] = value;
  }
  return out;
}

/** JWT is read from headers only. Body-supplied jwt is ignored. */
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

export function assertActionAllowed(functionId, action) {
  const id = String(functionId || FUNCTION_ID).trim();
  if (id === AVAILABILITY_FUNCTION_ID && action !== "list_availability") {
    throw new ConnectorError(403, "This function only lists availability.");
  }
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const a = asNumber(lat1);
  const b = asNumber(lng1);
  const c = asNumber(lat2);
  const d = asNumber(lng2);
  if (a == null || b == null || c == null || d == null) return null;
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(c - a);
  const dLng = toRad(d - b);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isConnectorAdmin(account, env = {}) {
  if (!account || !account.$id) return false;
  if (DEFAULT_REVIEWER_USER_IDS.has(account.$id)) return true;
  const extra = String(env.CONNECTOR_ADMIN_USER_IDS || env.DIRECTORY_ADMIN_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (extra.includes(account.$id)) return true;
  // Founder emails only count on a verified Appwrite email (unverified claims are ignored).
  if (
    account.emailVerification === true &&
    FOUNDER_ADMIN_EMAILS.has(normalizeEmail(account.email))
  ) {
    return true;
  }
  const labels = Array.isArray(account.labels) ? account.labels : [];
  return labels.some((label) => ADMIN_LABELS.has(String(label || "").toLowerCase().trim()));
}

export function requireUser(account) {
  if (!account || !account.$id) {
    throw new ConnectorError(401, "Sign in to continue.");
  }
  return account;
}

export function requireAdmin(account, env = {}) {
  const user = requireUser(account);
  if (!isConnectorAdmin(user, env)) {
    throw new ConnectorError(403, "Only platform administrators or staff can onboard providers.");
  }
  return user;
}

export function memberIdList(provider) {
  const raw = provider?.member_ids;
  if (!Array.isArray(raw)) return [];
  return raw.map((id) => String(id || "").trim()).filter(Boolean);
}

export function isListedMember(account, provider) {
  if (!account?.$id || !provider) return false;
  return memberIdList(provider).includes(account.$id);
}

export function isConsumerRetailLot(provider, lot) {
  if (!provider || !lot) return false;
  if (provider.role === "pharmacy") return true;
  return provider.role === "retailer" && lot.product_class === "fmcg";
}

export function isMedicineInquiry(items, body = {}) {
  const classes = [clip(body.product_class, 32), ...(items || []).map((item) => clip(item?.product_class, 32))].filter(
    Boolean,
  );
  if (classes.some((value) => MEDICINE_CLASSES.has(value))) return true;
  if (clip(body.medicine_id, 64) || (items || []).some((item) => item?.medicine_id)) return true;
  if (classes.includes("fmcg") && classes.every((value) => value === "fmcg")) return false;
  // Fail closed when the class is missing or mixed: treat as a medicine inquiry.
  return true;
}

export function publicProvider(provider, originLat, originLng) {
  if (!provider) return null;
  const distance_km = haversineKm(originLat, originLng, provider.lat, provider.lng);
  return {
    $id: provider.$id,
    display_name: provider.display_name,
    role: provider.role,
    city: provider.city,
    area: provider.area || "",
    lat: provider.lat ?? null,
    lng: provider.lng ?? null,
    contact_phone: provider.contact_phone || "",
    contact_whatsapp: provider.contact_whatsapp || "",
    licence_number: provider.licence_number,
    licence_declared: Boolean(provider.licence_declared),
    distance_km,
    // Never invent official/verified badges.
    official_verified: false,
  };
}

export function publicLot(lot, { wholesale = false } = {}) {
  if (!lot) return null;
  const row = {
    $id: lot.$id,
    provider_id: lot.provider_id,
    medicine_id: lot.medicine_id || "",
    sku_label: lot.sku_label,
    expiry: lot.expiry || null,
    product_class: lot.product_class,
    updated_at: lot.updated_at,
    active: Boolean(lot.active),
  };
  if (wholesale) {
    row.quantity = lot.quantity;
    row.price = lot.price ?? null;
    row.discount_percent = lot.discount_percent ?? null;
  }
  return row;
}
