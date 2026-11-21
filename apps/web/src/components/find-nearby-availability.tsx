import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { MapPin } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import {
  createConnectorInquiry,
  listAvailability,
  type AvailabilityRow,
} from "@/lib/connector-service";

type SortKey = "nearest" | "discount" | "expiry";

function rowKey(row: AvailabilityRow) {
  return `${row.provider.$id}:${row.lot.$id}`;
}

function formatKm(km: number | null | undefined, ar: boolean) {
  if (km == null || Number.isNaN(km)) return ar ? "المسافة غير متاحة" : "Distance unknown";
  if (km < 1) return ar ? `${Math.round(km * 1000)} م` : `${Math.round(km * 1000)} m`;
  return ar ? `${km.toFixed(1)} كم` : `${km.toFixed(1)} km`;
}

function formatUpdated(iso: string | undefined, ar: boolean) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return ar ? `آخر تحديث: ${d.toLocaleString("ar-EG")}` : `Last updated: ${d.toLocaleString()}`;
}

function formatExpiry(iso: string | null | undefined, ar: boolean) {
  if (!iso) return ar ? "تاريخ الانتهاء غير مذكور" : "Expiry not listed";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return ar ? `انتهاء: ${d.toLocaleDateString("ar-EG")}` : `Expiry: ${d.toLocaleDateString()}`;
}

export const EDA_REFERRAL_NOTE_EN =
  "This is not an online sale of medicine. MedS Hub does not sell or dispense medicines. If a licensed provider is listed, you can send an inquiry; any sale happens only at that licensed pharmaceutical institution, in line with EDA statements that medicines should be bought from licensed pharmacies and that electronic sale of medicine is not permitted.";

export const EDA_REFERRAL_NOTE_AR =
  "هذه ليست عملية بيع للدواء عبر الإنترنت. لا يبيع MedS Hub الأدوية ولا يصرفها. إذا ظهر مقدم خدمة مرخّص يمكنك إرسال استفسار؛ وأي بيع يتم فقط لدى تلك المؤسسة الصيدلية المرخّصة، بما يتفق مع تصريحات هيئة الدواء بأن شراء الدواء يكون من الصيدليات المرخّصة وأن البيع الإلكتروني للدواء غير مسموح.";

