/**
 * Meds Hub product-page QR codes.
 *
 * The encoded value is the canonical public product URL from drugDeepLink()
 * (https://medicinesupport.app/drug/:id). These codes open that product page
 * on the web and, when Android App Links verify, in the installed app.
 * They are not official EDA e-labels, electronic leaflets, or authenticity checks.
 */
import { drugDeepLink } from "./public-site.ts";
import { catalogIdFromMedsPath } from "./scan-payload.ts";

export const PRODUCT_QR_DISCLAIMER = {
  en: "This code opens the Meds Hub product page. It is not an official EDA e-label, it does not replace the electronic leaflet, and it does not prove authenticity.",
  ar: "يفتح هذا الرمز صفحة المنتج على Meds Hub. ليس ملصقًا إلكترونيًا رسميًا من هيئة الدواء المصرية، ولا يغني عن النشرة الإلكترونية، ولا يثبت أصالة المنتج.",
} as const;

/** Canonical string encoded by a product QR. Blank ids are rejected. */
export function productQrPayload(canonicalId: string | number): string {
  const id = String(canonicalId ?? "").trim();
  if (!id) throw new Error("Missing product id");
  return drugDeepLink(id);
}

/** Same static-only band as catalog-links isSyntheticStaticCatalogId. */
function isSyntheticCatalogId(id: string): boolean {
  const n = Number(id);
  return Number.isFinite(n) && n >= 90000 && n < 100000;
}

function presentId(value: unknown): string | null {
  if (value == null) return null;
  const id = String(value).trim();
  if (!id || id === "0") return null;
  return id;
}

function idFromProductUrl(productUrl: string | null | undefined): string | null {
  const url = String(productUrl || "").trim();
  if (!url) return null;
  try {
    const path = /^https?:\/\//i.test(url) ? new URL(url).pathname : url;
    return catalogIdFromMedsPath(path);
  } catch {
    return catalogIdFromMedsPath(url);
  }
}

/**
 * Product id for a company-portfolio row from the existing
 * company_medicine_portfolio_page shape. Prefers a live numeric canonical id.
 * Falls back to the monograph path (including name-keyed /catalog/n~… links).
 * UUID placeholders are ignored.
 */
export function canonicalIdFromPortfolioRow(row: {
  canonical_id?: string | number | null;
  id?: string | number | null;
  product_url?: string | null;
}): string | null {
  const canonical = presentId(row.canonical_id);
  if (canonical && /^\d+$/.test(canonical) && !isSyntheticCatalogId(canonical)) return canonical;
  const fromUrl = idFromProductUrl(row.product_url);
  if (fromUrl) return fromUrl;
  if (canonical && (canonical.startsWith("n~") || canonical.startsWith("l~") || /^med_\d+$/i.test(canonical))) {
    return canonical;
  }
  const id = presentId(row.id);
  if (!id) return null;
  if (id.startsWith("n~") || id.startsWith("l~") || /^med_\d+$/i.test(id)) return id;
  if (/^\d+$/.test(id) && !isSyntheticCatalogId(id)) return id;
  return null;
}

/** Safe download stem: meds-hub-{name}-{id} with no path separators. */
export function productQrFileStem(canonicalId: string | number, name?: string | null): string {
  const id = String(canonicalId).trim().replace(/[^\w.~-]+/g, "_").slice(0, 80) || "product";
  const label = String(name || "")
    .trim()
    .replace(/[^\w\u0600-\u06FF.~-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return label ? `meds-hub-${label}-${id}` : `meds-hub-${id}`;
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Invalid data URL");
  const meta = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    const bin = atob(body);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export type StoredZipEntry = { name: string; data: Uint8Array };

/**
 * ZIP of already-compressed files (method STORE). PNG and SVG payloads do not
 * need another compression pass. Filenames are UTF-8.
 */
export function zipStored(files: StoredZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    if (file.name.includes("/") || file.name.includes("\\") || !file.name) {
      throw new Error("ZIP entry name must be a single path segment");
    }
    const name = enc.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length + file.data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.data.length, true);
    view.setUint32(22, file.data.length, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(file.data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, 0x02014b50, true);
    cview.setUint16(4, 20, true);
    cview.setUint16(6, 20, true);
    cview.setUint16(8, 0x0800, true);
    cview.setUint16(10, 0, true);
    cview.setUint16(12, 0, true);
    cview.setUint16(14, 0, true);
    cview.setUint32(16, crc, true);
    cview.setUint32(20, file.data.length, true);
    cview.setUint32(24, file.data.length, true);
    cview.setUint16(28, name.length, true);
    cview.setUint16(30, 0, true);
    cview.setUint16(32, 0, true);
    cview.setUint16(34, 0, true);
    cview.setUint16(36, 0, true);
    cview.setUint32(38, 0, true);
    cview.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const eview = new DataView(eocd.buffer);
  eview.setUint32(0, 0x06054b50, true);
  eview.setUint16(4, 0, true);
  eview.setUint16(6, 0, true);
  eview.setUint16(8, files.length, true);
  eview.setUint16(10, files.length, true);
  eview.setUint32(12, centralSize, true);
  eview.setUint32(16, offset, true);
  eview.setUint16(20, 0, true);
  const out = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const part of locals) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centrals) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/** Read STORE-method entries back out. Used to verify the bulk download archive. */
export function readStoredZip(bytes: Uint8Array): StoredZipEntry[] {
  const entries: StoredZipEntry[] = [];
  let cursor = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (cursor + 4 <= bytes.length) {
    const sig = view.getUint32(cursor, true);
    if (sig !== 0x04034b50) break;
    const method = view.getUint16(cursor + 8, true);
    const compressed = view.getUint32(cursor + 18, true);
    const nameLen = view.getUint16(cursor + 26, true);
    const extraLen = view.getUint16(cursor + 28, true);
    const nameStart = cursor + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen));
    const data = bytes.subarray(dataStart, dataStart + compressed);
    if (method !== 0) throw new Error("Only STORE zip entries can be read");
    entries.push({ name, data });
    cursor = dataStart + compressed;
  }
  return entries;
}

export function downloadBytes(filename: string, bytes: Uint8Array, mime: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadTextFile(filename: string, text: string, mime: string): void {
  downloadBytes(filename, new TextEncoder().encode(text), mime);
}
