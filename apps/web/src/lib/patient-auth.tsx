import { APPWRITE_UNSUPPORTED, AppwriteUnsupportedError, resolveUnsupported } from "./appwrite-unsupported";
import { asBackendUnavailable, isBackendUnavailable } from "./backend-availability";
import { isLocalCatalogEnabled } from "./local-catalog";
import { companyPortfolioFromLocalCatalog } from "./local-catalog-queries";
import { listCatalogDocumentsFromCloud } from "./appwrite-db-guard";
import { encyclopediaProductUrl as portfolioProductUrl } from "./catalog-links";
import { fetchMedicinesPage } from "./medicines-appwrite-page";
import {
  applyFacetQuery,
  asProfileList,
  clampLimit,
  clampOffset,
  isMedicineProductTablePath,
  isMedicineSearchRpcPath,
  parseOrganizationIds,
} from "./legacy-rest-query";
import {
  ORGANIZATION_MEMBERS_COLLECTION,
  ORGANIZATION_MEMBERS_READ_CAP,
  USER_PROFILES_COLLECTION,
  USER_PROFILES_READ_CAP,
  applyOrganizationMemberFilters,
  attachOrganizationEmbeds,
  displayNameFromProfileBody,
  isOrganizationMembersPath,
  isPlainObject,
  isUserProfilesRestPath,
  isValidAppwriteDocumentId,
  mapOrganizationMemberDoc,
  mapUserProfileDoc,
  memberSelectIncludesOrganizations,
  parseOrganizationMembersQuery,
  parseUserProfilesQuery,
  uniqueOrganizationIds,
  unsavableProfileWrites,
} from "./appwrite-members-profiles";

import { fetchCompanyDirectoryPage } from "./company-directory";
import { backendFor } from "./aws-phase2/backends";
import { profilesShimViaAws, saveSignupDisplayName } from "./aws-phase2/profiles";
import { authBackend, authSession } from "./auth-adapter";
import { AUTH_UNAVAILABLE, authUnavailableError, clearOAuthState, cognitoUnavailableError, deliverySent, deliveryUnavailableError, hostedRedirectUri, mirrorFromCognitoUser, newOAuthState, readOAuthState, resetMode, saveOAuthState, sessionSource, signInRoute, stateMatches } from "./auth-adapter/patient-session";
import { useEffect, useState, useMemo, createContext, useContext, useRef } from "react";
import { Client, Account as AppwriteAccount, Databases as AppwriteDatabases, Query as AppwriteQuery, ID as AppwriteID, OAuthProvider, Permission, Role } from "appwrite";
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

// Native Cognito (Google) return path. Google refuses OAuth inside a WebView, so the
// hosted UI opens in a Custom Tab and comes back through the app's own scheme; the
// deep-link listener in bootstrap() turns that back into /auth/callback in this WebView.
const NATIVE_COGNITO_SCHEME = "com.medicinesupporthub.app:";
const NATIVE_COGNITO_REDIRECT_URI = "com.medicinesupporthub.app://auth/callback";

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
          return;
        }
      } catch { /* use the bundled copy */ }
      await loadBundledDataset();
      EGYPTIAN_MEDICINES = BUNDLED_MEDICINES;
    })();
  }
  return fallbackDatasetPromise;
}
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

// Facets from the bundled dataset. Return [] rather than invented counts.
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
  mfgCounts.forEach((cnt, val) => res.push({ facet_type: "manufacturer", facet_value: val, product_count: cnt, records: cnt }));
  classCounts.forEach((cnt, val) => res.push({ facet_type: "drug_class", facet_value: val, product_count: cnt, records: cnt }));
  routeCounts.forEach((cnt, val) => res.push({ facet_type: "route", facet_value: val, product_count: cnt, records: cnt }));
  catCounts.forEach((cnt, val) => res.push({ facet_type: "category", facet_value: val, product_count: cnt, records: cnt }));
  return res;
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

