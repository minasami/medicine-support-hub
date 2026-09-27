/**
 * Resolve a scanned product barcode or QR payload to encyclopedia candidates.
 * Order: local catalog → local name search → Open Product Facts.
 */
import { Client, Databases, Query } from "appwrite";
import { getLocalCatalogOrNull, isLocalCatalogEnabled } from "./local-catalog";
import { lookupOpenProductFacts } from "./open-product-facts";
import { encyclopediaProductUrl } from "./catalog-links";
import { parseScanPayload } from "./scan-payload";
import { fetchMedicinesPage } from "./medicines-appwrite-page";

const ENDPOINT =
  import.meta.env.VITE_APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1";
const PROJECT =
  import.meta.env.VITE_APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const DATABASE_ID =
  import.meta.env.VITE_APPWRITE_DATABASE_ID || "medicine_support_hub";
const MEDICINES_ID =
  import.meta.env.VITE_APPWRITE_MEDICINES_COLLECTION_ID || "medicines";

export type BarcodeHit = {
  canonical_id: number;
  name_en: string;
  name_ar?: string;
  manufacturer?: string;
  scientific_name?: string;
  drug_class?: string;
  barcode?: string;
  code?: string;
  current_price_egp?: number | null;
  product_type?: string;
  image_url?: string;
  source:
    | "appwrite"
    | "static"
    | "name"
    | "openproductsfacts"
    | "openfoodfacts"
    | "openbeautyfacts";
};

function normalizeBarcode(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, "");
}

export function digitsBarcode(raw: string): string {
  return String(raw || "").replace(/\D/g, "");
}

function barcodesMatch(a: string, b: string): boolean {
  const da = digitsBarcode(a);
  const db = digitsBarcode(b);
  if (!da || !db) return false;
  if (da === db) return true;
  if (da.length === 12 && db.length === 13 && db === `0${da}`) return true;
  if (db.length === 12 && da.length === 13 && da === `0${db}`) return true;
  return false;
}

function mapAppwriteDoc(d: any): BarcodeHit {
  return {
    canonical_id: Number(d.canonical_id || 0),
    name_en: String(d.name_en || ""),
    name_ar: d.name_ar ? String(d.name_ar) : undefined,
    manufacturer: d.manufacturer ? String(d.manufacturer) : undefined,
    scientific_name: d.scientific_name ? String(d.scientific_name) : undefined,
    drug_class: d.drug_class ? String(d.drug_class) : undefined,
    barcode: d.barcode ? String(d.barcode) : undefined,
    code: d.code ? String(d.code) : undefined,
    current_price_egp:
      d.current_price_egp == null ? null : Number(d.current_price_egp),
    product_type: d.product_type ? String(d.product_type) : undefined,
    image_url: d.image_url ? String(d.image_url) : undefined,
    source: "appwrite",
  };
}

async function lookupAppwrite(barcode: string): Promise<BarcodeHit[]> {
  if (!PROJECT) return [];
  try {
    const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT);
    const db = new Databases(client);
    const dig = digitsBarcode(barcode);
    if (dig.length < 8) return [];

    let res = await db.listDocuments(DATABASE_ID, MEDICINES_ID, [
      Query.equal("barcode", barcode),
      Query.limit(10),
    ]);
    let docs = res.documents || [];

    if (!docs.length && dig !== barcode) {
      res = await db.listDocuments(DATABASE_ID, MEDICINES_ID, [
        Query.equal("barcode", dig),
        Query.limit(10),
      ]);
      docs = res.documents || [];
    }

    return docs.map(mapAppwriteDoc).filter((h) => h.canonical_id > 0 || h.name_en);
  } catch (err) {
    console.warn("[barcode-lookup] Appwrite", err);
    return [];
  }
}

async function lookupLegacyStatic(barcode: string): Promise<BarcodeHit[]> {
  try {
    const res = await fetch("/data/egyptian-medicines-dataset.json");
    const data = await res.json();
    const list = Array.isArray(data?.medicines)
      ? data.medicines
      : Array.isArray(data)
        ? data
        : [];
    const hits: BarcodeHit[] = [];
    for (const m of list) {
      const bc = String(m.barcode || "");
      if (!bc || !barcodesMatch(bc, barcode)) continue;
      hits.push({
        canonical_id: Number(m.canonical_id || m.id || 0),
        name_en: String(m.name_en || m.name || ""),
        name_ar: m.name_ar ? String(m.name_ar) : undefined,
        manufacturer: m.manufacturer ? String(m.manufacturer) : undefined,
        scientific_name: m.scientific_name ? String(m.scientific_name) : undefined,
        drug_class: m.drug_class ? String(m.drug_class) : undefined,
        barcode: bc,
        code: m.code ? String(m.code) : undefined,
        current_price_egp:
          m.current_price_egp == null ? null : Number(m.current_price_egp),
        product_type: m.product_type ? String(m.product_type) : undefined,
        image_url: m.image_url ? String(m.image_url) : undefined,
        source: "static",
      });
      if (hits.length >= 10) break;
    }
    return hits.filter((h) => h.name_en);
  } catch {
    return [];
  }
}

