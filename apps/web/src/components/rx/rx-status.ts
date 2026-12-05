/** Patient-facing wording for the status values the rx collections actually store. */
export const ORDER_STATUS_LABELS: Record<string, { en: string; ar: string }> = {
  sent: { en: "Sent to pharmacies", ar: "أُرسل إلى الصيدليات" },
  pharmacy_reviewing: { en: "Pharmacy reviewing", ar: "الصيدلية تراجع الطلب" },
  quoted: { en: "Quote received", ar: "وصل عرض سعر" },
  confirmed: { en: "Confirmed", ar: "مؤكد" },
  ready: { en: "Ready", ar: "جاهز" },
  delivered: { en: "Delivered", ar: "تم التسليم" },
  cancelled: { en: "Cancelled", ar: "ملغي" },
};

export const PRESCRIPTION_STATUS_LABELS: Record<string, { en: string; ar: string }> = {
  pending: { en: "Received", ar: "تم الاستلام" },
  parsed: { en: "Read by the assistant", ar: "قُرئت بالمساعد" },
  review: { en: "Needs your review", ar: "تحتاج مراجعتك" },
  ordered: { en: "Sent to pharmacies", ar: "أُرسلت إلى الصيدليات" },
  done: { en: "Completed", ar: "مكتمل" },
};

export const statusLabel = (map: Record<string, { en: string; ar: string }>, value: string | undefined) => {
  const hit = value ? map[value] : undefined;
  return hit ?? { en: value || "—", ar: value || "—" };
};
