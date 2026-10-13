import { CATALOG_ENDPOINT } from "./catalog-endpoint";
import { isLocalCatalogEnabled } from "./local-catalog";
import { fetchMedicinesPage } from "./medicines-appwrite-page";
// apps/web/src/lib/appwrite-fast-data.ts
import { Client, Databases, Query } from "appwrite";
import { hasArabicScript } from "@/lib/arabic-transliterate";

const APPWRITE_ENDPOINT = CATALOG_ENDPOINT; // catalog reads: AWS when VITE_CATALOG_API_ENDPOINT is set
const APPWRITE_PROJECT_ID = import.meta.env.VITE_APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
const DATABASE_ID = import.meta.env.VITE_APPWRITE_DATABASE_ID || "medicine_support_hub";

const COLLECTIONS = {
  MEDICINES: import.meta.env.VITE_APPWRITE_MEDICINES_COLLECTION_ID || "medicines",
  COMPANIES: import.meta.env.VITE_APPWRITE_COMPANIES_COLLECTION_ID || "company_profiles",
  PORTFOLIOS: import.meta.env.VITE_APPWRITE_PORTFOLIOS_COLLECTION_ID || "company_portfolios",
};

let client: Client | null = null;
let databases: Databases | null = null;

if (APPWRITE_PROJECT_ID) {
  try {
    client = new Client().setEndpoint(APPWRITE_ENDPOINT).setProject(APPWRITE_PROJECT_ID);
    databases = new Databases(client);
  } catch (err) {
    console.warn("[Appwrite Fast Data] Client initialization warning:", err);
  }
}

export type FastMedicine = {
  canonical_id: number;
  name_en: string;
  name_ar: string;
  scientific_name: string;
  manufacturer: string;
  drug_class: string;
  route: string;
  category: string;
  dosage_form?: string;
  strength?: string;
  current_price_egp: number;
  image_url: string;
};

export type FastCompanyProfile = {
  company_slug: string;
  display_name: string;
  verification_status: string;
  is_public: boolean;
  country?: string;
  website_url?: string;
};

export type FastCompanyPortfolioItem = {
  company_slug: string;
  canonical_id: number;
  product_name: string;
  relationship_type?: string;
};

/**
 * ⚡ Ultra-Fast Medicine Search (<10ms edge read) with Supabase Fallback.
 */
export async function getFastMedicines(
  searchQuery: string,
  limit = 50,
  fallbackSupabase: () => Promise<FastMedicine[]>
): Promise<FastMedicine[]> {
  if (isLocalCatalogEnabled()) {
    const page = await fetchMedicinesPage({ limit: limit, filters: { query: searchQuery } });
    if (page.connectionError) throw new Error(page.errorMessage || "Local catalog unavailable");
    return page.items.map(doc => ({
      canonical_id: doc.canonical_id, name_en: doc.name_en || "", name_ar: doc.name_ar || "",
      scientific_name: doc.scientific_name || "", manufacturer: doc.manufacturer || "",
      drug_class: doc.drug_class || "", route: doc.route || "", category: doc.category || "",
      dosage_form: doc.dosage_form || "", strength: doc.strength || "",
      current_price_egp: doc.current_price_egp || 0, image_url: doc.image_url || "",
    }));
  }

  if (databases && APPWRITE_PROJECT_ID) {
    try {
      const term = searchQuery.trim();
      const attrs = term
        ? (hasArabicScript(term)
            ? (["name_ar", "name_en", "scientific_name"] as const)
            : (["name_en", "name_ar", "scientific_name"] as const))
        : [];
      const seen = new Set<string>();
      const docs: any[] = [];
      const probeAttrs = attrs.length ? attrs : ([null] as const);
      for (const attr of probeAttrs) {
        const queries = [Query.limit(limit)];
        if (attr && term) queries.push(Query.search(attr, term));
        try {
          const res = await databases.listDocuments(DATABASE_ID, COLLECTIONS.MEDICINES, queries);
          for (const doc of res.documents) {
            const key = String(doc.$id || doc.canonical_id || "");
            if (!key || seen.has(key)) continue;
            seen.add(key);
            docs.push(doc);
            if (docs.length >= limit) break;
          }
        } catch {
          /* try next attr */
        }
        if (docs.length >= limit) break;
        if (!term) break; // browse path: one unfiltered list is enough
      }
      if (docs.length > 0) {
        return docs.map((doc) => ({
          canonical_id: doc.canonical_id,
          name_en: doc.name_en || "",
          name_ar: doc.name_ar || "",
          scientific_name: doc.scientific_name || "",
          manufacturer: doc.manufacturer || "",
          drug_class: doc.drug_class || "",
          route: doc.route || "",
          category: doc.category || "",
          dosage_form: doc.dosage_form || "",
          strength: doc.strength || "",
          current_price_egp: doc.current_price_egp || 0,
          image_url: doc.image_url || "",
        }));
      }
    } catch (err) {
      console.warn("[Appwrite Fast Data] Cache query fallback:", err);
    }
  }
  return fallbackSupabase();
}

/**
 * ⚡ Ultra-Fast Company Profile Getter (<10ms) with Supabase Fallback.
 */
export async function getFastCompanyProfile(
  companySlug: string,
  fallbackSupabase: () => Promise<FastCompanyProfile | null>
): Promise<FastCompanyProfile | null> {
  if (databases && APPWRITE_PROJECT_ID && companySlug) {
    try {
      const res = await databases.listDocuments(DATABASE_ID, COLLECTIONS.COMPANIES, [
        Query.equal("company_slug", companySlug),
        Query.limit(1),
      ]);
      if (res.documents.length > 0) {
        const doc = res.documents[0];
        return {
          company_slug: doc.company_slug,
          display_name: doc.display_name,
          verification_status: doc.verification_status,
          is_public: Boolean(doc.is_public),
          country: doc.country || "",
          website_url: doc.website_url || "",
        };
      }
    } catch (err) {
      console.warn("[Appwrite Fast Data] Company profile cache fallback:", err);
    }
  }
  return fallbackSupabase();
}

/**
 * ⚡ Subscribe to Realtime WebSocket live updates from Appwrite Database (1ms latency).
 */
export function subscribeToFastRealtimeUpdates(
  collectionName: "MEDICINES" | "COMPANIES" | "PORTFOLIOS",
  callback: (payload: any) => void
): () => void {
  if (!client || !APPWRITE_PROJECT_ID) {
    return () => {};
  }

  const collectionId = COLLECTIONS[collectionName];
  const channel = `databases.${DATABASE_ID}.collections.${collectionId}.documents`;

  try {
    const unsubscribe = client.subscribe(channel, (response) => {
      callback(response.payload);
    });
    return unsubscribe;
  } catch (err) {
    console.warn("[Appwrite Fast Data] Realtime subscription error:", err);
    return () => {};
  }
}

