import { useRoute } from "wouter";
import MedicineDetailPage from "./medicine-detail-page";
import { MedicineObservedCompanionsPanel } from "@/components/medicine-observed-companions-panel";

const DETAIL_PATHS = [
  "/medicines/:id",
  "/drug/:id",
  "/catalog/:id",
  "/medicine/:id",
];

export default function MedicineDetail() {
  let catalogId = "";
  for (const path of DETAIL_PATHS) {
    const [ok, params] = useRoute(path);
    if (ok && params?.id) catalogId = params.id;
  }
  return (
    <>
      <MedicineDetailPage />
      <MedicineObservedCompanionsPanel catalogId={catalogId} />
    </>
  );
}
