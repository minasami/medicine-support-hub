/**
 * Public company directory without Supabase.
 *
 * The live /companies page used to call PostgREST
 * `/rest/v1/rpc/company_profile_directory_page`. That path is no longer a
 * Supabase RPC: rows are aggregated from the on-device/public medicine
 * catalog (the same source the previous interceptor used). Official verified
 * badges are set only from approved Appwrite `company_directory_overrides`
 * rows (rename or merge_target). Catalog-only entries stay unverified.
 * Optional industry profile fields (logo, description) are copied only onto
 * rows that already have an approved override.
 * `medicine_company_relationships` exists but is still empty, so it is not
 * used as the directory source.
 */
/** Subset of PublicCompanyProfile used to overlay official fields. Kept local so unit tests do not load the Appwrite client. */
export type DirectoryOverrideRow = {
  company_slug: string;
  canonical_slug: string;
  override_kind: string;
  display_name?: string | null;
};

type OfficialCompanyOverlay = {
  company_slug: string;
  display_name: string;
  company_type: string;
  description: string;
  logo_url: string;
  country: string;
  city: string;
  therapeutic_areas: string[];
  product_categories: string[];
  capabilities: string[];
};

export type CompanyDirectoryRow = {
  id: string;
  company_slug: string;
  company_name: string;
  canonical_name: string;
  source_record_count: number;
  distinct_medicines_count: number;
  country_origin: string;
  origin: string | null;
  source_name: string;
  source_currency: string;
  product_count: number;
  active_product_count: number;
  archived_product_count: number;
  prescription_product_count: number;
  disease_area_count: number;
  generic_count: number;
  min_price: number | null;
  max_price: number | null;
  therapeutic_areas: string[];
  leading_generics: string[];
  portfolio_sample: Array<{
    canonical_id?: number;
    name_en?: string;
    scientific_name?: string;
    current_price_egp?: number;
  }>;
  dataset_metadata: Record<string, unknown> | null;
  latest_source_update: string | null;
  official_display_name: string | null;
  official_company_type: string | null;
  official_description: string | null;
  official_logo_url: string | null;
  official_country: string | null;
  official_city: string | null;
  official_therapeutic_areas: string[] | null;
  official_product_categories: string[] | null;
  official_capabilities: string[] | null;
  official_verified: boolean;
  is_alias?: boolean;
  is_hidden?: boolean;
  canonical_company_slug?: string;
  manufacturer_name?: string;
  brand_owner_name?: string;
  total_count: number;
};

export type CompanyDirectoryPageOptions = {
  query?: string | null;
  limit?: number;
  offset?: number;
  /** Overlay official Appwrite profiles onto the current page. Default false, matching the old interceptor. */
  includeOfficialProfiles?: boolean;
};

type CatalogMedicine = {
  canonical_id?: number;
  name_en?: string;
  name_ar?: string;
  scientific_name?: string;
  manufacturer?: string;
  raw_manufacturer?: string;
  toll_manufacturer?: string;
  trademark_owner?: string;
  manufacturer_origin?: string;
  origin?: string;
  drug_class?: string;
  category?: string;
  current_price_egp?: number;
};

const SOURCE_NAME = "Egyptian National Medicine Database";

let catalogMedicines: CatalogMedicine[] | null = null;
let catalogPromise: Promise<CatalogMedicine[]> | null = null;
let aggregatedCache: CompanyDirectoryRow[] | null = null;

function companySlugFromName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";
}