export function FindNearbyAvailability({
  medicineId,
  skuLabel,
  compact = false,
  allowB2BFilters = false,
}: {
  medicineId?: string;
  skuLabel?: string;
  compact?: boolean;
  allowB2BFilters?: boolean;
}) {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const { isAuthenticated } = usePatientAuth();
  const [open, setOpen] = useState(!compact);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<AvailabilityRow[]>([]);
  const [empty, setEmpty] = useState(false);
  const [sort, setSort] = useState<SortKey>("nearest");
  const [origin, setOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});

  const load = async (coords = origin, nextSort = sort) => {
    setLoading(true);
    setError(null);
    try {
      const result = await listAvailability({
        medicine_id: medicineId,
        origin_lat: coords?.lat,
        origin_lng: coords?.lng,
        sort: nextSort,
        privileged: allowB2BFilters,
      });
      setRows(result.rows || []);
      setEmpty(Boolean(result.empty) || (result.rows || []).length === 0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not load availability.", "تعذّر تحميل التوافر."));
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, medicineId]);

  const requestLocation = () => {
    if (!navigator.geolocation) {
      setError(t("Geolocation is not available in this browser.", "تحديد الموقع غير متاح في هذا المتصفح."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setOrigin(coords);
        void load(coords, sort);
      },
      () => {
        setError(t("Could not read your location. You can still browse the list.", "تعذّر قراءة موقعك. يمكنك تصفح القائمة رغم ذلك."));
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  };

  const changeSort = (next: SortKey) => {
    setSort(next);
    void load(origin, next);
  };

  const sendInquiry = async (event: FormEvent, row: AvailabilityRow, buyerType: "b2c" | "b2b") => {
    event.preventDefault();
    event.stopPropagation();
    if (!isAuthenticated) return;
    const key = rowKey(row);
    setSendingId(key);
    setError(null);
    try {
      await createConnectorInquiry({
        provider_id: row.provider.$id,
        buyer_type: buyerType,
        medicine_id: medicineId || row.lot.medicine_id,
        product_class: row.lot.product_class,
        lot_id: row.lot.$id,
        items: [
          {
            medicine_id: medicineId || row.lot.medicine_id,
            sku_label: skuLabel || row.lot.sku_label,
            quantity: 1,
            product_class: row.lot.product_class,
            lot_id: row.lot.$id,
          },
        ],
        message: drafts[key] || "",
      });
      setSentIds((current) => ({ ...current, [key]: true }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not send the inquiry.", "تعذّر إرسال الاستفسار."));
    } finally {
      setSendingId(null);
    }
  };

  const note = ar ? EDA_REFERRAL_NOTE_AR : EDA_REFERRAL_NOTE_EN;
  const filters = useMemo(() => allowB2BFilters, [allowB2BFilters]);

  return (
    <Card className={compact ? "shadow-none border-emerald-200/70" : ""}>
      <CardHeader className="space-y-2 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold">
            {t("Find nearby", "ابحث عن الأقرب")}
          </CardTitle>
          {compact ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-8"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setOpen((value) => !value);
              }}
            >
              {open ? t("Hide", "إخفاء") : t("Find nearby", "ابحث عن الأقرب")}
            </Button>
          ) : null}
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">{note}</p>
      </CardHeader>
      {open ? (
        <CardContent className="space-y-3 p-3 pt-0 sm:p-4 sm:pt-0">
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={requestLocation}>
              <MapPin className="me-1 h-3.5 w-3.5" />
              {t("Use my location", "استخدم موقعي")}
            </Button>
            {filters ? (
              <>
                <Button type="button" size="sm" variant={sort === "nearest" ? "default" : "outline"} onClick={() => changeSort("nearest")}>
                  {t("Nearest", "الأقرب")}
                </Button>
                <Button type="button" size="sm" variant={sort === "discount" ? "default" : "outline"} onClick={() => changeSort("discount")}>
                  {t("Best discount", "أفضل خصم")}
                </Button>
                <Button type="button" size="sm" variant={sort === "expiry" ? "default" : "outline"} onClick={() => changeSort("expiry")}>
                  {t("Expiry date", "تاريخ الانتهاء")}
                </Button>
              </>
            ) : null}
          </div>
          {error ? (
            <Alert>
              <AlertDescription className="text-sm">{error}</AlertDescription>
            </Alert>
          ) : null}
          {loading ? (
            <p className="text-sm text-muted-foreground">{t("Loading availability…", "جاري تحميل التوافر…")}</p>
          ) : empty ? (
            <p className="text-sm text-muted-foreground">
              {t(
                "No onboarded providers have shared availability for this product yet.",
                "لا يوجد مقدمو خدمة مُدرَجون شاركوا توافر هذا المنتج بعد.",
              )}
            </p>
          ) : (
            <ul className="space-y-3">
              {rows.map((row) => (
                <li key={`${row.provider.$id}-${row.lot.$id}`} className="rounded-xl border border-border/70 p-3 space-y-1.5">
                  <p className="text-sm font-semibold">{row.provider.display_name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {row.provider.role} · {row.provider.city}
                    {row.provider.area ? ` · ${row.provider.area}` : ""} · {formatKm(row.provider.distance_km, ar)}
                  </p>
                  <p className="text-[11px]">
                    {row.lot.sku_label}
                    {filters && row.lot.quantity != null ? ` · ${t("Qty", "الكمية")}: ${row.lot.quantity}` : ""}
                    {filters && row.lot.discount_percent != null
                      ? ` · ${t("Discount", "الخصم")}: ${row.lot.discount_percent}%`
                      : ""}
                    {filters && row.lot.price != null ? ` · ${t("Price", "السعر")}: ${row.lot.price}` : ""}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {formatExpiry(row.lot.expiry, ar)} · {formatUpdated(row.lot.updated_at, ar)}
                  </p>
                  {row.provider.contact_phone || row.provider.contact_whatsapp ? (
                    <p className="text-[11px] text-muted-foreground">
                      {row.provider.contact_phone ? `${t("Phone", "هاتف")}: ${row.provider.contact_phone}` : ""}
                      {row.provider.contact_whatsapp
                        ? `${row.provider.contact_phone ? " · " : ""}WhatsApp: ${row.provider.contact_whatsapp}`
                        : ""}
                    </p>
                  ) : null}
                  {isAuthenticated ? (
                    <form className="space-y-2" onSubmit={(event) => sendInquiry(event, row, filters ? "b2b" : "b2c")}>
                      {sentIds[rowKey(row)] ? (
                        <p className="text-xs text-emerald-700">
                          {t("Inquiry sent. This is not a purchase.", "تم إرسال الاستفسار. هذا ليس شراءً.")}
                        </p>
                      ) : (
                        <>
                          <Textarea
                            value={drafts[rowKey(row)] || ""}
                            onChange={(event) =>
                              setDrafts((current) => ({ ...current, [rowKey(row)]: event.target.value }))
                            }
                            rows={2}
                            placeholder={t("Optional message to the provider", "رسالة اختيارية لمقدم الخدمة")}
                          />
                          <Button type="submit" size="sm" disabled={sendingId === rowKey(row)}>
                            {t("Send inquiry", "إرسال استفسار")}
                          </Button>
                        </>
                      )}
                    </form>
                  ) : (
                    <p className="text-xs">
                      <Link href="/login" className="text-sky-700 underline-offset-4 hover:underline">
                        {t("Sign in to send an inquiry. No online checkout.", "سجّل الدخول لإرسال استفسار. لا يوجد دفع عبر الموقع.")}
                      </Link>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      ) : null}
    </Card>
  );
}
