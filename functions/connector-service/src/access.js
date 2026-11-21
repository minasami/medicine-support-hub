/**
 * Auth and validation for connector-service.
 * Body-supplied roles or user ids are ignored. The caller comes from a
 * verified Appwrite Account JWT only.
 */

export const FUNCTION_ID = "connector-service";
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
export const PRODUCT_CLASSES = new Set(["medicine_rx", "medicine_non_rx", "fmcg"]);
export const INQUIRY_STATUSES = new Set(["sent", "seen", "closed"]);
export const BUYER_TYPES = new Set(["b2c", "b2b"]);
export const SORTS = new Set(["nearest", "discount", "expiry"]);

const ADMIN_LABELS = new Set([
  "admin",
  "platform_admin",
  "super_admin",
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
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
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
  if (FOUNDER_ADMIN_EMAILS.has(normalizeEmail(account.email))) return true;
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

export function publicLot(lot) {
  if (!lot) return null;
  return {
    $id: lot.$id,
    provider_id: lot.provider_id,
    medicine_id: lot.medicine_id || "",
    sku_label: lot.sku_label,
    quantity: lot.quantity,
    expiry: lot.expiry || null,
    price: lot.price ?? null,
    discount_percent: lot.discount_percent ?? null,
    product_class: lot.product_class,
    updated_at: lot.updated_at,
    active: Boolean(lot.active),
  };
}
