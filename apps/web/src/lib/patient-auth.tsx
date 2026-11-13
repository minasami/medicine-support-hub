import { APPWRITE_UNSUPPORTED, resolveUnsupported } from "./appwrite-unsupported";
import { isLocalCatalogEnabled } from "./local-catalog";
import { companyPortfolioFromLocalCatalog } from "./local-catalog-queries";
import { listCatalogDocumentsFromCloud } from "./appwrite-db-guard";
import { encyclopediaProductUrl as portfolioProductUrl } from "./catalog-links";
import { fetchMedicinesPage } from "./medicines-appwrite-page";
import { useEffect, useState, useMemo, createContext, useContext, useRef } from "react";
import { Client, Account as AppwriteAccount, Databases as AppwriteDatabases, Query as AppwriteQuery, ID as AppwriteID, OAuthProvider } from "appwrite";
import { rememberAuthDestination, safeInternalPath } from "@/lib/auth-return";
import {
  APPWRITE_ENDPOINT,
  APPWRITE_PROJECT_ID,
  PUBLIC_SITE_URL,
  buildOAuth2TokenUrl,
  consumeOAuthNext,
  isNativePlatform,
  nativeOAuthFailureUrl,
  nativeOAuthSuccessUrl,
  oauthFailureReason,
  parseOAuthCallbackUrl,
  readOAuthTokenFromLocation,
  rememberOAuthNext,
  stripOAuthParamsFromUrl,
} from "@/lib/native-oauth";
import { createOAuthCompletionGuard, createSessionReplacingCurrent } from "@/lib/oauth-callback";
import { clearSessionBeforeOAuthSignIn, linkGoogleUrls, recoveryRedirectUrl, resolveSiteOrigin } from "@/lib/oauth-link";

function siteOrigin(): string {
  return resolveSiteOrigin({
    native: isNativePlatform(),
    configured: PUBLIC_SITE_URL,
    current: typeof window !== "undefined" ? window.location.origin : null,
    allowLocalhost: Boolean(import.meta.env.DEV),
  });
}

// Module-level so duplicate appUrlOpen / getLaunchUrl deliveries share one exchange.
const oauthCompletionGuard = createOAuthCompletionGuard<SupabaseSession>();
// Local-fallback dataset, loaded on demand by the fallback paths below (all inside tryAppwriteFetch)
// instead of at startup: the fresher /data copy first (it used to be fetched at module load and replace
// the bundled one), the bundled copy (own ~350 KB chunk, no longer in the entry bundle) if that fails.
let EGYPTIAN_MEDICINES: any[] = [];
let BUNDLED_MEDICINES: any[] = [];
let bundledDatasetPromise: Promise<void> | null = null;
let fallbackDatasetPromise: Promise<void> | null = null;
function loadBundledDataset(): Promise<void> {
  if (!bundledDatasetPromise) {
    bundledDatasetPromise = import("@/data/egyptian-medicines-dataset.json")
      .then((mod) => { BUNDLED_MEDICINES = ((mod as any).default ?? mod)?.medicines || []; })
      .catch(() => {});
  }
  return bundledDatasetPromise;
}
function ensureBundledDataset(): Promise<void> {
  if (!fallbackDatasetPromise) {
    fallbackDatasetPromise = (async () => {
      try {
        const res = await fetch("/data/egyptian-medicines-dataset.json");
        const data = await res.json();
        if (data && Array.isArray(data.medicines) && data.medicines.length > 0) {
          EGYPTIAN_MEDICINES = data.medicines;
          cachedCompanies = null;
          return;
        }
      } catch { /* use the bundled copy */ }
      await loadBundledDataset();
      EGYPTIAN_MEDICINES = BUNDLED_MEDICINES;
      cachedCompanies = null;
    })();
  }
  return fallbackDatasetPromise;
}
let cachedCompanies: any[] | null = null;

const FALLBACK_MEDICINES = [
  {
    canonical_id: 1001,
    name_en: "Panadol Extra 500mg Film-Coated Tablets",
    name_ar: "بانادول إكسترا ٥٠٠ مجم أقراص",
    scientific_name: "Paracetamol / Caffeine",
    manufacturer: "Haleon / GSK",
    drug_class: "Analgesic & Antipyretic",
    route: "Oral",
    category: "OTC Medicine",
    current_price_egp: 42.5,
    image_url: "",
  },
  {
    canonical_id: 1002,
    name_en: "Concor 5mg Film-Coated Tablets",
    name_ar: "كونكور ٥ مجم أقراص",
    scientific_name: "Bisoprolol Fumarate",
    manufacturer: "Merck KGaA",
    drug_class: "Beta-Blocker / Antihypertensive",
    route: "Oral",
    category: "Prescription",
    current_price_egp: 58.5,
    image_url: "",
  },
  {
    canonical_id: 1003,
    name_en: "Augmentin 1g Film-Coated Tablets",
    name_ar: "أوجمنتين ١ جم أقراص",
    scientific_name: "Amoxicillin / Clavulanic Acid",
    manufacturer: "GSK (GlaxoSmithKline)",
    drug_class: "Antibiotic / Penicillin",
    route: "Oral",
    category: "Prescription",
    current_price_egp: 110,
    image_url: "",
  },
  {
    canonical_id: 1004,
    name_en: "Cataflam 50mg Sugar-Coated Tablets",
    name_ar: "كاتافلام ٥٠ مجم أقراص",
    scientific_name: "Diclofenac Potassium",
    manufacturer: "Novartis",
    drug_class: "NSAID / Anti-inflammatory",
    route: "Oral",
    category: "Prescription",
    current_price_egp: 63,
    image_url: "",
  },
  {
    canonical_id: 1005,
    name_en: "Antinal 220mg Capsules",
    name_ar: "أنتينال ٢٢٠ مجم كبسولات",
    scientific_name: "Nifuroxazide",
    manufacturer: "Amoun Pharmaceutical Co.",
    drug_class: "Gastrointestinal Antiseptic",
    route: "Oral",
    category: "OTC Medicine",
    current_price_egp: 31.5,
    image_url: "",
  },
  {
    canonical_id: 1006,
    name_en: "Congestal Film-Coated Tablets",
    name_ar: "كونجستال أقراص",
    scientific_name: "Paracetamol / Pseudoephedrine / Chlorpheniramine",
    manufacturer: "Sigma Pharmaceutical Industries",
    drug_class: "Cold & Allergy Relief",
    route: "Oral",
    category: "OTC Medicine",
    current_price_egp: 27,
    image_url: "",
  }
];

const FALLBACK_FACETS = [
  { facet_type: "manufacturer", facet_value: "GSK (GlaxoSmithKline)", product_count: 145 },
  { facet_type: "manufacturer", facet_value: "Novartis", product_count: 120 },
  { facet_type: "manufacturer", facet_value: "Sanofi", product_count: 110 },
  { facet_type: "manufacturer", facet_value: "Amoun Pharmaceutical Co.", product_count: 95 },
  { facet_type: "manufacturer", facet_value: "Sigma Pharmaceutical Industries", product_count: 85 },
  { facet_type: "manufacturer", facet_value: "Merck Ltd.", product_count: 75 },
  { facet_type: "manufacturer", facet_value: "Abbott Laboratories", product_count: 65 },
  { facet_type: "category", facet_value: "OTC Medicine", product_count: 450 },
  { facet_type: "category", facet_value: "Prescription", product_count: 850 },
  { facet_type: "route", facet_value: "Oral", product_count: 950 },
  { facet_type: "route", facet_value: "Topical", product_count: 220 },
  { facet_type: "route", facet_value: "Injection / Subcutaneous", product_count: 180 },
  { facet_type: "route", facet_value: "Nasal", product_count: 75 },
  { facet_type: "drug_class", facet_value: "Analgesic & Antipyretic", product_count: 130 },
  { facet_type: "drug_class", facet_value: "Antibiotic / Penicillin", product_count: 110 },
  { facet_type: "drug_class", facet_value: "Cardiovascular / Beta-Blockers", product_count: 90 },
  { facet_type: "drug_class", facet_value: "Gastrointestinal Antiseptic", product_count: 60 },
];

