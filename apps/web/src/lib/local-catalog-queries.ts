/** Public catalog queries answered from the signed on-device catalog (no Appwrite database reads). */
import { getLocalCatalogOrNull, type CatalogRow } from "./local-catalog";
import { normalizeCompanyName } from "./search-engine";
import { encyclopediaProductUrl } from "./catalog-links";

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function rowMatchesCompany(row: CatalogRow, companySlug: string): boolean {
  const slug = slugify(companySlug);
  if (!slug) return false;
  if (row.company_slug && slugify(String(row.company_slug)) === slug) return true;
  const target = normalizeCompanyName(companySlug.replace(/-/g, " "));
  if (!target) return false;
  for (const field of ["manufacturer", "toll_manufacturer"]) {
    const value = row[field];
    if (!value) continue;
    const key = normalizeCompanyName(String(value));
    if (key && (key === target || (target.length >= 4 && key.startsWith(target)))) return true;
  }
  return false;
}

/** Same shape the company page expects from `company_medicine_portfolio_page`, or null if no catalog. */
export async function companyPortfolioFromLocalCatalog(companySlug: string, query: string, limit: number, offset: number) {
  const snapshot = await getLocalCatalogOrNull();
  if (!snapshot) return null;
  const q = query.trim().toLowerCase();
  const matches = snapshot.medicines.filter(row => rowMatchesCompany(row, companySlug) && (!q ||
    String(row.name_en || "").toLowerCase().includes(q) || String(row.name_ar || "").includes(query.trim()) ||
    String(row.scientific_name || "").toLowerCase().includes(q)));
  matches.sort((a, b) => String(a.name_en || "").localeCompare(String(b.name_en || "")) || a.canonical_id - b.canonical_id);
  return matches.slice(offset, offset + limit).map(row => ({
    id: String(row.canonical_id),
    canonical_id: row.canonical_id,
    product_name: String(row.name_en || row.name_ar || ""),
    name_en: String(row.name_en || ""),
    name_ar: String(row.name_ar || ""),
    product_url: encyclopediaProductUrl({ nameEn: String(row.name_en || ""), nameAr: String(row.name_ar || ""),
      canonicalId: row.canonical_id, idSource: "live_db" }),
    disease_name: String(row.category || row.drug_class || "") || null,
    final_price: row.current_price_egp != null ? Number(row.current_price_egp) : null,
    current_price_egp: row.current_price_egp != null ? Number(row.current_price_egp) : null,
    price_currency: "EGP",
    prescription_required: null,
    drug_variant: String(row.strength || row.dosage_form || row.scientific_name || "") || null,
    company_name: String(row.manufacturer || ""),
    manufacturer: String(row.manufacturer || ""),
    company_slug: companySlug,
    generic_name: String(row.scientific_name || ""),
    scientific_name: String(row.scientific_name || ""),
    image_url: String(row.image_url || ""),
    total_count: matches.length,
  }));
}
