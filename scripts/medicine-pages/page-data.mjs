/**
 * The facts a medicine page may state, taken from one catalogue row and nothing else.
 * Every field here is a stored value on the row; nothing is derived from outside the
 * catalogue and nothing is invented. `form` is the form the product's own name states.
 */
import { formFromName, hasText, hasIngredient } from "./quality-bar.mjs";

/**
 * The catalogue records a manufacturing chain as "MANUFACTURER > LOCAL AGENT".
 * The source uses the first segment as the manufacturer (egyptdwa lists "MUP" as the
 * manufacturer of the Amoxil/Augmentin family, which the catalogue records as
 * "MUP > SMITHKLINE BEECHAM"), so the first segment is the manufacturer and the rest is
 * the local agent or distributor. A row without the separator has no agent at all; an
 * empty first segment (" > CIRA PHARMA") is read as a manufacturer with no agent.
 */
export function splitManufacturer(value) {
  if (!hasText(value)) return { manufacturer: null, localAgent: null };
  const parts = String(value)
    .split(">")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return { manufacturer: null, localAgent: null };
  if (parts.length === 1) return { manufacturer: parts[0], localAgent: null };
  return { manufacturer: parts[0], localAgent: parts.slice(1).join(" > ") };
}

export function pageFacts(row) {
  const form = formFromName(row);
  return {
    id: Number(row.canonical_id),
    name_en: hasText(row.name_en) ? String(row.name_en).trim() : null,
    name_ar: hasText(row.name_ar) ? String(row.name_ar).trim() : null,
    ingredient: hasIngredient(row.scientific_name) ? String(row.scientific_name).trim() : null,
    strength: hasText(row.strength) ? String(row.strength).trim() : null,
    form: form?.label ?? null,
    form_family: form?.family ?? null,
    route: hasText(row.route) ? String(row.route).trim() : null,
    ...(() => {
      const { manufacturer, localAgent } = splitManufacturer(row.manufacturer);
      return { manufacturer, local_agent: localAgent };
    })(),
    company_slug: hasText(row.company_slug) ? String(row.company_slug).trim() : null,
    drug_class: hasText(row.drug_class) ? String(row.drug_class).trim() : null,
    category: hasText(row.category) ? String(row.category).trim() : null,
    price_egp: Number(row.current_price_egp) > 0 ? Number(row.current_price_egp) : null,
    tariff_egp: Number(row.official_tariff_egp) > 0 ? Number(row.official_tariff_egp) : null,
    price_source: hasText(row.price_source) ? String(row.price_source).trim() : null,
    source_url: /^https?:\/\//i.test(String(row.egyptdwa_source_url ?? ""))
      ? String(row.egyptdwa_source_url).trim()
      : null,
    image_url: hasText(row.image_url) ? String(row.image_url).trim() : null,
    barcode: hasText(row.barcode) ? String(row.barcode).trim() : null,
    updated_at: hasText(row.$updatedAt) ? String(row.$updatedAt) : null,
  };
}