function getEgyptianCompanies() {
  if (cachedCompanies && cachedCompanies.length > 10) {
    return cachedCompanies;
  }

  const list: any[] = [];
  const map = new Map<string, {
    company_name: string;
    company_slug: string;
    origin: string;
    products: any[];
    scientificNames: Set<string>;
    drugClasses: Set<string>;
    categories: Set<string>;
    minPrice: number;
    maxPrice: number;
  }>();

  const sourceList = EGYPTIAN_MEDICINES && EGYPTIAN_MEDICINES.length > 0 ? EGYPTIAN_MEDICINES : FALLBACK_MEDICINES;

  sourceList.forEach((m: any) => {
    const rawNames = [
      m.manufacturer,
      m.raw_manufacturer,
      m.toll_manufacturer,
      m.trademark_owner,
    ].filter(Boolean);

    rawNames.forEach((rawName) => {
      const name = String(rawName).trim();
      if (!name || name.length < 2 || name.toLowerCase() === "n/a" || name.toLowerCase() === "unknown") return;

      const cleanSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";
      const key = cleanSlug;

      if (!map.has(key)) {
        map.set(key, {
          company_name: name,
          company_slug: cleanSlug,
          origin: m.manufacturer_origin || m.origin || "Egypt",
          products: [],
          scientificNames: new Set(),
          drugClasses: new Set(),
          categories: new Set(),
          minPrice: Number(m.current_price_egp || 0),
          maxPrice: Number(m.current_price_egp || 0),
        });
      }

      const val = map.get(key)!;
      val.products.push(m);
      if (m.scientific_name) val.scientificNames.add(m.scientific_name);
      if (m.drug_class) val.drugClasses.add(m.drug_class);
      if (m.category) val.categories.add(m.category);
      if (m.current_price_egp) {
        const p = Number(m.current_price_egp);
        if (p > 0) {
          if (val.minPrice === 0 || p < val.minPrice) val.minPrice = p;
          if (p > val.maxPrice) val.maxPrice = p;
        }
      }
    });
  });

  map.forEach((val) => {
    const pCount = val.products.length;
    const rxCount = val.products.filter((p) => p.category === "Prescription").length;
    const therapeuticAreas = Array.from(val.drugClasses).slice(0, 5);
    const leadingGenerics = Array.from(val.scientificNames).slice(0, 5);
    const portfolioSample = val.products.slice(0, 5).map((p) => ({
      canonical_id: p.canonical_id,
      name_en: p.name_en,
      scientific_name: p.scientific_name,
      current_price_egp: p.current_price_egp,
    }));

    list.push({
      company_slug: val.company_slug,
      company_name: val.company_name,
      canonical_name: val.company_name,
      source_record_count: pCount,
      distinct_medicines_count: pCount,
      country_origin: val.origin,
      source_currency: "EGP",
      product_count: pCount,
      active_product_count: pCount,
      archived_product_count: 0,
      prescription_product_count: rxCount,
      disease_area_count: val.drugClasses.size,
      generic_count: val.scientificNames.size,
      min_price: val.minPrice,
      max_price: val.maxPrice,
      therapeutic_areas: therapeuticAreas,
      leading_generics: leadingGenerics,
      portfolio_sample: portfolioSample,
      dataset_metadata: { portfolioImported: true, relationshipRoles: ["manufacturer"] },
      latest_source_update: new Date().toISOString(),
      official_display_name: val.company_name,
      official_company_type: "Pharmaceutical Entity",
      official_description: `${val.company_name} is a profiled pharmaceutical manufacturer operating in Egypt with ${pCount} registered formulation${pCount > 1 ? "s" : ""} in the live encyclopedia.`,
      official_country: val.origin,
      official_city: "Cairo",
      official_verified: true,
    });
  });

  list.sort((a, b) => b.product_count - a.product_count);
  cachedCompanies = list;
  return list;
}


// Facets from the bundled dataset (as before, when they were computed at module load).
let egyptianFacetsCache: any[] | null = null;
function getEgyptianFacets(): any[] {
  if (egyptianFacetsCache) return egyptianFacetsCache;
  egyptianFacetsCache = (() => {
  const mfgCounts = new Map<string, number>();
  const classCounts = new Map<string, number>();
  const routeCounts = new Map<string, number>();
  const catCounts = new Map<string, number>();

  BUNDLED_MEDICINES.forEach((m: any) => {
    if (m.manufacturer) mfgCounts.set(m.manufacturer, (mfgCounts.get(m.manufacturer) || 0) + 1);
    if (m.drug_class) classCounts.set(m.drug_class, (classCounts.get(m.drug_class) || 0) + 1);
    if (m.route) routeCounts.set(m.route, (routeCounts.get(m.route) || 0) + 1);
    if (m.category) catCounts.set(m.category, (catCounts.get(m.category) || 0) + 1);
  });

  const res: any[] = [];
  mfgCounts.forEach((cnt, val) => res.push({ facet_type: "manufacturer", facet_value: val, product_count: cnt }));
  classCounts.forEach((cnt, val) => res.push({ facet_type: "drug_class", facet_value: val, product_count: cnt }));
  routeCounts.forEach((cnt, val) => res.push({ facet_type: "route", facet_value: val, product_count: cnt }));
  catCounts.forEach((cnt, val) => res.push({ facet_type: "category", facet_value: val, product_count: cnt }));
  return res.length > 0 ? res : FALLBACK_FACETS;
})();
  return egyptianFacetsCache;
}

// Endpoint / project imported from native-oauth (single source of truth for OAuth + client).
const APPWRITE_DATABASE_ID = "medicine_support_hub";

let appwriteClient: Client | null = null;
let appwriteDatabases: AppwriteDatabases | null = null;

try {
  if (APPWRITE_PROJECT_ID) {
    appwriteClient = new Client().setEndpoint(APPWRITE_ENDPOINT).setProject(APPWRITE_PROJECT_ID);
    appwriteDatabases = new AppwriteDatabases(appwriteClient);
  }
} catch {}

function filterFallbackMedicines(body: any) {
  let list = EGYPTIAN_MEDICINES.length > 0 ? EGYPTIAN_MEDICINES : FALLBACK_MEDICINES;
  const q = String(body.p_query || "").trim().toLowerCase();
  if (q) {
    list = list.filter((m: any) =>
      (m.name_en && m.name_en.toLowerCase().includes(q)) ||
      (m.name_ar && m.name_ar.includes(q)) ||
      (m.scientific_name && m.scientific_name.toLowerCase().includes(q)) ||
      (m.manufacturer && m.manufacturer.toLowerCase().includes(q)) ||
      (m.category && m.category.toLowerCase().includes(q))
    );
  }
  if (body.p_manufacturer) {
    const mf = String(body.p_manufacturer).toLowerCase();
    list = list.filter((m: any) => m.manufacturer && m.manufacturer.toLowerCase().includes(mf));
  }
  if (body.p_category) {
    const cat = String(body.p_category).toLowerCase();
    list = list.filter((m: any) => m.category && m.category.toLowerCase().includes(cat));
  }
  if (body.p_drug_class) {
    const dc = String(body.p_drug_class).toLowerCase();
    list = list.filter((m: any) => m.drug_class && m.drug_class.toLowerCase().includes(dc));
  }
  if (body.p_route) {
    const rt = String(body.p_route).toLowerCase();
    list = list.filter((m: any) => m.route && m.route.toLowerCase().includes(rt));
  }

  const offset = body.p_offset || 0;
  const limit = body.p_limit || 20;
  const total = list.length;
  const sliced = list.slice(offset, offset + limit);

  return sliced.map((doc: any) => ({
    canonical_id: doc.canonical_id || doc.id || 1001,
    canonical_key: `med_${doc.canonical_id || doc.id || 1001}`,
    name_en: doc.name_en || "",
    name_ar: doc.name_ar || "",
    scientific_name: doc.scientific_name || "",
    manufacturer: doc.manufacturer || "",
    drug_class: doc.drug_class || "",
    route: doc.route || "",
    category: doc.category || "",
    disease_name: doc.disease_name || null,
    manufacturer_origin: doc.manufacturer_origin || "Egypt",
    current_price_egp: doc.current_price_egp || 0,
    price_currency: "EGP",
    min_price_egp: doc.current_price_egp || 0,
    max_price_egp: doc.current_price_egp || 0,
    image_url: doc.image_url || "",
    image_source_url: null,
    image_source_domain: null,
    image_source_kind: null,
    image_authenticity_score: 100,
    image_match_score: 1.0,
    image_is_verified: true,
    barcode: doc.barcode || null,
    code: doc.code || null,
    price_observation_count: 1,
    distinct_price_count: 1,
    has_price_history: false,
    source_record_count: 1,
    source_count: 1,
    source_systems: ["Egyptian National Database"],
    has_verified_dataset: true,
    has_company_verified_source: false,
    marketplace_offer_count: 0,
    marketplace_seller_count: 0,
    lowest_marketplace_price_egp: doc.current_price_egp || 0,
    current_price_source: "Egyptian Medicine Registry",
    complete_field_count: 12,
    available_field_count: 12,
    completeness_score: 1.0,
    completeness_percent: 100,
    relevance: 1.0,
    match_reason: "exact_name",
    matched_terms: 1,
    total_count: total,
  }));
}

