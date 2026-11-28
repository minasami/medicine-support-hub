import type { InteractionKind } from "./types.ts";

/** English names for interaction kinds (the UI has its own Arabic/English labels). */
export function kindLabel(k: InteractionKind): string {
  switch (k) {
    case "drug_drug": return "Medicine + medicine";
    case "drug_food": return "Medicine + food or drink";
    case "drug_alcohol": return "Medicine + alcohol";
    case "drug_supplement": return "Medicine + supplement or herb";
    case "drug_condition": return "Medicine + health condition";
    case "drug_lab": return "Medicine + lab test";
  }
}
