/**
 * Company product drafts, CSV preview, and the starter cap label.
 *
 * The cap that is enforced is the company's product_limit from Supabase
 * (default company_starter_product_limit(), which is 50). STARTER_PRODUCT_LIMIT
 * is only the same default for labels before the server answers.
 * Identity keys mirror private.normalize_medicine_identity: lower case, then
 * non-letters and non-digits become spaces.
 */

export const STARTER_PRODUCT_LIMIT = 50;
export const MAX_IMPORT_ROWS = 200;

export const PRODUCT_CSV_HEADERS = [
  "brand_name_en",
  "brand_name_ar",
  "scientific_name",
  "strength",
  "dosage_form",
  "pack_size",
  "eda_registration_number",
  "image_url",
] as const;

export const PRODUCT_CSV_TEMPLATE = [
  PRODUCT_CSV_HEADERS.join(","),
  "# Delete rows that start with #. Required: brand_name_en, scientific_name, strength, dosage_form, pack_size.",
  "# Example Brand,اسم المثال,Paracetamol,500 mg,Tablet,20 tablets,EDA-12345,https://example.com/pack.jpg",
  "",
].join("\n");

export type CompanyProductDraft = {
  brand_name_en: string;
  brand_name_ar: string;
  scientific_name: string;
  strength: string;
  dosage_form: string;
  pack_size: string;
  eda_registration_number: string;
  image_url: string;
};

export type ProductIssue =
  | "brand_required"
  | "scientific_required"
  | "strength_required"
  | "dosage_form_required"
  | "pack_size_required"
  | "brand_ar_long"
  | "image_url_invalid"
  | "eda_invalid"
  | "duplicate_in_file"
  | "duplicate_existing"
  | "over_limit";

export type ParsedProductRow = {
  rowNumber: number;
  draft: CompanyProductDraft;
  issues: ProductIssue[];
  identityKey: string;
  duplicateOfRow?: number;
};

const HEADER_ALIASES: Record<string, keyof CompanyProductDraft> = {
  "brand name en": "brand_name_en",
  "brand name": "brand_name_en",
  brand: "brand_name_en",
  "name en": "brand_name_en",
  "commercial name en": "brand_name_en",
  brand_name_en: "brand_name_en",
  "brand name ar": "brand_name_ar",
  "arabic name": "brand_name_ar",
  "name ar": "brand_name_ar",
  brand_name_ar: "brand_name_ar",
  "scientific name": "scientific_name",
  scientific: "scientific_name",
  "active ingredient": "scientific_name",
  ingredient: "scientific_name",
  inn: "scientific_name",
  scientific_name: "scientific_name",
  strength: "strength",
  "dosage form": "dosage_form",
  form: "dosage_form",
  dosage_form: "dosage_form",
  "pack size": "pack_size",
  pack: "pack_size",
  pack_size: "pack_size",
  "eda registration number": "eda_registration_number",
  eda: "eda_registration_number",
  registration: "eda_registration_number",
  "registration number": "eda_registration_number",
  eda_registration_number: "eda_registration_number",
  "image url": "image_url",
  image: "image_url",
  image_url: "image_url",
};

const EDA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9./-]{0,63}$/;
const HTTPS_URL = /^https:\/\/\S+$/;