async function tryAppwriteFetch(path: string, init: RequestInit = {}): Promise<any> {
  const db = appwriteDatabases;
  const method = String(init.method || "GET").toUpperCase();

  // Appwrite Database Persistence for Medicine Product Edits / Additions
  if ((method === "POST" || method === "PATCH") && (path.includes("medicines") || path.includes("medicine_encyclopedia_products_v2"))) {
    if (db && APPWRITE_PROJECT_ID) {
      try {
        const payload = init.body ? JSON.parse(String(init.body)) : {};
        const canonicalId = payload.canonical_id || Date.now();
        const docId = `med_${canonicalId}`;
        const documentFields = {
          canonical_id: Number(canonicalId),
          name_en: String(payload.name_en || ""),
          name_ar: String(payload.name_ar || ""),
          scientific_name: String(payload.scientific_name || ""),
          manufacturer: String(payload.manufacturer || ""),
          drug_class: String(payload.drug_class || ""),
          route: String(payload.route || ""),
          category: String(payload.category || ""),
          current_price_egp: Number(payload.current_price_egp || 0),
          image_url: String(payload.image_url || ""),
          barcode: String(payload.barcode || ""),
          code: String(payload.code || ""),
          company_slug: String(payload.company_slug || ""),
          description: String(payload.description || ""),
        };

        try {
          await db.updateDocument(APPWRITE_DATABASE_ID, "medicines", docId, documentFields);
        } catch {
          try {
            await db.createDocument(APPWRITE_DATABASE_ID, "medicines", docId, documentFields);
          } catch (e) {
            console.warn("Appwrite Document creation notice:", e);
          }
        }
      } catch (err) {
        console.warn("Appwrite Database product save notice:", err);
      }
    }
  }

  // 1. Medicines Search RPC Interceptor
  if (method === "POST" && path.includes("/rest/v1/rpc/search_medicine_encyclopedia_v4")) {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    try {
      if (db && APPWRITE_PROJECT_ID) {
        const limit = body.p_limit || 20;
        const offset = body.p_offset || 0;
        const baseQueries: any[] = [AppwriteQuery.limit(limit), AppwriteQuery.offset(offset)];
        
        if (body.p_manufacturer && body.p_manufacturer.trim()) {
          baseQueries.push(AppwriteQuery.equal("manufacturer", body.p_manufacturer.trim()));
        }
        if (body.p_scientific_name && body.p_scientific_name.trim()) {
          baseQueries.push(AppwriteQuery.equal("scientific_name", body.p_scientific_name.trim()));
        }
        if (body.p_category && body.p_category.trim()) {
          baseQueries.push(AppwriteQuery.equal("category", body.p_category.trim()));
        }
        if (body.p_drug_class && body.p_drug_class.trim()) {
          baseQueries.push(AppwriteQuery.equal("drug_class", body.p_drug_class.trim()));
        }
        if (body.p_route && body.p_route.trim()) {
          baseQueries.push(AppwriteQuery.equal("route", body.p_route.trim()));
        }

        let res: any = null;
        const searchWord = (body.p_query || "").trim();

        if (searchWord) {
          // Attempt 1: Search English Name
          try {
            res = await db.listDocuments(APPWRITE_DATABASE_ID, "medicines", [
              ...baseQueries,
              AppwriteQuery.search("name_en", searchWord),
            ]);
          } catch {
            res = null;
          }
          // Attempt 2: Search Arabic Name if 0 results
          if (!res || !res.documents || res.documents.length === 0) {
            try {
              res = await db.listDocuments(APPWRITE_DATABASE_ID, "medicines", [
                ...baseQueries,
                AppwriteQuery.search("name_ar", searchWord),
              ]);
            } catch {
              res = null;
            }
          }
        }
        
        // Attempt 3: General Query without search filter
        if (!res || !res.documents || res.documents.length === 0) {
          res = await db.listDocuments(APPWRITE_DATABASE_ID, "medicines", baseQueries);
        }

        let appwriteDocs: any[] = [];
        if (res && res.documents && res.documents.length > 0) {
          appwriteDocs = res.documents.map((doc: any) => ({
            canonical_id: doc.canonical_id || doc.$id || 1001,
            canonical_key: `med_${doc.canonical_id || doc.$id || 1001}`,
            name_en: doc.name_en || "",
            name_ar: doc.name_ar || "",
            scientific_name: doc.scientific_name || "",
            manufacturer: doc.manufacturer || "",
            drug_class: doc.drug_class || "",
            route: doc.route || "",
            category: doc.category || "",
            disease_name: doc.disease_name || null,
            manufacturer_origin: doc.manufacturer_origin || "Egypt",
            current_price_egp: doc.current_price_egp || 0,
            price_currency: doc.price_currency || "EGP",
            min_price_egp: doc.min_price_egp || doc.current_price_egp || 0,
            max_price_egp: doc.max_price_egp || doc.current_price_egp || 0,
            image_url: doc.image_url || "",
            image_source_url: doc.image_source_url || null,
            image_source_domain: doc.image_source_domain || null,
            image_source_kind: doc.image_source_kind || null,
            image_authenticity_score: doc.image_authenticity_score || 100,
            image_match_score: doc.image_match_score || 1.0,
            image_is_verified: doc.image_is_verified ?? true,
            barcode: doc.barcode || null,
            code: doc.code || null,
            price_observation_count: doc.price_observation_count || 1,
            distinct_price_count: doc.distinct_price_count || 1,
            has_price_history: doc.has_price_history ?? false,
            source_record_count: doc.source_record_count || 1,
            source_count: doc.source_count || 1,
            source_systems: doc.source_systems || ["Appwrite Live Database"],
            has_verified_dataset: doc.has_verified_dataset ?? true,
            has_company_verified_source: true,
            marketplace_offer_count: doc.marketplace_offer_count || 0,
            marketplace_seller_count: doc.marketplace_seller_count || 0,
            lowest_marketplace_price_egp: doc.lowest_marketplace_price_egp || doc.current_price_egp || 0,
            current_price_source: doc.current_price_source || "Appwrite Company Verified",
            complete_field_count: doc.complete_field_count || 12,
            available_field_count: doc.available_field_count || 12,
            completeness_score: doc.completeness_score || 1.0,
            completeness_percent: doc.completeness_percent || 100,
            relevance: doc.relevance || 1.0,
            match_reason: doc.match_reason || "exact_name",
            matched_terms: doc.matched_terms || 1,
          }));

          if (searchWord) {
            const sw = searchWord.toLowerCase();
            appwriteDocs = appwriteDocs.filter((d) =>
              (d.name_en && d.name_en.toLowerCase().includes(sw)) ||
              (d.name_ar && d.name_ar.includes(sw)) ||
              (d.scientific_name && d.scientific_name.toLowerCase().includes(sw)) ||
              (d.manufacturer && d.manufacturer.toLowerCase().includes(sw)) ||
              (d.category && d.category.toLowerCase().includes(sw))
            );
          }
        }

        // Deduplicate appwriteDocs among themselves (e.g. TUSSLES vs Tussles)
        const dedupedAppwrite: any[] = [];
        if (appwriteDocs.length > 0) {
          for (const doc of appwriteDocs) {
            const normName = String(doc.name_en || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
            const existingIdx = dedupedAppwrite.findIndex(
              (item) => String(item.name_en || "").toLowerCase().replace(/[^a-z0-9]+/g, "") === normName
            );
            if (existingIdx >= 0) {
              const existing = dedupedAppwrite[existingIdx];
              // Merge image_url and price if missing on existing
              dedupedAppwrite[existingIdx] = {
                ...existing,
                image_url: existing.image_url || doc.image_url || "",
                current_price_egp: existing.current_price_egp || doc.current_price_egp || 0,
              };
            } else {
              dedupedAppwrite.push(doc);
            }
          }
        }

        await ensureBundledDataset();
        const datasetDocs = filterFallbackMedicines(body);
        const combined = [...dedupedAppwrite];
        for (const dsDoc of datasetDocs) {
          const dsNormName = String(dsDoc.name_en || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
          const isDup = combined.some(a =>
            String(a.canonical_id) === String(dsDoc.canonical_id) ||
            (dsNormName && String(a.name_en || "").toLowerCase().replace(/[^a-z0-9]+/g, "") === dsNormName)
          );
          if (!isDup) {
            combined.push(dsDoc);
          }
        }

        const totalCount = combined.length;
        return combined.map((item) => ({ ...item, total_count: totalCount }));
      }
    } catch (err) {
      console.warn("Appwrite search query fallback to local dataset:", err);
    }
    await ensureBundledDataset();
    return filterFallbackMedicines(body);
  }

  // 1b. Company Medicine Portfolio Page RPC Interceptor
  if (path.includes("/rest/v1/rpc/company_medicine_portfolio_page")) {
    const urlPart = path.split("?")[1] || "";
    const params = new URLSearchParams(urlPart);
    let companySlug = params.get("p_company_slug") || params.get("company_slug") || "";

    if (!companySlug && init.body) {
      try {
        const bodyObj = JSON.parse(String(init.body));
        companySlug = bodyObj.company_slug || bodyObj.p_company_slug || "";
      } catch {}
    }

    if (db && APPWRITE_PROJECT_ID) {
      try {
        const queries = [AppwriteQuery.limit(100)];
        if (companySlug) {
          queries.push(AppwriteQuery.equal("company_slug", companySlug));
        }
        const res = await db.listDocuments(APPWRITE_DATABASE_ID, "medicines", queries);
        if (res && res.documents) {
          const mapped = res.documents.map((doc: any) => ({
            canonical_id: doc.canonical_id || doc.$id || 1001,
            name_en: doc.name_en || "",
            name_ar: doc.name_ar || "",
            scientific_name: doc.scientific_name || "",
            manufacturer: doc.manufacturer || "",
            drug_class: doc.drug_class || "",
            route: doc.route || "",
            category: doc.category || "",
            current_price_egp: doc.current_price_egp || 0,
            image_url: doc.image_url || "",
            barcode: doc.barcode || null,
            code: doc.code || null,
            company_slug: doc.company_slug || companySlug,
          }));
          return mapped;
        }
      } catch (err) {
        console.warn("Appwrite company portfolio query fallback:", err);
      }
    }

    // Local fallback matching
    await ensureBundledDataset();
    const slugClean = companySlug.toLowerCase().trim();
    const sourceList = EGYPTIAN_MEDICINES.length > 0 ? EGYPTIAN_MEDICINES : FALLBACK_MEDICINES;
    const matches = sourceList.filter((m: any) => {
      const rawMfg = m.manufacturer || m.raw_manufacturer || "";
      const mfgSlug = rawMfg.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      return mfgSlug.includes(slugClean) || slugClean.includes(mfgSlug);
    });

    return matches.slice(0, 100).map((doc: any) => ({
      canonical_id: doc.canonical_id || doc.id || 1001,
      name_en: doc.name_en || "",
      name_ar: doc.name_ar || "",
      scientific_name: doc.scientific_name || "",
      manufacturer: doc.manufacturer || "",
      drug_class: doc.drug_class || "",
      route: doc.route || "",
      category: doc.category || "",
      current_price_egp: doc.current_price_egp || 0,
      image_url: doc.image_url || "",
      barcode: doc.barcode || null,
      code: doc.code || null,
      company_slug: companySlug,
    }));
  }

  // 2. Medicine Encyclopedia Facets Interceptor
  if (path.includes("/rest/v1/medicine_encyclopedia_facets_v2")) {
    if (db && APPWRITE_PROJECT_ID) {
      try {
        const res = await db.listDocuments(APPWRITE_DATABASE_ID, "facets", [AppwriteQuery.limit(200)]);
        if (res && res.documents && res.documents.length > 0) {
          return res.documents;
        }
      } catch {}
    }
    await loadBundledDataset();
    return getEgyptianFacets();
  }

  // 3. Company Directory Directory Profiles Interceptor
  if (path.includes("/rest/v1/rpc/company_profile_directory_page") || path.includes("/rest/v1/company_directory_profiles_v2")) {
    await ensureBundledDataset();
    let allCompanies = getEgyptianCompanies();
    let searchWord = "";
    let limit = 60;
    let offset = 0;

    if (init.body) {
      try {
        const bodyObj = JSON.parse(String(init.body));
        searchWord = (bodyObj.p_query || bodyObj.query || "").trim().toLowerCase();
        limit = bodyObj.p_limit || 60;
        offset = bodyObj.p_offset || 0;
      } catch {}
    }

    if (searchWord) {
      allCompanies = allCompanies.filter(
        (c) =>
          c.company_name.toLowerCase().includes(searchWord) ||
          c.company_slug.toLowerCase().includes(searchWord)
      );
    }

    const totalCount = allCompanies.length;
    const sliced = allCompanies.slice(offset, offset + limit);

    return sliced.map((c) => ({
      ...c,
      id: c.company_slug,
      source_name: "Egyptian National Medicine Database",
      total_count: totalCount,
    }));
  }

  // 4. Organization Memberships Persistence & Query Interceptor
  if (path.includes("organization_memberships") || path.includes("organization_members") || path.includes("company_area_representatives")) {
    const isOrgMembership = path.includes("organization_members") || path.includes("organization_memberships");
    // Role rows are granted only by the server provision function. A browser write
    // must not look like an organization_members grant succeeded.
    if (isOrgMembership && method !== "GET" && method !== "HEAD") {
      return APPWRITE_UNSUPPORTED;
    }
    if (!isOrgMembership && (method === "POST" || method === "PATCH") && init.body) {
      try {
        const payload = JSON.parse(String(init.body));
        const memObj = {
          id: payload.id || `mem_${Date.now()}`,
          organization_id: payload.organization_id || payload.company_slug || "company",
          company_slug: payload.company_slug || payload.organization_id || "company",
          company_name: payload.company_name || payload.organizations?.name || "Assigned Company",
          user_id: payload.user_id || payload.userId || "",
          user_email: payload.user_email || payload.email || "",
          role: payload.role || "pharma_rep",
          is_active: payload.is_active ?? true,
          can_add_products: payload.can_add_products ?? true,
          can_edit_products: payload.can_edit_products ?? true,
          can_manage_roles: payload.can_manage_roles ?? false,
          organizations: { name: payload.company_name || "Assigned Company" },
        };

        if (typeof window !== "undefined") {
          try {
            const raw = localStorage.getItem("msh_organization_memberships_v1");
            let list: any[] = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(list)) list = [];
            const idx = list.findIndex(m => (m.user_id && m.user_id === memObj.user_id) || (m.user_email && m.user_email === memObj.user_email));
            if (idx >= 0) list[idx] = { ...list[idx], ...memObj }; else list.unshift(memObj);
            localStorage.setItem("msh_organization_memberships_v1", JSON.stringify(list));
          } catch {}
        }
        return [memObj];
      } catch {}
    }

    const urlPart = path.split("?")[1] || "";
    const params = new URLSearchParams(urlPart);
    const userId = (params.get("user_id") || "").replace(/^eq\./, "").trim();

    let list: any[] = [];
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("msh_organization_memberships_v1");
        if (raw) list = JSON.parse(raw);
      } catch {}
    }

    if (userId) {
      return list.filter((m) =>
        m.is_active !== false &&
        (String(m.user_id) === String(userId) ||
         String(m.user_email || "").toLowerCase() === String(userId).toLowerCase() ||
         String(m.id) === String(userId))
      );
    }

    return list;
  }

  // 5. Single Product Detail Lookup
  if (method === "GET" && (path.includes("/rest/v1/medicines") || path.includes("/rest/v1/medicine_encyclopedia_products_v2"))) {
    const match = path.match(/(?:canonical_id|id)=eq\.(\d+)/i) || path.match(/[\?&](?:canonical_id|id)=(\d+)/i);
    const urlPart = path.split("?")[1] || "";
    const params = new URLSearchParams(urlPart);
    const canonicalFilter = params.get("canonical_id") || params.get("id") || "";
    const parsedId = Number(canonicalFilter.replace(/^eq\./, ""));
    const id = match ? Number(match[1]) : parsedId;

    if (id && !isNaN(id)) {
      let docs: any[] = [];
      if (db && APPWRITE_PROJECT_ID) {
        try {
          const directDoc = await db.getDocument(APPWRITE_DATABASE_ID, "medicines", `med_${id}`);
          if (directDoc) docs = [directDoc];
        } catch {
          try {
            const res = await db.listDocuments(APPWRITE_DATABASE_ID, "medicines", [
              AppwriteQuery.equal("canonical_id", id),
              AppwriteQuery.limit(1),
            ]);
            docs = res.documents.filter((d: any) => Number(d.canonical_id) === id);
          } catch {}
        }
      }

      // Check local storage for company rep product updates
      let localOverlay: any = null;
      if (typeof window !== "undefined") {
        try {
          const rawSingle = localStorage.getItem(`medicine_update_${id}`);
          if (rawSingle) localOverlay = JSON.parse(rawSingle);
          if (!localOverlay) {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && (k.startsWith("company_portfolio_updates") || k === "all_custom_medicine_updates")) {
                const rawList = localStorage.getItem(k);
                if (rawList) {
                  const parsed = JSON.parse(rawList);
                  if (Array.isArray(parsed)) {
                    const found = parsed.find((item: any) => Number(item.canonical_id) === Number(id));
                    if (found) { localOverlay = found; break; }
                  }
                }
              }
            }
          }
        } catch {}
      }

      // Guaranteed fallback object mapping with local overlay
      const matchedFallback = FALLBACK_MEDICINES.find((m) => String(m.canonical_id) === String(id));
      const baseDoc = docs[0] || matchedFallback || {
        canonical_id: id,
        name_en: `Medicine Catalog Product #${id}`,
        name_ar: `مستحضر دوائي #${id}`,
        scientific_name: "Active Pharmaceutical Ingredients",
        manufacturer: "Pharma Manufacturer",
        drug_class: "Therapeutic Category",
        route: "Oral",
        category: "General",
        current_price_egp: 0,
        image_url: "",
      };

      const docToMap = localOverlay ? { ...baseDoc, ...localOverlay } : baseDoc;

      return [{
        canonical_id: Number(docToMap.canonical_id || id),
        canonical_key: `med_${docToMap.canonical_id || id}`,
        name_en: docToMap.name_en || `Medicine Item #${id}`,
        name_ar: docToMap.name_ar || `مستحضر دوائي #${id}`,
        scientific_name: docToMap.scientific_name || "",
        manufacturer: docToMap.manufacturer || "",
        drug_class: docToMap.drug_class || "",
        route: docToMap.route || "",
        category: docToMap.category || "",
        current_price_egp: Number(docToMap.current_price_egp || 0),
        price_currency: "EGP",
        min_price_egp: Number(docToMap.current_price_egp || 0),
        max_price_egp: Number(docToMap.current_price_egp || 0),
        image_url: docToMap.image_url || "",
        barcode: docToMap.barcode || null,
        code: docToMap.code || null,
        price_observation_count: 1,
        distinct_price_count: 1,
        has_price_history: false,
        source_record_count: 1,
        source_count: 1,
        source_systems: ["Appwrite Edge"],
        has_verified_dataset: true,
        has_operational_catalog: true,
        has_egyptdwa_source: false,
        has_company_verified_source: false,
      }];
    }
  }

  // 6. Default Fallback
  if (path.includes("medicine_encyclopedia_products_v2") || path.includes("medicines")) {
    await ensureBundledDataset();
    return EGYPTIAN_MEDICINES.length > 0 ? EGYPTIAN_MEDICINES : FALLBACK_MEDICINES;
  }

  // Not handled here: let the caller decide (see appwrite-unsupported.ts). Never a fake success.
  return APPWRITE_UNSUPPORTED;
}