/** Pure: build directory rows from a medicine list. Same aggregation the previous interceptor used. */
export function aggregateCompaniesFromMedicines(medicines: CatalogMedicine[]): CompanyDirectoryRow[] {
  const map = new Map<string, {
    company_name: string;
    company_slug: string;
    origin: string;
    products: CatalogMedicine[];
    scientificNames: Set<string>;
    drugClasses: Set<string>;
    categories: Set<string>;
    minPrice: number;
    maxPrice: number;
  }>();

  for (const medicine of medicines) {
    const rawNames = [
      medicine.manufacturer,
      medicine.raw_manufacturer,
      medicine.toll_manufacturer,
      medicine.trademark_owner,
    ].filter(Boolean);

    for (const rawName of rawNames) {
      const name = String(rawName).trim();
      if (!name || name.length < 2 || name.toLowerCase() === "n/a" || name.toLowerCase() === "unknown") continue;

      const slug = companySlugFromName(name);
      if (!map.has(slug)) {
        map.set(slug, {
          company_name: name,
          company_slug: slug,
          origin: medicine.manufacturer_origin || medicine.origin || "Egypt",
          products: [],
          scientificNames: new Set(),
          drugClasses: new Set(),
          categories: new Set(),
          minPrice: Number(medicine.current_price_egp || 0),
          maxPrice: Number(medicine.current_price_egp || 0),
        });
      }

      const entry = map.get(slug)!;
      entry.products.push(medicine);
      if (medicine.scientific_name) entry.scientificNames.add(medicine.scientific_name);
      if (medicine.drug_class) entry.drugClasses.add(medicine.drug_class);
      if (medicine.category) entry.categories.add(medicine.category);
      if (medicine.current_price_egp) {
        const price = Number(medicine.current_price_egp);
        if (price > 0) {
          if (entry.minPrice === 0 || price < entry.minPrice) entry.minPrice = price;
          if (price > entry.maxPrice) entry.maxPrice = price;
        }
      }
    }
  }

  const list: CompanyDirectoryRow[] = [];
  map.forEach((entry) => {
    const productCount = entry.products.length;
    const prescriptionCount = entry.products.filter((product) => product.category === "Prescription").length;
    list.push({
      id: entry.company_slug,
      company_slug: entry.company_slug,
      company_name: entry.company_name,
      canonical_name: entry.company_name,
      source_record_count: productCount,
      distinct_medicines_count: productCount,
      country_origin: entry.origin,
      origin: null,
      source_name: SOURCE_NAME,
      source_currency: "EGP",
      product_count: productCount,
      active_product_count: productCount,
      archived_product_count: 0,
      prescription_product_count: prescriptionCount,
      disease_area_count: entry.drugClasses.size,
      generic_count: entry.scientificNames.size,
      min_price: entry.minPrice,
      max_price: entry.maxPrice,
      therapeutic_areas: Array.from(entry.drugClasses).slice(0, 5),
      leading_generics: Array.from(entry.scientificNames).slice(0, 5),
      portfolio_sample: entry.products.slice(0, 5).map((product) => ({
        canonical_id: product.canonical_id,
        name_en: product.name_en,
        scientific_name: product.scientific_name,
        current_price_egp: product.current_price_egp,
      })),
      dataset_metadata: { portfolioImported: true, relationshipRoles: ["manufacturer"] },
      latest_source_update: new Date().toISOString(),
      official_display_name: null,
      official_company_type: null,
      official_description: null,
      official_logo_url: null,
      official_country: null,
      official_city: null,
      official_therapeutic_areas: null,
      official_product_categories: null,
      official_capabilities: null,
      official_verified: false,
      total_count: 0,
    });
  });

  list.sort((left, right) => right.product_count - left.product_count);
  return list;
}

/** Pure: the previous interceptor only searched company_name and company_slug. */
export function pageCompanyDirectory(
  companies: CompanyDirectoryRow[],
  options: { query?: string | null; limit?: number; offset?: number } = {},
): CompanyDirectoryRow[] {
  const search = String(options.query || "").trim().toLowerCase();
  const limit = Math.max(1, Number(options.limit || 60));
  const offset = Math.max(0, Number(options.offset || 0));
  const filtered = search
    ? companies.filter(
        (company) =>
          company.company_name.toLowerCase().includes(search) ||
          company.company_slug.toLowerCase().includes(search),
      )
    : companies;
  const total = filtered.length;
  return filtered.slice(offset, offset + limit).map((company) => ({
    ...company,
    id: company.company_slug,
    source_name: company.source_name || SOURCE_NAME,
    total_count: total,
  }));
}

export function isOfficialOverrideKind(kind: string | null | undefined): boolean {
  return kind === "rename" || kind === "merge_target";
}

/** Apply approved override rows. Never sets official_verified without one. */
export function applyApprovedDirectoryOverrides(
  rows: CompanyDirectoryRow[],
  overrides: DirectoryOverrideRow[],
  options: { includeHidden?: boolean } = {},
): CompanyDirectoryRow[] {
  const includeHidden = options.includeHidden === true;
  const bySlug = new Map(overrides.map((row) => [row.company_slug, row]));
  const result: CompanyDirectoryRow[] = [];
  for (const row of rows) {
    const override = bySlug.get(row.company_slug);
    if (!override) {
      result.push({
        ...row,
        official_verified: false,
        official_display_name: null,
        is_alias: false,
        is_hidden: false,
        canonical_company_slug: row.canonical_company_slug || row.company_slug,
      });
      continue;
    }
    if (override.override_kind === "hide" && !includeHidden) continue;
    const official = isOfficialOverrideKind(override.override_kind);
    result.push({
      ...row,
      official_verified: official,
      official_display_name: official ? override.display_name || row.company_name : null,
      is_alias: override.override_kind === "alias",
      is_hidden: override.override_kind === "hide",
      canonical_company_slug: override.canonical_slug || row.company_slug,
    });
  }
  return result;
}

/**
 * Copy optional official profile fields onto rows that are already verified
 * by an approved override. This never flips official_verified by itself.
 */
export function mergeOfficialCompanyProfiles(
  rows: CompanyDirectoryRow[],
  official: OfficialCompanyOverlay[],
): CompanyDirectoryRow[] {
  const officialBySlug = new Map(official.map((profile) => [profile.company_slug, profile]));
  return rows.map((row) => {
    if (!row.official_verified) return row;
    const profile = officialBySlug.get(row.company_slug);
    if (!profile) return row;
    return {
      ...row,
      official_display_name: row.official_display_name || profile.display_name,
      official_company_type: profile.company_type,
      official_description: profile.description,
      official_logo_url: profile.logo_url,
      official_country: profile.country,
      official_city: profile.city,
      official_therapeutic_areas: profile.therapeutic_areas,
      official_product_categories: profile.product_categories,
      official_capabilities: profile.capabilities,
    };
  });
}

