/**
 * Bridge from a prescription's medicine rows to the interaction checker.
 *
 * A prescription is free text: an OCR reading or a name the patient typed. The checker needs a
 * subject key, which comes from the catalogue's scientific name when the row resolves to a catalogue
 * medicine, and from the typed name itself when it does not. Nothing here decides whether a
 * combination is safe — it only assembles the items, and an item that resolves to nothing ends up
 * in `uncovered`, which the UI reports as "not yet in our interaction sources".
 */
import { medicineItem, type CheckerItem } from "./core.ts";

/** The fields of a prescription item this module needs (PrescriptionItemDoc satisfies it). */
export interface PrescriptionRow {
  $id: string;
  drug_name?: string | null;
}

export interface ResolvedMedicine {
  /** Catalogue scientific name, e.g. "Paracetamol + Pseudoephedrine". */
  scientificName: string | null;
  /** Catalogue display name, used as the label when it is available. */
  label?: string | null;
}

export const MAX_PRESCRIPTION_ITEMS = 20;

/**
 * One checker item per distinct medicine name. Blanks are skipped, repeats are dropped, and the
 * list is capped so a long prescription cannot flood the checker.
 */
export function prescriptionCheckerItems(
  rows: readonly PrescriptionRow[],
  resolve: (name: string) => ResolvedMedicine | null | undefined,
): CheckerItem[] {
  const out: CheckerItem[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (out.length >= MAX_PRESCRIPTION_ITEMS) break;
    const name = String(row.drug_name || "").trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const hit = resolve(name);
    const label = (hit?.label || "").trim() || name;
    out.push(medicineItem(`rx:${row.$id}`, label, hit?.scientificName || name));
  }
  return out;
}