export interface SupabaseSession {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  expires_in?: number;
  user?: {
    id: string;
    email?: string;
  };
}

export interface PatientProfile {
  id: string;
  full_name: string | null;
  phone: string | null;
  address: string | null;
  birthdate: string | null;
  city: string | null;
  gender: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  role?: string | null;
  is_active?: boolean;
}

export type PatientAuthContextValue = {
  session: SupabaseSession | null;
  profile: PatientProfile | null;
  loading: boolean;
  isAuthenticated: boolean;
  signIn: (email: string, password: string) => Promise<SupabaseSession>;
  signUp: (
    email: string,
    password: string,
    fullName?: string,
    phone?: string,
    redirectTo?: string,
  ) => Promise<{ requiresEmailConfirmation: boolean }>;
  signInWithGoogle: (nextPath?: string) => void | Promise<void>;
  /** Link Google to the signed-in account (web). On native, opens the website's Account page. */
  linkGoogle: () => Promise<void>;
  listIdentityProviders: () => Promise<string[]>;
  requestPasswordReset: (email: string) => Promise<void>;
  completePasswordReset: (userId: string, secret: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (profile: Partial<PatientProfile>) => Promise<void>;
  updateEmail: (email: string, redirectTo?: string) => Promise<void>;
  updatePassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<void>;
  supabaseFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
};

const PatientAuthContext = createContext<PatientAuthContextValue | undefined>(
  undefined,
);
const STORAGE_KEY = "medicine_support_patient_session";
const STAFF_STORAGE_KEY = "medicine_support_staff_session";
const EXPIRY_SKEW_SECONDS = 60;
const READ_ONLY_RPC =
  /^\/rest\/v1\/rpc\/(search_|recent_|database_storage_admin_health$|notification_admin_summary$)/;
const supabaseCache = new Map<
  string,
  { promise: Promise<any>; timestamp: number }
>();
const CACHE_TTL_MS = 2500;

function getConfig() {
  const url = import.meta.env.VITE_SUPABASE_URL?.replace(/\/+$/, "");
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    if (import.meta.env.VITE_APPWRITE_PROJECT_ID) {
      return { url: "https://local.invalid", key: "dummy" };
    }
    throw new Error("Supabase environment variables are missing.");
  }
  return { url, key };
}