export function normalizeProductToken(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function productIdentityKey(draft: Pick<
  CompanyProductDraft,
  "brand_name_en" | "scientific_name" | "strength" | "dosage_form" | "pack_size"
>): string {
  return [
    normalizeProductToken(draft.brand_name_en),
    normalizeProductToken(draft.scientific_name),
    normalizeProductToken(draft.strength),
    normalizeProductToken(draft.dosage_form),
    normalizeProductToken(draft.pack_size),
  ].join("|");
}

export function emptyProductDraft(): CompanyProductDraft {
  return {
    brand_name_en: "",
    brand_name_ar: "",
    scientific_name: "",
    strength: "",
    dosage_form: "",
    pack_size: "",
    eda_registration_number: "",
    image_url: "",
  };
}

export function validateProductDraft(draft: CompanyProductDraft): ProductIssue[] {
  const issues: ProductIssue[] = [];
  const brand = draft.brand_name_en.trim();
  const scientific = draft.scientific_name.trim();
  const strength = draft.strength.trim();
  const dosage = draft.dosage_form.trim();
  const pack = draft.pack_size.trim();
  const arabic = draft.brand_name_ar.trim();
  const eda = draft.eda_registration_number.trim();
  const image = draft.image_url.trim();
  if (brand.length < 2 || brand.length > 200) issues.push("brand_required");
  if (scientific.length < 2 || scientific.length > 300) issues.push("scientific_required");
  if (strength.length < 1 || strength.length > 80) issues.push("strength_required");
  if (dosage.length < 1 || dosage.length > 80) issues.push("dosage_form_required");
  if (pack.length < 1 || pack.length > 80) issues.push("pack_size_required");
  if (arabic.length > 200) issues.push("brand_ar_long");
  if (eda && !EDA_PATTERN.test(eda)) issues.push("eda_invalid");
  if (image && (image.length > 500 || !HTTPS_URL.test(image))) issues.push("image_url_invalid");
  return issues;
}

export function productCounterLabel(used: number, limit: number): string {
  const safeUsed = Number.isFinite(used) ? Math.max(0, Math.floor(used)) : 0;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : STARTER_PRODUCT_LIMIT;
  return `${safeUsed} of ${safeLimit} products`;
}

export function isProductLimitReached(used: number, limit: number): boolean {
  return used >= limit;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function headerKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\uFEFF/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function draftFromCells(cells: string[], columns: (keyof CompanyProductDraft | null)[]): CompanyProductDraft {
  const draft = emptyProductDraft();
  columns.forEach((field, index) => {
    if (!field) return;
    draft[field] = cells[index] || "";
  });
  return draft;
}

export function parseCompanyProductCsv(
  text: string,
  existingKeys: Iterable<string>,
  remainingSlots: number,
): { rows: ParsedProductRow[]; headerIssues: string[] } {
  const source = String(text || "").replace(/^\uFEFF/, "");
  const lines = source.split(/\r?\n/);
  const headerIssues: string[] = [];
  let headerIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    headerIndex = i;
    break;
  }
  if (headerIndex < 0) {
    return { rows: [], headerIssues: ["missing_header"] };
  }

  const headerCells = splitCsvLine(lines[headerIndex]);
  const columns = headerCells.map((cell) => HEADER_ALIASES[headerKey(cell)] || null);
  const present = new Set(columns.filter(Boolean));
  for (const required of ["brand_name_en", "scientific_name", "strength", "dosage_form", "pack_size"] as const) {
    if (!present.has(required)) headerIssues.push(`missing_${required}`);
  }
  if (headerIssues.length) return { rows: [], headerIssues };

  const existing = new Set(existingKeys);
  const seen = new Map<string, number>();
  const rows: ParsedProductRow[] = [];
  let slots = Math.max(0, remainingSlots);

  for (let i = headerIndex + 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;
    if (rows.length >= MAX_IMPORT_ROWS) {
      headerIssues.push("too_many_rows");
      break;
    }
    const draft = draftFromCells(splitCsvLine(raw), columns);
    const issues = validateProductDraft(draft);
    const identityKey = productIdentityKey(draft);
    let duplicateOfRow: number | undefined;
    if (!issues.length) {
      if (seen.has(identityKey)) {
        issues.push("duplicate_in_file");
        duplicateOfRow = seen.get(identityKey);
      } else if (existing.has(identityKey)) {
        issues.push("duplicate_existing");
      } else if (slots <= 0) {
        issues.push("over_limit");
      } else {
        slots -= 1;
        seen.set(identityKey, i + 1);
      }
      if (!seen.has(identityKey)) seen.set(identityKey, i + 1);
    }
    rows.push({ rowNumber: i + 1, draft, issues, identityKey, duplicateOfRow });
  }

  return { rows, headerIssues };
}

export function importableProductRows(rows: ParsedProductRow[]): ParsedProductRow[] {
  return rows.filter((row) => row.issues.length === 0);
}
