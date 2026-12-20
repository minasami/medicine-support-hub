/**
 * /b2b/register — pharmacy / distributor registration for the B2B pilot, plus "my requests".
 * Registrations start as pending and are verified only by an admin, one at a time (/admin/b2b).
 * MedS Hub is not a seller: requests are forwarded to companies; no checkout or payment.
 */
import { FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { executeB2B, type BuyerRequest } from "@/lib/b2b/client";
// Buyer accounts live on the AWS phase-2 API (app.b2b_buyers); order requests to companies are still
// read from the Appwrite pilot store below. The two are separate reads so one failing cannot block the other.
import { b2bOrders } from "@/lib/b2b/supplier-orders-client";
import { BUYER_TYPE_LABELS, type BuyerAccount } from "@/lib/b2b/supplier-orders";

/** The AWS buyer record knows two kinds: pharmacy and warehouse (the old pilot store called the second "distributor"). */
type BuyerType = "pharmacy" | "warehouse";
import { B2BDataUseNotice } from "@/components/b2b-data-use-notice";
import {
  B2B_CONSENT_VERSION,
  B2B_DATA_CONSENT_REQUIRED,
  FORWARD_NOTICE,
  STATUS_LABELS,
  isValidPhone,
  type OrderStatus,
} from "@/lib/b2b/rules";
import { loginNextHref } from "@/lib/auth-return";
import { B2B_REGISTER_PATH, CONNECTOR_BUSINESS_PATH } from "@/lib/b2b/nav";

const BUYER_STATUS: Record<string, [string, string]> = {
  pending: ["Pending review", "قيد المراجعة"],
  verified: ["Licence checked by MedS Hub", "تمت مراجعة الترخيص"],
  rejected: ["Not approved", "لم تتم الموافقة"],
};

export default function B2BRegisterPage() {
  const { t, language } = useLanguage();
  const { isAuthenticated } = usePatientAuth();
  usePageSeo({
    title: "B2B registration for pharmacies and distributors | MedS Hub",
    description:
      "Register a licensed pharmacy or distributor to send order requests to pharma companies. MedS Hub does not sell medicines.",
    canonicalPath: "/b2b/register",
  });
  const [buyer, setBuyer] = useState<BuyerAccount | null>(null);
  const [requests, setRequests] = useState<BuyerRequest[]>([]);
  const emptyForm = () => ({
    buyer_type: "pharmacy" as BuyerType,
    org_name: "",
    licence_number: "",
    phone: "",
    city: "",
    address: "",
    lat: "",
    lng: "",
    licence_declared: false,
    data_consent: false,
    website: "",
  });
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    setLoading(true);
    setLoadFailed(false);
    setError("");
    try {
      const me = await b2bOrders.me();
      setBuyer(me.buyer);
      if (me.buyer)
        setForm((f) => ({
          ...f,
          buyer_type: me.buyer!.buyer_type as BuyerType,
          org_name: me.buyer!.org_name,
          licence_number: me.buyer!.licence_number,
          phone: me.buyer!.phone,
          city: me.buyer!.city,
          address: me.buyer!.extra?.address || "",
          lat: me.buyer!.extra?.map_pin?.lat != null ? String(me.buyer!.extra.map_pin.lat) : "",
          lng: me.buyer!.extra?.map_pin?.lng != null ? String(me.buyer!.extra.map_pin.lng) : "",
        }));
    } catch (cause) {
      setLoadFailed(true);
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not load your registration.", "تعذّر تحميل التسجيل."),
      );
    } finally {
      setLoading(false);
    }
    // Order requests are still read from the pilot store; an empty or failed read must not block registering.
    try {
      const res = await executeB2B<{ requests: BuyerRequest[] }>("my_b2b_status");
      setRequests(res.requests || []);
    } catch {
      setRequests([]);
    }
  }
  useEffect(() => {
    if (!isAuthenticated) {
      // Signed out: drop the previous user's data so it can never show for the next account.
      setBuyer(null);
      setRequests([]);
      setForm(emptyForm());
      setLoadFailed(false);
      setError("");
      setMessage("");
      return;
    }
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (
      form.org_name.trim().length < 2 ||
      form.licence_number.trim().length < 3 ||
      form.city.trim().length < 2
    ) {
      return setError(
        t(
          "Fill in the business name, licence number and city.",
          "أكمل اسم النشاط ورقم الترخيص والمدينة.",
        ),
      );
    }
    if (!isValidPhone(form.phone))
      return setError(t("Enter a valid phone number.", "أدخل رقم هاتف صحيح."));
    if (!form.licence_declared)
      return setError(
        t(
          "Please confirm the licence declaration.",
          "يرجى تأكيد إقرار الترخيص.",
        ),
      );
    if (!form.data_consent) return setError(t(...B2B_DATA_CONSENT_REQUIRED));
    const pin =
      form.lat.trim() && form.lng.trim()
        ? { lat: Number(form.lat), lng: Number(form.lng) }
        : null;
    if (
      pin &&
      (!Number.isFinite(pin.lat) ||
        !Number.isFinite(pin.lng) ||
        Math.abs(pin.lat) > 90 ||
        Math.abs(pin.lng) > 180)
    )
      return setError(
        t(
          "The map pin is not a valid latitude and longitude. Clear it or use “Use my current location” again.",
          "إحداثيات الموقع غير صحيحة. امسحها أو استخدم «استخدم موقعي الحالي» مرة أخرى.",
        ),
      );
    // Honeypot: a filled hidden field means a bot. Answer exactly like a real submission, store nothing.
    if (form.website.trim()) {
      setMessage(
        t(
          "Registration sent. An admin will review your licence; until then companies see it as not yet checked.",
          "تم إرسال التسجيل. سيراجع المشرف الترخيص، وحتى ذلك الحين ستظهر للشركات كغير مُراجع.",
        ),
      );
      return;
    }
    setBusy(true);
    try {
      const created = await b2bOrders.registerBuyer({
        buyer_type: form.buyer_type,
        org_name: form.org_name.trim(),
        licence_number: form.licence_number.trim(),
        city: form.city.trim(),
        phone: form.phone.trim(),
        address: form.address.trim() || undefined,
        map_pin: pin,
        consent_version: B2B_CONSENT_VERSION,
      });
      setBuyer(created);
      setMessage(
        t(
          "Registration sent. An admin will review your licence; until then companies see it as not yet checked.",
          "تم إرسال التسجيل. سيراجع المشرف الترخيص، وحتى ذلك الحين ستظهر للشركات كغير مُراجع.",
        ),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t(
              "Could not save. Nothing was saved.",
              "تعذّر الحفظ. لم يتم حفظ أي شيء.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }

  const verified = buyer?.status === "verified";
  return (
    <main
      className="mx-auto max-w-3xl space-y-4 p-4"
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <h1 className="text-2xl font-semibold">
        {t(
          "B2B registration: pharmacies & distributors",
          "تسجيل الصيدليات والمخازن (B2B)",
        )}
      </h1>
      <p className="text-sm text-muted-foreground">
        {language === "ar" ? FORWARD_NOTICE[1] : FORWARD_NOTICE[0]}
      </p>
      {!isAuthenticated ? (
        <div className="space-y-3 rounded-md border p-3">
          <p className="text-sm">
            {t(
              "Registering puts your pharmacy or warehouse in front of the pharma companies on MedS Hub: you send them order requests and they answer with their price and stock. You need a MedS Hub account first, and a person checks your licence before companies see you as verified.",
              "التسجيل يضع صيدليتك أو مخزنك أمام شركات الأدوية على MedS Hub: ترسل لهم طلبات التوريد ويردّون بالسعر والمخزون. تحتاج حسابًا على MedS Hub أولًا، ويراجع شخص ترخيصك قبل أن تظهر للشركات كموثّق.",
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild>
              <Link
                href={`/signup?next=${encodeURIComponent(B2B_REGISTER_PATH)}`}
              >
                {t("Create an account", "أنشئ حسابًا")}
              </Link>
            </Button>
            <Link
              href={loginNextHref(B2B_REGISTER_PATH)}
              className="text-sm text-sky-700 underline"
            >
              {t("I already have an account", "لديّ حساب بالفعل")}
            </Link>
          </div>
        </div>
      ) : (
        <>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {message ? (
            <p className="text-sm text-emerald-700">{message}</p>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                {t("Business details", "بيانات النشاط")}
                {buyer ? (
                  <Badge variant={verified ? "default" : "outline"}>
                    {t(...(BUYER_STATUS[buyer.status] || BUYER_STATUS.pending))}
                  </Badge>
                ) : null}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">
                  {t("Loading…", "جاري التحميل…")}
                </p>
              ) : loadFailed ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void load()}
                >
                  {t("Try again", "إعادة المحاولة")}
                </Button>
              ) : verified ? (
                <div className="space-y-3">
                  <p className="text-sm">
                    <bdi className="font-medium">{buyer?.org_name}</bdi> ·{" "}
                    {t(
                      ...(BUYER_TYPE_LABELS[buyer?.buyer_type as BuyerType] ||
                        BUYER_TYPE_LABELS.pharmacy),
                    )}{" "}
                    · <bdi>{buyer?.licence_number}</bdi> ·{" "}
                    <bdi>{buyer?.city}</bdi>
                    {buyer?.extra?.address ? (
                      <>
                        {" "}
                        · <bdi>{buyer.extra.address}</bdi>
                      </>
                    ) : null}
                    <br />
                    <span className="text-xs text-muted-foreground">
                      {t(
                        "To change checked details, contact support.",
                        "لتغيير البيانات المعتمدة تواصل مع الدعم.",
                      )}
                    </span>
                  </p>
                  <B2BDataUseNotice showConsent={false} />
                </div>
              ) : (
                <form
                  className="grid gap-3 sm:grid-cols-2"
                  onSubmit={submit}
                  noValidate
                >
                  <div className="space-y-1">
                    <Label htmlFor="reg-type">
                      {t("Buyer type", "نوع المشتري")}
                    </Label>
                    <select
                      id="reg-type"
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={form.buyer_type}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          buyer_type: e.target.value as BuyerType,
                        })
                      }
                    >
                      {(Object.keys(BUYER_TYPE_LABELS) as BuyerType[]).map(
                        (k) => (
                          <option key={k} value={k}>
                            {t(
                              BUYER_TYPE_LABELS[k][0],
                              BUYER_TYPE_LABELS[k][1],
                            )}
                          </option>
                        ),
                      )}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="reg-name">
                      {t(
                        "Pharmacy / distributor name",
                        "اسم الصيدلية / المخزن",
                      )}
                    </Label>
                    <Input
                      id="reg-name"
                      maxLength={160}
                      value={form.org_name}
                      onChange={(e) =>
                        setForm({ ...form, org_name: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="reg-licence">
                      {t("Licence number", "رقم الترخيص")}
                    </Label>
                    <Input
                      id="reg-licence"
                      maxLength={64}
                      value={form.licence_number}
                      onChange={(e) =>
                        setForm({ ...form, licence_number: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="reg-phone">{t("Phone", "التليفون")}</Label>
                    <Input
                      id="reg-phone"
                      type="tel"
                      dir="ltr"
                      maxLength={32}
                      value={form.phone}
                      onChange={(e) =>
                        setForm({ ...form, phone: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="reg-city">{t("City", "المدينة")}</Label>
                    <Input
                      id="reg-city"
                      maxLength={80}
                      value={form.city}
                      onChange={(e) =>
                        setForm({ ...form, city: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="reg-address">
                      {t(
                        "Street address (optional)",
                        "عنوان الشارع (اختياري)",
                      )}
                    </Label>
                    <Input
                      id="reg-address"
                      maxLength={300}
                      value={form.address}
                      onChange={(e) =>
                        setForm({ ...form, address: e.target.value })
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Helps the supplier find you for delivery. You can add it later.",
                        "يساعد المورد في الوصول إليك للتوريد. يمكنك إضافته لاحقًا.",
                      )}
                    </p>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label>
                      {t("Map pin (optional)", "موقع على الخريطة (اختياري)")}
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (!navigator.geolocation)
                            return setError(
                              t(
                                "This browser cannot share a location. Type the address instead.",
                                "هذا المتصفح لا يستطيع مشاركة الموقع. اكتب العنوان بدلاً من ذلك.",
                              ),
                            );
                          navigator.geolocation.getCurrentPosition(
                            (pos) =>
                              setForm((f) => ({
                                ...f,
                                lat: String(
                                  Number(pos.coords.latitude.toFixed(6)),
                                ),
                                lng: String(
                                  Number(pos.coords.longitude.toFixed(6)),
                                ),
                              })),
                            () =>
                              setError(
                                t(
                                  "Could not read your location. Type the address instead.",
                                  "تعذّر قراءة موقعك. اكتب العنوان بدلاً من ذلك.",
                                ),
                              ),
                          );
                        }}
                      >
                        {t("Use my current location", "استخدم موقعي الحالي")}
                      </Button>
                      {form.lat && form.lng ? (
                        <span className="text-xs text-muted-foreground" dir="ltr">
                          {form.lat}, {form.lng}{" "}
                          <button
                            type="button"
                            className="underline"
                            onClick={() =>
                              setForm({ ...form, lat: "", lng: "" })
                            }
                          >
                            {t("clear", "مسح")}
                          </button>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t("No pin saved.", "لا يوجد موقع محفوظ.")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div
                    aria-hidden="true"
                    className="absolute -left-[9999px] h-0 w-0 overflow-hidden"
                  >
                    <label htmlFor="reg-website">Website</label>
                    <input
                      id="reg-website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={form.website}
                      onChange={(e) =>
                        setForm({ ...form, website: e.target.value })
                      }
                    />
                  </div>
                  <B2BDataUseNotice
                    consented={form.data_consent}
                    onConsentChange={(value) =>
                      setForm({ ...form, data_consent: value })
                    }
                  />
                  <label className="flex items-start gap-2 text-sm sm:col-span-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={form.licence_declared}
                      onChange={(e) =>
                        setForm({ ...form, licence_declared: e.target.checked })
                      }
                    />
                    <span>
                      {t(
                        "I confirm this business holds a valid licence to purchase medicines and that the details are correct.",
                        "أقرّ بأن هذا النشاط يحمل ترخيصاً سارياً لشراء الأدوية وأن البيانات صحيحة.",
                      )}
                    </span>
                  </label>
                  <div className="sm:col-span-2">
                    <Button type="submit" disabled={busy}>
                      {busy
                        ? t("Sending…", "جاري الإرسال…")
                        : buyer
                          ? t("Update and resubmit", "تحديث وإعادة الإرسال")
                          : t("Register", "تسجيل")}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {t("My order requests", "طلباتي")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {loadFailed ? null : requests.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t(
                    "No requests yet. Open a company page and use “Request order”.",
                    "لا توجد طلبات بعد. افتح صفحة شركة واستخدم زر «اطلب».",
                  )}
                </p>
              ) : (
                requests.map((r) => (
                  <div key={r.$id} className="rounded-lg border p-3 text-sm">
                    <p className="font-medium">
                      <bdi>{r.product_name}</bdi> × {r.quantity}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <Link
                        href={`/companies/${encodeURIComponent(r.company_slug)}`}
                        className="underline"
                      >
                        <bdi>{r.company_name}</bdi>
                      </Link>{" "}
                      ·{" "}
                      {new Date(r.$createdAt).toLocaleDateString(
                        language === "ar" ? "ar-EG" : "en-GB",
                      )}{" "}
                      ·{" "}
                      {t(
                        ...(STATUS_LABELS[r.status as OrderStatus] ||
                          STATUS_LABELS.new),
                      )}
                    </p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </>
      )}
      <p className="text-sm">
        <Link href={CONNECTOR_BUSINESS_PATH} className="text-sky-700 underline">
          {t(
            "Look up availability for your business (licensed providers).",
            "ابحث عن التوافر لنشاطك لدى مقدمي الخدمة المرخّصين.",
          )}
        </Link>
      </p>
    </main>
  );
}