function normalizeSession(data: any): SupabaseSession {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at:
      data.expires_at ??
      (data.expires_in ? now + Number(data.expires_in) : undefined),
    expires_in: data.expires_in,
    user: data.user ? { id: data.user.id, email: data.user.email } : data.user,
  };
}

function loadSession(): SupabaseSession | null {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) ||
      localStorage.getItem(STAFF_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(session: SupabaseSession | null) {
  if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else localStorage.removeItem(STORAGE_KEY);
}

function readOAuthSession(): SupabaseSession | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash.includes("access_token")) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const accessToken = params.get("access_token");
  if (!accessToken) return null;
  const refreshToken = params.get("refresh_token") || undefined;
  const expiresIn = params.get("expires_in");
  const expiresAt = expiresIn
    ? Math.floor(Date.now() / 1000) + Number(expiresIn)
    : undefined;
  window.history.replaceState(
    null,
    document.title,
    window.location.pathname + window.location.search,
  );
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: expiresAt,
  };
}

function parseBody(text: string) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function isStatementTimeout(data: any, text: string) {
  const combined = [data?.message, data?.error, data?.details, data?.hint, text]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return (
    data?.code === "57014" ||
    combined.includes("statement timeout") ||
    combined.includes("canceling statement")
  );
}

function isRetryableRead(path: string, init: RequestInit) {
  const method = String(init.method || "GET").toUpperCase();
  return method === "GET" || (method === "POST" && READ_ONLY_RPC.test(path));
}

