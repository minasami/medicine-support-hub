import { useRoute } from "wouter";
import { parseMedicineAlternativesId } from "@/lib/medicine-alternatives";
import MedicineAlternativesPage from "@/pages/medicine-alternatives";
import RelatedProductsPage from "@/pages/related-products";

/** Numeric /alternatives/:id is a per-medicine page; other values stay class collections. */
export default function AlternativesRoute() {
  const [, params] = useRoute("/alternatives/:value");
  const canonicalId = parseMedicineAlternativesId(params?.value);
  if (canonicalId) return <MedicineAlternativesPage key={canonicalId} canonicalId={canonicalId} />;
  return <RelatedProductsPage />;
}