export function resetCompanyDirectoryCacheForTests() {
  catalogMedicines = null;
  catalogPromise = null;
  aggregatedCache = null;
}

export async function loadCatalogMedicines(): Promise<CatalogMedicine[]> {
  if (catalogMedicines && catalogMedicines.length > 0) return catalogMedicines;
  if (catalogPromise) return catalogPromise;
  catalogPromise = (async () => {
    try {
      const response = await fetch("/data/egyptian-medicines-dataset.json");
      const data = await response.json();
      if (data && Array.isArray(data.medicines) && data.medicines.length > 0) {
        catalogMedicines = data.medicines as CatalogMedicine[];
        aggregatedCache = null;
        return catalogMedicines;
      }
    } catch {
      /* use the bundled copy */
    }
    try {
      const mod = await import("@/data/egyptian-medicines-dataset.json");
      const data = ((mod as { default?: { medicines?: CatalogMedicine[] } }).default ?? mod) as { medicines?: CatalogMedicine[] };
      catalogMedicines = data.medicines || [];
    } catch {
      catalogMedicines = [];
    }
    aggregatedCache = null;
    return catalogMedicines || [];
  })();
  return catalogPromise;
}

async function loadAggregatedCompanies(): Promise<CompanyDirectoryRow[]> {
  if (aggregatedCache && aggregatedCache.length > 0) return aggregatedCache;
  const medicines = await loadCatalogMedicines();
  aggregatedCache = aggregateCompaniesFromMedicines(medicines);
  return aggregatedCache;
}

export async function fetchCompanyDirectoryPage(
  options: CompanyDirectoryPageOptions = {},
): Promise<CompanyDirectoryRow[]> {
  const companies = await loadAggregatedCompanies();
  const rows = pageCompanyDirectory(companies, options);
  if (!options.includeOfficialProfiles || rows.length === 0) return rows;
  try {
    const { listApprovedDirectoryOverrides } = await import("@/lib/company-directory-admin");
    const overrides = await listApprovedDirectoryOverrides(rows.map((row) => row.company_slug));
    const governed = applyApprovedDirectoryOverrides(rows, overrides, { includeHidden: false });
    const verifiedSlugs = governed.filter((row) => row.official_verified).map((row) => row.company_slug);
    if (verifiedSlugs.length === 0) return governed;
    try {
      const { fetchVerifiedCompaniesBySlugs } = await import("@/lib/company-workspace-catalog");
      const official = await fetchVerifiedCompaniesBySlugs(verifiedSlugs);
      return mergeOfficialCompanyProfiles(governed, official);
    } catch {
      return governed;
    }
  } catch {
    return rows.map((row) => ({ ...row, official_verified: false }));
  }
}

export type DirectoryDuplicateCandidate = {
  left_slug: string;
  left_name: string;
  left_products: number;
  left_official: boolean;
  right_slug: string;
  right_name: string;
  right_products: number;
  right_official: boolean;
  match_reason: string;
  score: number;
};

function compactName(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/\b(company|co|ltd|inc|sae|s\.a\.e)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

/** Bounded in-memory suggestions from already-loaded catalog rows. */
export function suggestCompanyDuplicateCandidates(
  rows: Array<Pick<CompanyDirectoryRow, "company_slug" | "company_name" | "product_count" | "official_verified">>,
  options: { limit?: number; maxRows?: number } = {},
): DirectoryDuplicateCandidate[] {
  const limit = Math.min(Math.max(options.limit || 100, 1), 100);
  const maxRows = Math.min(options.maxRows || 400, 800);
  const list = [...rows]
    .sort((a, b) => (b.product_count || 0) - (a.product_count || 0))
    .slice(0, maxRows);
  const candidates: DirectoryDuplicateCandidate[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const left = list[i];
    const leftKey = compactName(left.company_name || left.company_slug);
    if (leftKey.length < 3) continue;
    for (let j = i + 1; j < list.length; j += 1) {
      const right = list[j];
      const rightKey = compactName(right.company_name || right.company_slug);
      if (rightKey.length < 3) continue;
      let score = 0;
      let match_reason = "";
      if (leftKey === rightKey) {
        score = 100;
        match_reason = "same_normalized_name";
      } else if (leftKey.startsWith(rightKey) || rightKey.startsWith(leftKey)) {
        score = 80;
        match_reason = "prefix_name";
      } else if (leftKey.includes(rightKey) || rightKey.includes(leftKey)) {
        score = 60;
        match_reason = "contained_name";
      }
      if (!score) continue;
      candidates.push({
        left_slug: left.company_slug,
        left_name: left.company_name,
        left_products: left.product_count || 0,
        left_official: Boolean(left.official_verified),
        right_slug: right.company_slug,
        right_name: right.company_name,
        right_products: right.product_count || 0,
        right_official: Boolean(right.official_verified),
        match_reason,
        score,
      });
    }
  }
  return candidates.sort((a, b) => b.score - a.score || b.left_products - a.left_products).slice(0, limit);
}