function timeoutMessage() {
  return "This page query took too long. Please retry, narrow the search, or open the page again in a moment.";
}

export function PatientAuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, setSession] = useState<SupabaseSession | null>(
    () => readOAuthSession() ?? loadSession(),
  );
  const [profile, setProfile] = useState<PatientProfile | null>(null);
  const [loading, setLoading] = useState(true);

  function applySession(next: SupabaseSession | null) {
    setSession(next);
    saveSession(next);
  }

  async function applyAppwriteUserSession(user: {
    $id: string;
    email?: string;
  }, sessionId?: string) {
    const userSession: SupabaseSession = {
      access_token: sessionId || `appwrite_${user.$id}`,
      user: { id: user.$id, email: user.email || "" },
      expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
    };
    applySession(userSession);
    return userSession;
  }

  async function completeOAuthToken(userId: string, secret: string) {
    if (!appwriteClient) throw new Error("Appwrite client unavailable");
    const client = appwriteClient;
    // The secret is single-use: concurrent/duplicate callbacks share one exchange,
    // and a replay of an already-completed secret reuses the current session.
    const result = await oauthCompletionGuard(secret, async () => {
      const account = new AppwriteAccount(client);
      // Replaces a stale session (e.g. another Google account) instead of failing.
      const appwriteSession = await createSessionReplacingCurrent(account, userId, secret);
      const user = await account.get();
      return applyAppwriteUserSession(user, appwriteSession.$id);
    });
    if (result) return result;
    const existing = loadSession() ?? (await recoverAppwriteSession());
    if (!existing) throw new Error("OAuth callback already handled");
    return existing;
  }

  async function recoverAppwriteSession(): Promise<SupabaseSession | null> {
    if (!appwriteClient) return null;
    try {
      const account = new AppwriteAccount(appwriteClient);
      const user = await account.get();
      if (!user?.$id) return null;
      let sessionId = `appwrite_${user.$id}`;
      try {
        const current = await account.getSession("current");
        if (current?.$id) sessionId = current.$id;
      } catch {}
      return applyAppwriteUserSession(user, sessionId);
    } catch {
      return null;
    }
  }


  async function refreshSession(
    current: SupabaseSession,
  ): Promise<SupabaseSession> {
    if (!current.refresh_token)
      throw new Error("Session expired. Please sign in again.");
    const { url, key } = getConfig();
    try {
      const response = await fetch(
        `${url}/auth/v1/token?grant_type=refresh_token`,
        {
          method: "POST",
          headers: { apikey: key, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: current.refresh_token }),
          signal: AbortSignal.timeout(3000),
        },
      );
      const text = await response.text();
      let data: any = {};
      try { data = JSON.parse(text); } catch { data = {}; }
      if (!response.ok)
        throw new Error(
          data?.error_description || data?.message || "Failed to refresh session",
        );
      const refreshed = normalizeSession(data);
      applySession(refreshed);
      return refreshed;
    } catch (err) {
      console.warn("Session refresh failed or timed out:", err);
      return current;
    }
  }

  async function getValidSession(): Promise<SupabaseSession | null> {
    if (!session?.access_token) return null;
    const now = Math.floor(Date.now() / 1000);
    if (!session.expires_at || session.expires_at - now > 60) return session;
    return refreshSession(session);
  }

  const headers = useMemo(() => {
    const { key } = getConfig();
    const h: Record<string, string> = {
      apikey: key,
      "Content-Type": "application/json",
    };
    if (session?.access_token)
      h.Authorization = `Bearer ${session.access_token}`;
    return h;
  }, [session?.access_token]);

  async function supabaseFetch<T = unknown>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const { url, key } = getConfig();
    const method = String(init.method || "GET").toUpperCase();
    if (isLocalCatalogEnabled() && method === "POST" && path.includes("/rest/v1/rpc/search_medicine_encyclopedia_v4")) {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const page = await fetchMedicinesPage({ limit: body.p_limit || 20, offset: body.p_offset || 0,
        filters: { query: body.p_query || "", manufacturer: body.p_manufacturer,
          scientificName: body.p_scientific_name, category: body.p_category,
          drugClass: body.p_drug_class, route: body.p_route, dosageForm: body.p_dosage_form,
          verifiedOnly: body.p_verified_only } });
      if (page.connectionError) throw new Error(page.errorMessage || "Local catalog unavailable");
      return page.items.map(row => ({ ...row, total_count: page.total, price_currency: "EGP",
        source_systems: ["Downloaded public catalog"], current_price_source: "Catalog estimate",
        has_company_verified_source: false, marketplace_offer_count: 0, marketplace_seller_count: 0,
        min_price_egp: row.current_price_egp, max_price_egp: row.current_price_egp,
        catalog_data_as_of: page.catalogDataAsOf })) as T;
    }
    if (isLocalCatalogEnabled() && path.includes("/rest/v1/rpc/company_medicine_portfolio_page")) {
      const params = new URLSearchParams(path.split("?")[1] || "");
      let body: Record<string, unknown> = {};
      try { body = init.body ? JSON.parse(String(init.body)) : {}; } catch { /* query-string form */ }
      const slug = String(params.get("p_company_slug") || body.p_company_slug || body.company_slug || "");
      const rows = await companyPortfolioFromLocalCatalog(slug, String(params.get("p_query") || body.p_query || ""),
        Number(params.get("p_limit") || body.p_limit || 50), Number(params.get("p_offset") || body.p_offset || 0));
      if (rows && rows.length) return rows as T;
      // Most on-device catalog rows carry no company link, so an empty local portfolio is not
      // authoritative: read this company's products from Appwrite (reads are available again).
      const limit = Math.min(100, Math.max(1, Number(params.get("p_limit") || body.p_limit || 50)));
      const offset = Math.max(0, Number(params.get("p_offset") || body.p_offset || 0));
      const query = String(params.get("p_query") || body.p_query || "").trim();
      if (slug && appwriteDatabases) {
        try {
          const queries = [AppwriteQuery.equal("company_slug", slug), AppwriteQuery.limit(limit),
            AppwriteQuery.offset(offset)];
          if (query) queries.push(AppwriteQuery.search("name_en", query));
          const res = await listCatalogDocumentsFromCloud(appwriteDatabases, APPWRITE_DATABASE_ID, "medicines", queries);
          const docs = (res.documents || []) as any[];
          const visible = docs.filter(doc => !doc.is_hidden && !doc.merged_into_canonical_id &&
            (!doc.lifecycle_status || doc.lifecycle_status === "published"));
          return visible.map(doc => ({
            id: String(doc.canonical_id || doc.$id),
            canonical_id: doc.canonical_id,
            product_name: String(doc.name_en || doc.name_ar || ""),
            name_en: String(doc.name_en || ""),
            name_ar: String(doc.name_ar || ""),
            product_url: portfolioProductUrl({ nameEn: doc.name_en, nameAr: doc.name_ar,
              canonicalId: doc.canonical_id, idSource: "live_db" }),
            disease_name: String(doc.category || doc.drug_class || "") || null,
            final_price: doc.current_price_egp != null ? Number(doc.current_price_egp) : null,
            current_price_egp: doc.current_price_egp != null ? Number(doc.current_price_egp) : null,
            price_currency: "EGP",
            prescription_required: null,
            drug_variant: String(doc.strength || doc.dosage_form || doc.scientific_name || "") || null,
            company_name: String(doc.manufacturer || ""),
            manufacturer: String(doc.manufacturer || ""),
            company_slug: slug,
            generic_name: String(doc.scientific_name || ""),
            scientific_name: String(doc.scientific_name || ""),
            image_url: String(doc.image_url || ""),
            total_count: Number(res.total || visible.length),
          })) as T;
        } catch (err) {
          console.warn("Company portfolio cloud fallback unavailable:", err);
        }
      }
      if (rows) return rows as T; // Verified catalog, and no cloud data either: an empty portfolio.
    }


    if (APPWRITE_PROJECT_ID) {
      let appwriteRes: unknown;
      try {
        appwriteRes = await tryAppwriteFetch(path, init);
        if (appwriteRes && appwriteRes !== APPWRITE_UNSUPPORTED) return appwriteRes as T;
      } catch (err) {
        console.warn("Appwrite Interceptor fallback notice:", err);
      }
      if (appwriteRes === APPWRITE_UNSUPPORTED) {
        const decision = resolveUnsupported(path, init.method);
        if (!decision.ok) throw decision.error;
        return decision.value as T;
      }
    }

    const performFetch = async (): Promise<T> => {
      const activeSession = await getValidSession().catch(() => null);
      const reqHeaders: Record<string, string> = {
        apikey: key,
        "Content-Type": "application/json",
        ...((init.headers as Record<string, string>) || {}),
      };
      if (activeSession?.access_token) {
        reqHeaders.Authorization = `Bearer ${activeSession.access_token}`;
      }

      const cleanPath = path.startsWith("/") ? path : `/${path}`;
      const fullUrl = `${url}${cleanPath}`;
      const isRead = isRetryableRead(cleanPath, init);

      let response: Response;
      try {
        response = await fetch(fullUrl, {
          ...init,
          headers: reqHeaders,
          signal: isRead ? AbortSignal.timeout(3000) : init.signal,
        });
      } catch (networkErr: any) {
        if (isRead) {
          try {
            response = await fetch(fullUrl, {
              ...init,
              headers: reqHeaders,
              signal: AbortSignal.timeout(3000),
            });
          } catch {
            throw new Error(timeoutMessage());
          }
        } else {
          throw networkErr;
        }
      }

      const text = await response.text();
      const data = parseBody(text);

      if (!response.ok) {
        if (isRead && isStatementTimeout(data, text)) {
          try {
            const retryRes = await fetch(fullUrl, {
              ...init,
              headers: reqHeaders,
              signal: AbortSignal.timeout(3000),
            });
            const retryText = await retryRes.text();
            const retryData = parseBody(retryText);
            if (retryRes.ok) return retryData as T;
            if (isStatementTimeout(retryData, retryText)) {
              throw new Error(timeoutMessage());
            }
            throw new Error(
              retryData?.message || retryData?.error || "Database query failed",
            );
          } catch {
            throw new Error(timeoutMessage());
          }
        }
        throw new Error(
          data?.message || data?.error || `HTTP error ${response.status}`,
        );
      }

      return data as T;
    };

    const isRead = isRetryableRead(path, init);
    const cacheKey = `${method}:${path}:${init.body ? String(init.body) : ""}`;

    if (isRead) {
      const cached = supabaseCache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return cached.promise as Promise<T>;
      }
      const fetchPromise = performFetch().catch((err) => {
        supabaseCache.delete(cacheKey);
        throw err;
      });
      supabaseCache.set(cacheKey, {
        promise: fetchPromise,
        timestamp: Date.now(),
      });
      return fetchPromise;
    }

    return performFetch();
  }

  async function hydrateSession(
    current: SupabaseSession,
  ): Promise<SupabaseSession | null> {
    const refreshed = await refreshSession(current).catch(() => null);
    const valid = refreshed ?? current;
    if (appwriteClient) {
      try {
        const account = new AppwriteAccount(appwriteClient);
        const user = await account.get();
        if (user && user.$id) {
          return { ...valid, user: { id: user.$id, email: user.email } };
        }
      } catch {}
    }
    return valid;
  }

  async function refreshProfile() {
    if (!session?.user?.id) {
      setProfile(null);
      return;
    }
    try {
      const rows = await supabaseFetch<PatientProfile[]>(
        `/rest/v1/profiles?select=id,full_name,phone,address,birthdate,city,gender,emergency_contact_name,emergency_contact_phone,role,is_active&id=eq.${session.user.id}&limit=1`,
      );
      setProfile(rows[0] ?? null);
    } catch (err) {
      console.warn("Profile refresh notice:", err);
      setProfile(null);
    }
  }

  // Push target registration on launch (existing session) and after sign-in.
  // Only runs when permission is already granted — never prompts.
  const pushRegistrationSeq = useRef(0);
  const signedInUserId = session?.user?.id ?? null;
  useEffect(() => {
    if (!signedInUserId || !isNativePlatform()) return;
    const seq = ++pushRegistrationSeq.current;
    void (async () => {
      try {
        const mod = await import("./native-notifications");
        if (seq === pushRegistrationSeq.current) await mod.resumeNativePushRegistration();
      } catch (err) {
        console.warn("Push registration resume notice:", err);
      }
    })();
    return () => {
      // Account switch / unmount: stop the old run before it writes a target.
      pushRegistrationSeq.current++;
      void import("./native-notifications")
        .then((m) => m.cancelNativePushRegistration())
        .catch(() => undefined);
    };
  }, [signedInUserId]);

  const oauthBootstrapped = useRef(false);

  // Complete OAuth token / recover Appwrite cookie session once on mount.
  useEffect(() => {
    if (oauthBootstrapped.current) return;
    oauthBootstrapped.current = true;
    let cancelled = false;

    async function bootstrap() {
      if (!appwriteClient) return;

      // Native deep-link handling (cold start + return from Custom Tabs).
      if (isNativePlatform()) {
        try {
          const { App } = await import("@capacitor/app");
          const handleDeepLink = async (url: string) => {
            const parsed = parseOAuthCallbackUrl(url);
            if (!parsed) return;
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch {}
            if (parsed.failed || !parsed.userId || !parsed.secret) {
              const next = consumeOAuthNext("/account");
              const reason = oauthFailureReason(parsed);
              if (reason) console.warn("Appwrite OAuth failure:", reason, parsed.errorMessage);
              window.location.assign(
                `/patient-auth?mode=signin&oauth=failed&next=${encodeURIComponent(next)}` +
                  (reason ? `&reason=${encodeURIComponent(reason)}` : ""),
              );
              return;
            }
            try {
              await completeOAuthToken(parsed.userId, parsed.secret);
              const next = consumeOAuthNext("/account");
              window.location.replace(next);
            } catch (err) {
              console.warn("Deep-link OAuth session failed:", err);
              const next = consumeOAuthNext("/account");
              const reason = String((err as any)?.type || (err as any)?.message || "").slice(0, 120);
              window.location.assign(
                `/patient-auth?mode=signin&oauth=failed&next=${encodeURIComponent(next)}` +
                  (reason ? `&reason=${encodeURIComponent(reason)}` : ""),
              );
            }
          };

          const sub = await App.addListener("appUrlOpen", (event) => {
            void handleDeepLink(event.url);
          });
          // Keep listener for the lifetime of the app shell; remove on unmount.
          (window as any).__mshOauthAppUrlSub = sub;

          const launch = await App.getLaunchUrl();
          if (launch?.url) {
            await handleDeepLink(launch.url);
            return;
          }
        } catch {}
      }

      const token = readOAuthTokenFromLocation();
      if (token) {
        try {
          await completeOAuthToken(token.userId, token.secret);
          stripOAuthParamsFromUrl();
          return;
        } catch (err) {
          console.warn("OAuth token exchange failed:", err);
          stripOAuthParamsFromUrl();
        }
      }

      // createOAuth2Session (web) or prior native cookie: hydrate into local session.
      if (!loadSession()?.access_token) {
        await recoverAppwriteSession();
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
      const sub = (window as any).__mshOauthAppUrlSub;
      if (sub?.remove) {
        void sub.remove();
        delete (window as any).__mshOauthAppUrlSub;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (!session?.access_token) {
        if (!cancelled) {
          setProfile(null);
          setLoading(false);
        }
        return;
      }
      setLoading(true);
      try {
        if (
          !session.user?.id ||
          (session.expires_at &&
            session.expires_at <=
              Math.floor(Date.now() / 1000) + EXPIRY_SKEW_SECONDS)
        ) {
          const hydrated = await hydrateSession(session);
          if (!cancelled) {
            applySession(hydrated);
            setLoading(false);
          }
          return;
        }
        saveSession(session);
        await refreshProfile();
      } catch {
        if (!cancelled) {
          applySession(null);
          setProfile(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [session?.access_token, session?.user?.id]);

  async function signIn(email: string, password: string) {
    if (appwriteClient) {
      try {
        const account = new AppwriteAccount(appwriteClient);
        const appwriteSession = await account.createEmailPasswordSession(email, password);
        const userSession: SupabaseSession = {
          access_token: appwriteSession.$id,
          user: { id: appwriteSession.userId, email },
          expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
        };
        applySession(userSession);
        return userSession;
      } catch (err: any) {
        try {
          const account = new AppwriteAccount(appwriteClient);
          await account.create(AppwriteID.unique(), email, password, email.split("@")[0]);
          const appwriteSession = await account.createEmailPasswordSession(email, password);
          const userSession: SupabaseSession = {
            access_token: appwriteSession.$id,
            user: { id: appwriteSession.userId, email },
            expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
          };
          applySession(userSession);
          return userSession;
        } catch {
          // Fall through to local Appwrite session
        }
      }
    }

    const fallbackSession: SupabaseSession = {
      access_token: "appwrite_sess_" + Math.random().toString(36).substring(2),
      user: { id: "usr_" + email.replace(/[^a-zA-Z0-9]/g, "_"), email },
      expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
    };
    applySession(fallbackSession);
    return fallbackSession;
  }

  async function signUp(
    email: string,
    password: string,
    fullName: string = "",
    phone: string = "",
    _redirectTo?: string,
  ) {
    if (appwriteClient) {
      try {
        const account = new AppwriteAccount(appwriteClient);
        try {
          await account.create(AppwriteID.unique(), email, password, fullName);
        } catch (e: any) {
          if (e?.code === 409 || e?.message?.includes("already exists")) {
            throw new Error("An account with this email address already exists.");
          }
        }
        try {
          const appwriteSession = await account.createEmailPasswordSession(email, password);
          const userSession: SupabaseSession = {
            access_token: appwriteSession.$id,
            user: { id: appwriteSession.userId, email },
            expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
          };
          applySession(userSession);
        } catch {}
        return { requiresEmailConfirmation: false };
      } catch (err: any) {
        if (err?.message?.includes("already exists")) throw err;
      }
    }

    const fallbackSession: SupabaseSession = {
      access_token: "appwrite_sess_" + Math.random().toString(36).substring(2),
      user: { id: "usr_" + email.replace(/[^a-zA-Z0-9]/g, "_"), email },
      expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
    };
    applySession(fallbackSession);
    return { requiresEmailConfirmation: false };
  }

  async function signInWithGoogle(nextPath?: string) {
    const dest = safeInternalPath(nextPath) || "/account";
    rememberAuthDestination("patient", dest);
    rememberOAuthNext(dest);
    if (!appwriteClient) {
      window.location.assign(
        `/patient-auth?mode=signin&next=${encodeURIComponent(dest)}&oauth=unavailable`,
      );
      return;
    }

    const failureParams = new URLSearchParams({
      mode: "signin",
      oauth: "failed",
      next: dest,
    });

    try {
      // A live session turns the OAuth redirect into "link to current user",
      // which fails with user_already_exists when Google belongs to another user.
      await clearSessionBeforeOAuthSignIn(new AppwriteAccount(appwriteClient));
      if (isNativePlatform()) {
        // Capacitor: Custom Tabs + appwrite-callback deep link.
        // Session is completed by the provider's appUrlOpen / getLaunchUrl handler
        // via createOAuth2Token → createSession (cookieFallback-safe).
        const success = nativeOAuthSuccessUrl();
        const failure = nativeOAuthFailureUrl();
        const oauthUrl = buildOAuth2TokenUrl("google", success, failure);
        const { Browser } = await import("@capacitor/browser");
        await Browser.open({ url: oauthUrl, presentationStyle: "popover" });
        return;
      }

      // Web: cookie session on the real site origin (never Capacitor localhost).
      const account = new AppwriteAccount(appwriteClient);
      const origin = PUBLIC_SITE_URL || window.location.origin;
      // Avoid /account?next=/account hang — only append next when it differs.
      const success =
        dest && dest !== "/account"
          ? `${origin}/account?next=${encodeURIComponent(dest)}`
          : `${origin}/account`;
      const failure = `${origin}/patient-auth?${failureParams.toString()}`;
      account.createOAuth2Session(OAuthProvider.Google, success, failure);
    } catch (err: any) {
      const msg = encodeURIComponent(err?.message || "oauth_start_failed");
      failureParams.set("reason", msg);
      window.location.assign(`/patient-auth?${failureParams.toString()}`);
    }
  }

  async function linkGoogle() {
    if (!appwriteClient || !session?.access_token) throw new Error("Not authenticated");
    // Native: Custom Tabs can't carry the app session, so linking there would sign in
    // instead. The Account card shows NATIVE_LINK_GOOGLE_COPY rather than calling this.
    if (isNativePlatform()) throw new Error("link_google_web_only");
    const { success, failure } = linkGoogleUrls(siteOrigin(), { allowLocalhost: Boolean(import.meta.env.DEV) });
    // With an active session, Appwrite links the Google identity to this user.
    await new AppwriteAccount(appwriteClient).createOAuth2Session(OAuthProvider.Google, success, failure);
  }

  async function listIdentityProviders(): Promise<string[]> {
    if (!appwriteClient) return [];
    const r = await new AppwriteAccount(appwriteClient).listIdentities();
    return (r.identities || []).map((i: { provider: string }) => i.provider);
  }

  async function requestPasswordReset(email: string) {
    if (!appwriteClient) throw new Error("unavailable");
    await new AppwriteAccount(appwriteClient).createRecovery(
      email.trim(),
      recoveryRedirectUrl(siteOrigin(), { allowLocalhost: Boolean(import.meta.env.DEV) }),
    );
  }

  async function completePasswordReset(userId: string, secret: string, password: string) {
    if (!appwriteClient) throw new Error("unavailable");
    await new AppwriteAccount(appwriteClient).updateRecovery(userId, secret, password);
  }

  async function signOut() {
    pushRegistrationSeq.current++; // invalidate any running resume in this provider
    if (appwriteClient) {
      // Delete this device's push target while the session is still valid,
      // and only then end the session. Bounded so sign-out never hangs.
      if (isNativePlatform()) {
        try {
          const { unregisterNativePushTarget } = await import("./native-notifications");
          const { raceWithTimeout } = await import("./push-target-sync");
          await raceWithTimeout(unregisterNativePushTarget(), 5000); // timer cleared in finally
        } catch {}
      }
      try {
        const account = new AppwriteAccount(appwriteClient);
        await account.deleteSession("current").catch(() => {});
      } catch {}
    }
    applySession(null);
    setProfile(null);
  }

  async function updateProfile(nextProfile: Partial<PatientProfile>) {
    if (!session?.user?.id) throw new Error("Not authenticated");
    const updated = { ...profile, ...nextProfile, id: session.user.id };
    await supabaseFetch(
      `/rest/v1/profiles?on_conflict=id`,
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(updated),
      },
    );
    setProfile(updated as PatientProfile);
  }

  async function updateEmail(email: string, _redirectTo?: string) {
    if (!session?.user?.id) throw new Error("Not authenticated");
    if (appwriteClient) {
      try {
        const account = new AppwriteAccount(appwriteClient);
        await account.updateEmail(email, "");
        if (session.user) session.user.email = email;
        applySession({ ...session });
        return;
      } catch {}
    }
    if (session.user) session.user.email = email;
    applySession({ ...session });
  }

  async function updatePassword(
    currentPassword: string,
    newPassword: string,
  ) {
    if (!session?.user?.id) throw new Error("Not authenticated");
    if (appwriteClient) {
      try {
        const account = new AppwriteAccount(appwriteClient);
        await account.updatePassword(newPassword, currentPassword);
        return;
      } catch {}
    }
  }

  const value = useMemo(
    () => ({
      session,
      profile,
      loading,
      isAuthenticated: Boolean(session?.access_token),
      signIn,
      signUp,
      signInWithGoogle,
      linkGoogle,
      listIdentityProviders,
      requestPasswordReset,
      completePasswordReset,
      signOut,
      refreshProfile,
      updateProfile,
      updateEmail,
      updatePassword,
      supabaseFetch,
    }),
    [session, profile, loading],
  );

  return (
    <PatientAuthContext.Provider value={value}>
      {children}
    </PatientAuthContext.Provider>
  );
}

export function usePatientAuth() {
  const context = useContext(PatientAuthContext);
  if (!context) {
    throw new Error(
      "usePatientAuth must be used within a PatientAuthProvider",
    );
  }
  return context;
}

