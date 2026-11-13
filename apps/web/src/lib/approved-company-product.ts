/**
 * Public read of one approved company listing.
 * Pending rows are not returned by approved_company_product_page.
 * Missing Supabase config or a missing migration returns null so the
 * existing catalog lookup stays the product page.
 */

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

function supabasePublic() {
  const url = String(import.meta.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const key = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "");
  if (!url || !key) return null;
  return { url, key };
}

export async function fetchApprovedCompanyProduct(
  canonicalId: number,
): Promise<ApprovedCompanyProduct | null> {
  const config = supabasePublic();
  const id = Number(canonicalId);
  if (!config || !Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const response = await fetch(
      `${config.url}/rest/v1/rpc/approved_company_product_page?p_canonical_id=${id}`,
      {
        headers: {
          Accept: "application/json",
          apikey: config.key,
          Authorization: `Bearer ${config.key}`,
        },
      },
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<Record<string, unknown>>;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || Number(row.canonical_id) !== id) return null;
    const name = String(row.name_en || "").trim();
    if (name.length < 2) return null;
    const strength = row.strength ? String(row.strength) : null;
    const pack = row.pack_size ? String(row.pack_size) : null;
    const eda = row.eda_registration_number ? String(row.eda_registration_number) : null;
    const details = [
      strength ? `Strength: ${strength}` : "",
      pack ? `Pack size: ${pack}` : "",
      eda ? `EDA registration: ${eda}` : "",
    ].filter(Boolean);
    return {
      id: String(id),
      canonical_id: id,
      name_en: name,
      name_ar: row.name_ar ? String(row.name_ar) : null,
      scientific_name: row.scientific_name ? String(row.scientific_name) : null,
      manufacturer: row.manufacturer ? String(row.manufacturer) : null,
      dosage_form: row.dosage_form ? String(row.dosage_form) : null,
      strength,
      pack_size: pack,
      image_url: row.image_url ? String(row.image_url) : null,
      eda_registration_number: eda,
      description: details.join(". ") || null,
      is_hidden: false,
      merged_into_id: null,
      merged_into_canonical_id: null,
      lifecycle_status: "published",
      source_kind: "company_workspace",
      $createdAt: String(row.approved_at || "2026-11-13T00:00:00.000Z"),
      visibility_source: "cloud",
      id_source: "company_workspace",
    };
  } catch {
    return null;
  }
}