async function tryAppwriteFetch(path: string, init: RequestInit = {}, sessionUserId?: string | null): Promise<any> {
  const db = appwriteDatabases;
  const method = String(init.method || "GET").toUpperCase();

  // Appwrite Database Persistence for Medicine Product Edits / Additions
  if ((method === "POST" || method === "PATCH") && isMedicineProductTablePath(path)) {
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
  if (method === "POST" && isMedicineSearchRpcPath(path)) {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    try {
      if (db && APPWRITE_PROJECT_ID) {
        const limit = clampLimit(body.p_limit, 20, 100);
        const offset = clampOffset(body.p_offset);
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
  // Live collection is `medicine_facets` (public read, ~3KB, no medicines catalog scan).
  // Cap at 200. Fall back to the bundled encyclopedia facets.
  if (
    path.includes("/rest/v1/medicine_encyclopedia_facets_v2") ||
    path.includes("/rest/v1/medicine_encyclopedia_facets_v4") ||
    path.includes("/rest/v1/medicine_search_facets_cache_v1")
  ) {
    if (db && APPWRITE_PROJECT_ID) {
      try {
        const res = await db.listDocuments(APPWRITE_DATABASE_ID, "medicine_facets", [AppwriteQuery.limit(200)]);
        if (res && res.documents && res.documents.length > 0) {
          return applyFacetQuery(
            res.documents.map((doc: any) => ({
              facet_type: doc.facet_type,
              facet_value: doc.facet_value,
              product_count: doc.product_count,
              records: doc.product_count,
            })),
            path,
          );
        }
      } catch {}
    }
    await loadBundledDataset();
    return applyFacetQuery(getEgyptianFacets(), path);
  }

  // 2b. Public industry company profiles (indexed slug / org / verified+public, cap 100).
  if (method === "GET" && path.includes("/rest/v1/industry_company_profiles")) {
    if (db && APPWRITE_PROJECT_ID) {
      try {
        const params = new URLSearchParams(path.split("?")[1] || "");
        const slug = (params.get("company_slug") || "").replace(/^eq\./, "").trim().toLowerCase();
        const orgRaw = (params.get("organization_id") || "").trim();
        const verification = (params.get("verification_status") || "").replace(/^eq\./, "").trim();
        const isPublic = (params.get("is_public") || "").replace(/^eq\./, "").trim();
        const limitRaw = params.get("limit");
        let limit = 50;
        if (limitRaw && /^\d+$/.test(limitRaw)) limit = Number(limitRaw);
        limit = Math.min(100, Math.max(1, limit));
        const queries: any[] = [];
        const orgIds = parseOrganizationIds(orgRaw);
        if (slug) {
          queries.push(AppwriteQuery.equal("company_slug", slug));
          limit = Math.min(limit, 1);
        } else if (orgIds) {
          if (!orgIds.length) return [];
          queries.push(AppwriteQuery.equal("organization_id", orgIds));
          limit = Math.min(limit, 25);
        } else if (verification === "verified" && isPublic === "true") {
          queries.push(AppwriteQuery.equal("verification_status", "verified"));
          queries.push(AppwriteQuery.equal("is_public", true));
        } else {
          return APPWRITE_UNSUPPORTED;
        }
        queries.push(AppwriteQuery.limit(limit));
        const res = await db.listDocuments(APPWRITE_DATABASE_ID, "industry_company_profiles", queries);
        let docs = res.documents || [];
        if (verification === "verified") {
          docs = docs.filter((doc: any) => doc.verification_status === "verified");
        }
        if (isPublic === "true") {
          docs = docs.filter((doc: any) => doc.is_public === true);
        }
        return docs.map((doc: any) => ({
          id: doc.$id,
          organization_id: doc.organization_id,
          company_slug: doc.company_slug,
          display_name: doc.display_name,
          company_type: doc.company_type,
          description: doc.description,
          website_url: doc.website_url,
          logo_url: doc.logo_url,
          country: doc.country,
          city: doc.city,
          contact_email: doc.contact_email,
          therapeutic_areas: asProfileList(doc.therapeutic_areas),
          product_categories: asProfileList(doc.product_categories),
          capabilities: asProfileList(doc.capabilities),
          support_programs: asProfileList(doc.support_programs),
          social_links: doc.social_links ?? null,
          verification_status: doc.verification_status,
          is_public: doc.is_public,
        }));
      } catch {}
    }
    return APPWRITE_UNSUPPORTED;
  }

  // 3. Company directory: Appwrite-free catalog helper (no Supabase RPC).
  if (path.includes("/rest/v1/rpc/company_profile_directory_page") || path.includes("/rest/v1/company_directory_profiles_v2")) {
    let searchWord = "";
    let limit = 60;
    let offset = 0;
    if (init.body) {
      try {
        const bodyObj = JSON.parse(String(init.body));
        searchWord = (bodyObj.p_query || bodyObj.query || "").trim();
        limit = bodyObj.p_limit || 60;
        offset = bodyObj.p_offset || 0;
      } catch {}
    }
    return fetchCompanyDirectoryPage({ query: searchWord || null, limit, offset });
  }

  // 4. Organization members: live Appwrite collection, indexed reads only.
  // Collection-level permissions are empty; document security applies. Writes stay
  // unsupported because the browser has no collection create/update permission
  // (rows are granted by the server provision function).
  if (isOrganizationMembersPath(path)) {
    if (method !== "GET" && method !== "HEAD") {
      return APPWRITE_UNSUPPORTED;
    }
    const query = parseOrganizationMembersQuery(path);
    if (query.kind === "unsupported") {
      return APPWRITE_UNSUPPORTED;
    }
    if (db && APPWRITE_PROJECT_ID) {
      try {
        const filters: any[] = [AppwriteQuery.limit(ORGANIZATION_MEMBERS_READ_CAP)];
        if (query.kind === "by_user") {
          filters.push(AppwriteQuery.equal("external_user_id", query.externalUserId));
          if (query.organizationId) {
            filters.push(AppwriteQuery.equal("organization_id", query.organizationId));
          }
        } else if (query.kind === "by_email") {
          filters.push(AppwriteQuery.equal("email", query.email));
        } else {
          filters.push(AppwriteQuery.equal("organization_id", query.organizationId));
        }
        const res = await db.listDocuments(
          APPWRITE_DATABASE_ID,
          ORGANIZATION_MEMBERS_COLLECTION,
          filters,
        );
        const members = applyOrganizationMemberFilters(
          (res.documents || []).map((doc: any) => mapOrganizationMemberDoc(doc)),
          query,
        );
        if (!memberSelectIncludesOrganizations(path)) return members;
        try {
          const orgIds = uniqueOrganizationIds(members);
          if (!orgIds.length) return attachOrganizationEmbeds(members, []);
          const profiles = await db.listDocuments(
            APPWRITE_DATABASE_ID,
            "industry_company_profiles",
            [AppwriteQuery.equal("organization_id", orgIds), AppwriteQuery.limit(ORGANIZATION_MEMBERS_READ_CAP)],
          );
          return attachOrganizationEmbeds(members, (profiles.documents || []) as any[]);
        } catch {
          return attachOrganizationEmbeds(members, []);
        }
      } catch {}
    }
    return [];
  }

  // 4b. Session profiles: leftover /rest/v1/profiles -> user_profiles by user_id.
  if (isUserProfilesRestPath(path)) {
    // VITE_PROFILES_BACKEND=aws: same rules, stored through the AWS Phase 2 API (default: Appwrite below).
    if (backendFor("profiles") === "aws") {
      return profilesShimViaAws(path, method, init.body, sessionUserId);
    }
    if (method === "GET" || method === "HEAD") {
      const query = parseUserProfilesQuery(path);
      if (query.kind !== "by_user") {
        return APPWRITE_UNSUPPORTED;
      }
      if (db && APPWRITE_PROJECT_ID) {
        try {
          const res = await db.listDocuments(
            APPWRITE_DATABASE_ID,
            USER_PROFILES_COLLECTION,
            [
              AppwriteQuery.equal("user_id", query.userId),
              AppwriteQuery.limit(USER_PROFILES_READ_CAP),
            ],
          );
          return (res.documents || []).map((doc: any) => mapUserProfileDoc(doc));
        } catch {}
      }
      return [];
    }

    if (method === "POST" || method === "PATCH") {
      let body: unknown = {};
      try {
        body = init.body ? JSON.parse(String(init.body)) : {};
      } catch {
        return APPWRITE_UNSUPPORTED;
      }
      if (!isPlainObject(body) || unsavableProfileWrites(body).length) {
        return APPWRITE_UNSUPPORTED;
      }
      const pathUser = parseUserProfilesQuery(path);
      if (pathUser.kind === "unsupported") return APPWRITE_UNSUPPORTED;
      const bodyId = body.id == null ? "" : String(body.id).trim();
      const bodyUserIdField = body.user_id == null ? "" : String(body.user_id).trim();
      if (bodyId && bodyUserIdField && bodyId !== bodyUserIdField) return APPWRITE_UNSUPPORTED;
      const bodyUser = bodyId || bodyUserIdField;
      let userId = "";
      if (pathUser.kind === "by_user") {
        userId = pathUser.userId;
        if (bodyUser && bodyUser !== userId) return APPWRITE_UNSUPPORTED;
      } else if (method === "POST" && pathUser.kind === "none") {
        userId = bodyUser;
      } else {
        return APPWRITE_UNSUPPORTED;
      }
      const displayName = displayNameFromProfileBody(body);
      if (
        !db ||
        !APPWRITE_PROJECT_ID ||
        !sessionUserId ||
        !userId ||
        userId !== sessionUserId ||
        !isValidAppwriteDocumentId(userId) ||
        displayName === undefined
      ) {
        return APPWRITE_UNSUPPORTED;
      }
      try {
        const existing = await db.listDocuments(
          APPWRITE_DATABASE_ID,
          USER_PROFILES_COLLECTION,
          [AppwriteQuery.equal("user_id", userId), AppwriteQuery.limit(USER_PROFILES_READ_CAP)],
        );
        const current = existing.documents?.[0];
        if (current) {
          const updated = await db.updateDocument(
            APPWRITE_DATABASE_ID,
            USER_PROFILES_COLLECTION,
            current.$id,
            { display_name: displayName },
          );
          return [mapUserProfileDoc(updated as any)];
        }
        if (method === "PATCH") return APPWRITE_UNSUPPORTED;
        const created = await db.createDocument(
          APPWRITE_DATABASE_ID,
          USER_PROFILES_COLLECTION,
          userId,
          { user_id: userId, display_name: displayName },
          [
            Permission.read(Role.user(userId)),
            Permission.update(Role.user(userId)),
            Permission.delete(Role.user(userId)),
          ],
        );
        return [mapUserProfileDoc(created as any)];
      } catch {
        return APPWRITE_UNSUPPORTED;
      }
    }

    return APPWRITE_UNSUPPORTED;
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
  if (isMedicineProductTablePath(path)) {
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
  /** Completes a Cognito sign-up from the emailed code, signs the visitor in, and stores the typed name. */
  confirmSignUp: (email: string, code: string, password: string, fullName?: string) => Promise<void>;
  /** Sends a fresh sign-up confirmation code. */
  resendSignUpCode: (email: string) => Promise<void>;
  signInWithGoogle: (nextPath?: string) => void | Promise<void>;
  /** Completes a Cognito hosted-UI (Google) sign-in from the code and state the callback received. */
  completeGoogleCallback: (code: string, state: string) => Promise<SupabaseSession>;
  /** Link Google to the signed-in account (web). On native, opens the website's Account page. */
  linkGoogle: () => Promise<void>;
  listIdentityProviders: () => Promise<string[]>;
  requestPasswordReset: (email: string) => Promise<void>;
  /** Which reset form the UI should show: "link" (Appwrite) or "code" (Cognito). */
  passwordResetMode: () => "link" | "code";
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

export function PatientAuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, setSession] = useState<SupabaseSession | null>(
    () => loadSession(),
  );
  const [profile, setProfile] = useState<PatientProfile | null>(null);
  const [loading, setLoading] = useState(true);

  function applySession(next: SupabaseSession | null) {
    // The stored mirror is not a credential: the bearer token is read from the Cognito token store on demand. A
    // mirror written with no session behind it made the app look signed in while every API call answered 403, so
    // in cognito mode it is refused outright and the visitor stays signed out.
    if (next && authBackend() === "cognito" && !authSession.hasCognitoSession()) {
      setSession(null);
      saveSession(null);
      return;
    }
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


  /**
   * Recover the signed-in session from the store the runtime switch selects. In the default appwrite mode this is
   * exactly recoverAppwriteSession(); in cognito mode it is the Cognito token store and never an Appwrite call.
   */
  async function recoverSession(): Promise<SupabaseSession | null> {
    const backend = authBackend();
    if (sessionSource(backend, authSession.hasCognitoSession()) === "cognito") {
      const who = authSession.cognitoUser();
      if (who) {
        const cognitoSession = mirrorFromCognitoUser(who);
        applySession(cognitoSession);
        return cognitoSession;
      }
    }
    if (backend === "cognito") {
      // Signed out in cognito mode: drop any mirror left in storage rather than render it as a session.
      saveSession(null);
      try {
        localStorage.removeItem(STAFF_STORAGE_KEY);
      } catch {
        /* storage unavailable: nothing to clear */
      }
      return null;
    }
    return recoverAppwriteSession();
  }

  function passwordResetMode(): "link" | "code" {
    return resetMode(authBackend());
  }

  /** Re-read the live Appwrite Account session. Never talks to Supabase. */
  async function refreshSession(
    current: SupabaseSession,
  ): Promise<SupabaseSession> {
    const recovered = await recoverSession();
    if (recovered) return recovered;
    // Keep the local mirror on a transient Appwrite failure so a brief outage
    // does not sign the user out.
    return current;
  }

  async function supabaseFetch<T = unknown>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const method = String(init.method || "GET").toUpperCase();
    if (isLocalCatalogEnabled() && method === "POST" && isMedicineSearchRpcPath(path)) {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const page = await fetchMedicinesPage({ limit: clampLimit(body.p_limit, 20, 100), offset: clampOffset(body.p_offset),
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


    let appwriteRes: unknown;
    try {
      appwriteRes = await tryAppwriteFetch(path, init, session?.user?.id);
      if (appwriteRes && appwriteRes !== APPWRITE_UNSUPPORTED) return appwriteRes as T;
    } catch (err) {
      // A backend that refuses to answer is not "no rows". Rethrow it as a typed failure so the
      // page can say the section is temporarily unavailable instead of rendering an empty shell.
      const unavailable = asBackendUnavailable(err);
      if (isBackendUnavailable(unavailable)) throw unavailable;
      console.warn("Appwrite Interceptor fallback notice:", err);
    }
    const decision = resolveUnsupported(path, init.method);
    if (!decision.ok) throw decision.error;
    return decision.value as T;
  }

  async function hydrateSession(
    current: SupabaseSession,
  ): Promise<SupabaseSession | null> {
    const recovered = await recoverSession();
    if (recovered) return recovered;
    return current;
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
      // Native Cognito return from the Custom Tab. Registered for every backend except
      // Appwrite, whose own scheme and listener are handled further down and must not
      // be shadowed here.
      if (isNativePlatform() && authBackend() !== "appwrite") {
        try {
          const { App } = await import("@capacitor/app");
          const handleCognitoDeepLink = async (url: string) => {
            let parsed: URL;
            try {
              parsed = new URL(url);
            } catch {
              return;
            }
            if (parsed.protocol !== NATIVE_COGNITO_SCHEME || parsed.host !== "auth") return;
            if (!parsed.pathname.startsWith("/callback")) return;
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch {}
            window.location.replace(`/auth/callback${parsed.search}`);
          };
          const sub = await App.addListener("appUrlOpen", (event) => {
            void handleCognitoDeepLink(event.url);
          });
          (window as any).__mshCognitoAppUrlSub = sub;
          const launch = await App.getLaunchUrl();
          if (launch?.url) {
            await handleCognitoDeepLink(launch.url);
            return;
          }
        } catch {}
      }
      if (!appwriteClient) {
        await recoverSession();
        return;
      }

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

      // Prefer a live session over a leftover local mirror (including any
      // pre-Appwrite stored tokens): the Cognito token store when the switch
      // selects it, otherwise the Appwrite cookie. If the read fails, leave the
      // existing local session in place so a network blip is not a sign-out.
      await recoverSession();
    }

    void bootstrap();
    return () => {
      cancelled = true;
      const sub = (window as any).__mshOauthAppUrlSub;
      if (sub?.remove) {
        void sub.remove();
        delete (window as any).__mshOauthAppUrlSub;
      }
      const cognitoSub = (window as any).__mshCognitoAppUrlSub;
      if (cognitoSub?.remove) {
        void cognitoSub.remove();
        delete (window as any).__mshCognitoAppUrlSub;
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
    const route = signInRoute(authBackend());
    // Fail closed: no route means nothing can name a backend, so refuse instead of trying the old one.
    if (!route.cognito && !route.appwriteFallback) throw authUnavailableError();
    if (route.cognito) {
      try {
        const who = await authSession.signInWithCognito(email, password);
        const cognitoSession = mirrorFromCognitoUser(who);
        applySession(cognitoSession);
        return cognitoSession;
      } catch (err) {
        // both mode: the user may still exist only in Appwrite during the cutover.
        // cognito mode: no fallback, so the caller sees the real error.
        if (!route.appwriteFallback) throw err;
        console.warn("Cognito sign-in unavailable, trying Appwrite:", err);
      }
    }
    return signInViaAppwrite(email, password);
  }

  async function signInViaAppwrite(email: string, password: string) {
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

    // No session exists: say so. A fabricated token here would tell the visitor they are signed in when they are not.
    throw authUnavailableError();
  }

  async function signUp(
    email: string,
    password: string,
    fullName: string = "",
    phone: string = "",
    _redirectTo?: string,
  ) {
    if (authBackend() === "unavailable") throw authUnavailableError();
    if (authBackend() !== "appwrite") {
      // The name goes to the pool as well as the profile row: the pool's copy travels in the token, so an employer
      // sees the applicant's name even before the profile is read.
      const result = await authSession.signUpWithCognito(email, password, fullName);
      if (result.requiresEmailConfirmation) {
        // Cognito only returns a delivery destination when it actually queued the code. No destination means no
        // email went out, and the screen must say so instead of asking the user to check an inbox.
        if (!deliverySent(result.delivery)) throw deliveryUnavailableError("signup");
        return { requiresEmailConfirmation: true };
      }
      // The pool confirmed the address itself: sign in so the caller gets a session, as the Appwrite path does.
      const who = await authSession.signInWithCognito(email, password);
      applySession(mirrorFromCognitoUser(who));
      // The typed name would otherwise be dropped: Cognito has no equivalent of Appwrite account.create(fullName).
      // A failure here must not fail the sign-up; the profile page can set the name later.
      try {
        await saveSignupDisplayName(fullName);
      } catch {
        /* no stored name yet */
      }
      return { requiresEmailConfirmation: false };
    }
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

    // Account was not created and no session exists: report the refusal instead of a fake success.
    throw authUnavailableError();
  }

  /**
   * Confirms a Cognito sign-up with the code Cognito emailed, signs the visitor in, and stores the name the form
   * collected. Same name write as the auto-confirm path, so /account never falls back to the email prefix.
   */
  async function confirmSignUp(email: string, code: string, password: string, fullName?: string) {
    if (authBackend() === "unavailable") throw authUnavailableError();
    await authSession.confirmSignUpWithCognito(email.trim().toLowerCase(), code.trim());
    const who = await authSession.signInWithCognito(email, password);
    applySession(mirrorFromCognitoUser(who));
    try {
      await saveSignupDisplayName(fullName || "");
    } catch {
      /* no stored name yet */
    }
  }

  async function resendSignUpCode(email: string) {
    if (authBackend() === "unavailable") throw authUnavailableError();
    await authSession.resendSignUpCodeWithCognito(email.trim().toLowerCase());
  }

  /** OAuth state lives for the round trip only; a missing or mismatched value refuses the sign-in. */
  const oauthStateStorage = typeof sessionStorage !== "undefined" ? sessionStorage : null;

  async function completeGoogleCallback(code: string, state: string): Promise<SupabaseSession> {
    const expected = readOAuthState(oauthStateStorage);
    clearOAuthState(oauthStateStorage);
    if (!stateMatches(expected, state)) throw new Error("oauth_state_mismatch");
    // Cognito requires the token request to repeat the redirect_uri the authorize request used. On native that is
    // the app scheme, not this page's origin (the WebView's local origin), so the exchange asks the same question
    // signInWithGoogle asked.
    const redirectUri = hostedRedirectUri(window.location.origin, isNativePlatform(), NATIVE_COGNITO_REDIRECT_URI);
    const who = await authSession.completeHostedSignIn(code, redirectUri);
    const next = mirrorFromCognitoUser(who);
    applySession(next);
    return next;
  }

  async function signInWithGoogle(nextPath?: string) {
    const dest = safeInternalPath(nextPath) || "/account";
    rememberAuthDestination("patient", dest);
    rememberOAuthNext(dest);
    if (authBackend() !== "appwrite") {
      // Cognito mode: the hosted UI runs the Google exchange and returns to /auth/callback with a code.
      try {
        const state = newOAuthState();
        saveOAuthState(oauthStateStorage, state);
        // Native: Google rejects a WebView user agent, so open the hosted UI in a Custom
        // Tab and let the app scheme bring the code back to the listener in bootstrap().
        const native = isNativePlatform();
        const redirectUri = hostedRedirectUri(window.location.origin, native, NATIVE_COGNITO_REDIRECT_URI);
        const hostedUrl = authSession.hostedSignInUrl(redirectUri, state, "Google");
        if (native) {
          const { Browser } = await import("@capacitor/browser");
          await Browser.open({ url: hostedUrl });
        } else {
          window.location.assign(hostedUrl);
        }
      } catch {
        window.location.assign(
          `/patient-auth?mode=signin&next=${encodeURIComponent(dest)}&oauth=unavailable`,
        );
      }
      return;
    }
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
    // Cognito has no client-side identity linking; the hosted UI or an admin API would be needed.
    if (authBackend() !== "appwrite") throw cognitoUnavailableError("Linking a Google account");
    if (!appwriteClient || !session?.access_token) throw new Error("Not authenticated");
    // Native: Custom Tabs can't carry the app session, so linking there would sign in
    // instead. The Account card shows NATIVE_LINK_GOOGLE_COPY rather than calling this.
    if (isNativePlatform()) throw new Error("link_google_web_only");
    const { success, failure } = linkGoogleUrls(siteOrigin(), { allowLocalhost: Boolean(import.meta.env.DEV) });
    // With an active session, Appwrite links the Google identity to this user.
    await new AppwriteAccount(appwriteClient).createOAuth2Session(OAuthProvider.Google, success, failure);
  }

  async function listIdentityProviders(): Promise<string[]> {
    if (authBackend() !== "appwrite") throw cognitoUnavailableError("Listing linked sign-in methods");
    if (!appwriteClient) return [];
    const r = await new AppwriteAccount(appwriteClient).listIdentities();
    return (r.identities || []).map((i: { provider: string }) => i.provider);
  }

  async function requestPasswordReset(email: string) {
    if (authBackend() !== "appwrite") {
      const delivery = await authSession.requestResetWithCognito(email.trim());
      // No destination means Cognito did not queue an email: report that rather than show a success screen.
      if (!deliverySent(delivery)) throw deliveryUnavailableError("reset");
      return;
    }
    if (!appwriteClient) throw new Error("unavailable");
    await new AppwriteAccount(appwriteClient).createRecovery(
      email.trim(),
      recoveryRedirectUrl(siteOrigin(), { allowLocalhost: Boolean(import.meta.env.DEV) }),
    );
  }

  async function completePasswordReset(userId: string, secret: string, password: string) {
    if (authBackend() !== "appwrite") {
      // Code mode: the reset form passes the email as userId and the emailed 6-digit code as secret.
      await authSession.confirmResetWithCognito(userId.trim(), secret, password);
      return;
    }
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
    // Clear the Cognito token store too, so a later load cannot restore the user we just signed out.
    try {
      await authSession.signOut();
    } catch {}
    try {
      localStorage.removeItem(STAFF_STORAGE_KEY);
    } catch {}
    applySession(null);
    setProfile(null);
  }

  async function updateProfile(nextProfile: Partial<PatientProfile>) {
    if (!session?.user?.id) throw new Error("Not authenticated");
    if (unsavableProfileWrites(nextProfile as Record<string, unknown>).length) {
      throw new AppwriteUnsupportedError("POST", "/rest/v1/profiles");
    }
    const fullName = displayNameFromProfileBody(nextProfile as Record<string, unknown>);
    if (fullName === undefined) {
      throw new AppwriteUnsupportedError("POST", "/rest/v1/profiles");
    }
    await supabaseFetch(
      `/rest/v1/profiles?on_conflict=id`,
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ id: session.user.id, full_name: fullName }),
      },
    );
    setProfile({
      id: session.user.id,
      full_name: fullName,
      phone: profile?.phone ?? null,
      address: profile?.address ?? null,
      birthdate: profile?.birthdate ?? null,
      city: profile?.city ?? null,
      gender: profile?.gender ?? null,
      emergency_contact_name: profile?.emergency_contact_name ?? null,
      emergency_contact_phone: profile?.emergency_contact_phone ?? null,
      role: profile?.role,
      is_active: profile?.is_active,
    });
  }

  async function updateEmail(email: string, _redirectTo?: string) {
    if (!session?.user?.id) throw new Error("Not authenticated");
    // Cognito needs a verification code sent to the new address before it will change the email.
    if (authBackend() !== "appwrite") throw cognitoUnavailableError("Changing the email address");
    if (!appwriteClient) throw new Error("unavailable");
    // No swallow: a failed change used to update the local mirror as if it had worked.
    const account = new AppwriteAccount(appwriteClient);
    await account.updateEmail(email, "");
    if (session.user) session.user.email = email;
    applySession({ ...session });
  }

  async function updatePassword(
    currentPassword: string,
    newPassword: string,
  ) {
    if (!session?.user?.id) throw new Error("Not authenticated");
    if (authBackend() !== "appwrite") {
      await authSession.changePasswordWithCognito(currentPassword, newPassword);
      return;
    }
    if (!appwriteClient) throw new Error("unavailable");
    // No swallow: a wrong current password used to look like a successful change.
    const account = new AppwriteAccount(appwriteClient);
    await account.updatePassword(newPassword, currentPassword);
  }

  const value = useMemo(
    () => ({
      session,
      profile,
      loading,
      isAuthenticated: Boolean(session?.access_token),
      signIn,
      signUp,
      confirmSignUp,
      resendSignUpCode,
      signInWithGoogle,
      completeGoogleCallback,
      linkGoogle,
      listIdentityProviders,
      requestPasswordReset,
      passwordResetMode,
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
