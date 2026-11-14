/**
 * Public read of one approved company listing.
 * Pending rows are not in company_verified_medicine_products.
 * A missing collection returns null so the existing catalog lookup stays the product page.
 */

import { fetchApprovedWorkspaceProduct } from "@/lib/company-workspace-catalog";

export type ApprovedCompanyProduct = {
  id: string;
  canonical_id: number;
  name_en: string;
  name_ar: string | null;
  scientific_name: string | null;
  manufacturer: string | null;
  dosage_form: string | null;
  strength: string | null;
  pack_size: string | null;
  image_url: string | null;
  eda_registration_number: string | null;
  description: string | null;
  is_hidden: false;
  merged_into_id: null;
  merged_into_canonical_id: null;
  lifecycle_status: "published";
  source_kind: "company_workspace";
  $createdAt: string;
  visibility_source: "cloud";
  id_source: "company_workspace";
};

export async function fetchApprovedCompanyProduct(
  canonicalId: number,
): Promise<ApprovedCompanyProduct | null> {
  const row = await fetchApprovedWorkspaceProduct(canonicalId);
  if (!row) return null;
  const details = [
    row.strength ? `Strength: ${row.strength}` : "",
    row.pack_size ? `Pack size: ${row.pack_size}` : "",
    row.eda_registration_number ? `EDA registration: ${row.eda_registration_number}` : "",
  ].filter(Boolean);
  return {
    id: String(row.canonical_id),
    canonical_id: row.canonical_id,
    name_en: row.name_en,
    name_ar: row.name_ar,
    scientific_name: row.scientific_name,
    manufacturer: row.manufacturer,
    dosage_form: row.dosage_form,
    strength: row.strength,
    pack_size: row.pack_size,
    image_url: row.image_url,
    eda_registration_number: row.eda_registration_number,
    description: details.join(". ") || null,
    is_hidden: false,
    merged_into_id: null,
    merged_into_canonical_id: null,
    lifecycle_status: "published",
    source_kind: "company_workspace",
    $createdAt: row.approved_at,
    visibility_source: "cloud",
    id_source: "company_workspace",
  };
}