async function lookupStatic(barcode: string): Promise<BarcodeHit[]> {
  if (!isLocalCatalogEnabled()) return lookupLegacyStatic(barcode);
  try {
    const snapshot = await getLocalCatalogOrNull();
    if (!snapshot) return lookupLegacyStatic(barcode);
    const list = snapshot.medicines;
    const hits: BarcodeHit[] = [];
    for (const m of list) {
      const bc = String(m.barcode || "");
      if (!bc || !barcodesMatch(bc, barcode)) continue;
      hits.push({
        canonical_id: Number(m.canonical_id || m.id || 0),
        name_en: String(m.name_en || m.name || ""),
        name_ar: m.name_ar ? String(m.name_ar) : undefined,
        manufacturer: m.manufacturer ? String(m.manufacturer) : undefined,
        scientific_name: m.scientific_name ? String(m.scientific_name) : undefined,
        drug_class: m.drug_class ? String(m.drug_class) : undefined,
        barcode: bc,
        code: m.code ? String(m.code) : undefined,
        current_price_egp:
          m.current_price_egp == null ? null : Number(m.current_price_egp),
        product_type: m.product_type ? String(m.product_type) : undefined,
        image_url: m.image_url ? String(m.image_url) : undefined,
        source: "static",
      });
      if (hits.length >= 10) break;
    }
    return hits.filter((h) => h.name_en);
  } catch {
    return [];
  }
}

async function lookupByName(name: string): Promise<BarcodeHit[]> {
  const term = name.trim();
  if (term.length < 2) return [];
  try {
    const page = await fetchMedicinesPage({ limit: 12, filters: { query: term } });
    return (page.items || []).map((m) => ({
      canonical_id: Number(m.canonical_id || 0),
      name_en: String(m.name_en || ""),
      name_ar: m.name_ar || undefined,
      manufacturer: m.manufacturer || undefined,
      scientific_name: m.scientific_name || undefined,
      drug_class: m.drug_class || undefined,
      barcode: m.barcode || undefined,
      current_price_egp: m.current_price_egp,
      product_type: m.product_type || undefined,
      image_url: m.image_url || undefined,
      source: "name" as const,
    }));
  } catch {
    return [];
  }
}

export async function lookupBarcode(raw: string): Promise<{
  barcode: string;
  hits: BarcodeHit[];
  catalogId?: string;
}> {
  const parsed = parseScanPayload(raw);
  if (parsed.catalogId) {
    return { barcode: parsed.barcode || digitsBarcode(raw), hits: [], catalogId: parsed.catalogId };
  }

  const barcode = parsed.barcode || normalizeBarcode(raw);
  const dig = digitsBarcode(barcode);

  if (parsed.kind === "name" && parsed.name) {
    const named = await lookupByName(parsed.name);
    return { barcode: parsed.name, hits: named };
  }

  if (dig.length < 8) {
    const named = await lookupByName(raw);
    return { barcode: raw, hits: named };
  }

  const local = await lookupStatic(barcode);
  // Only skip the cloud when a complete verified local catalog answered the lookup.
  const localCatalogReady = isLocalCatalogEnabled() && (await getLocalCatalogOrNull()) !== null;
  const remote = localCatalogReady ? [] : await lookupAppwrite(barcode);

  const byKey = new Map<string, BarcodeHit>();
  for (const h of [...remote, ...local]) {
    const key = h.name_en.toLowerCase() || String(h.canonical_id);
    if (!byKey.has(key) || h.source === "appwrite") {
      byKey.set(key, h);
    }
  }

  if (byKey.size === 0) {
    const opf = await lookupOpenProductFacts(dig);
    if (opf) {
      byKey.set("opf", {
        canonical_id: 0,
        name_en: opf.product_name_en || opf.product_name || "Unknown product",
        name_ar: opf.product_name_ar,
        manufacturer: opf.brands,
        barcode: dig,
        product_type: opf.product_type,
        image_url: opf.image_front_url || opf.image_url,
        source: opf.source,
      });
    }
  }

  return { barcode: dig, hits: [...byKey.values()] };
}

export function medicineUrlForHit(hit: BarcodeHit): string {
  return encyclopediaProductUrl({
    nameEn: hit.name_en,
    nameAr: hit.name_ar,
    canonicalId: hit.canonical_id > 0 ? hit.canonical_id : null,
    idSource: hit.source === "appwrite" ? "live_db" : "unknown",
  });
}

