/**
 * "Request order / اطلب" card for a pharma company page (B2B pilot, behind VITE_B2B_PILOT_ENABLED).
 * A licensed pharmacy or distributor sends a supply request that is FORWARDED to the company.
 * MedS Hub is not a seller: no price, cart, checkout or payment.
 * Nothing is loaded until the user opens the form, to keep Appwrite executions/reads low.
 * Render with key={companySlug} so state resets when navigating between companies.
 */
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { PackageSearch } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { loginNextHref } from "@/lib/auth-return";
import { B2BRequestError, executeB2B, type BuyerAccount } from "@/lib/b2b/client";
import { b2bFreeTextProductsEnabled } from "@/lib/b2b/flags";
import { B2BDataUseNotice } from "@/components/b2b-data-use-notice";
import {
  B2B_CONSENT_VERSION,
  B2B_DATA_CONSENT_REQUIRED,
  BUYER_TYPE_LABELS,
  FORWARD_NOTICE,
  isValidPhone,
  parseQuantity,
  type BuyerType,
} from "@/lib/b2b/rules";
import { orderCardCopy, type CompanyProfileState } from "@/lib/b2b/company-profile-view";

export type B2BPortfolioOption = { id: string; name: string };

const FREE_TEXT = "__free_text__";
/** UI hint only; the server decides whether typed products are accepted (see b2b-service portfolio.js). */
const FREE_TEXT_ALLOWED = b2bFreeTextProductsEnabled();

export function B2BOrderRequestCard({
  companySlug,
  pageSlug,
  companyName,
  products,
  companyState = "loading",
  companyHasPublicEmail = false,
}: {
  companySlug: string;
  /** Slug of the page the buyer is on when it differs from companySlug (an alias); the server re-resolves both. */
  pageSlug?: string;
  companyName: string;
  products: B2BPortfolioOption[];
  /** Whether this company has a verified + public profile. Defaults to "loading" (the cautious, neutral copy). */
  companyState?: CompanyProfileState;
  /** True when that profile publishes a valid contact email (the server emails the company only then). */
  companyHasPublicEmail?: boolean;
}) {
  const { t, language } = useLanguage();
  const copy = orderCardCopy(companyState, companyHasPublicEmail);
  const { isAuthenticated } = usePatientAuth();
  const [open, setOpen] = useState(false);
  const [buyer, setBuyer] = useState<BuyerAccount | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "failed">(
    "idle",
  );
  const emptyForm = () => ({
    buyer_type: "pharmacy" as BuyerType,
    buyer_name: "",
    licence_number: "",
    phone: "",
    city: "",
    product: "",
    product_text: "",
    quantity: "",
    note: "",
    licence_declared: false,
    data_consent: false,
    website: "",
  });
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ company_notified: boolean } | null>(null);

  const options = useMemo(() => {
    const seen = new Set<string>();
    return products
      // Only catalog products (numeric canonical ids) can be verified server-side.
      .filter((p) => /^[1-9]\d{0,11}$/.test(p.id) && p.name && !seen.has(p.id) && seen.add(p.id))
      .slice(0, 200);
  }, [products]);
  const registered =
    buyer?.status === "verified" || buyer?.status === "pending";
  const usingFreeText =
    FREE_TEXT_ALLOWED && (options.length === 0 || form.product === FREE_TEXT);
  const noOrderableProducts = options.length === 0 && !FREE_TEXT_ALLOWED;

  const loadingRef = useRef(false);
  async function load() {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setStatus("loading");
    setError("");
    try {
      const res = await executeB2B<{ buyer: BuyerAccount | null }>(
        "my_b2b_status",
      );
      setBuyer(res.buyer);
      setStatus("ready");
    } catch (cause) {
      setError(
        cause instanceof B2BRequestError
          ? cause.localized(language)
          : cause instanceof Error
            ? cause.message
            : t(
              "Could not load your business details.",
              "تعذّر تحميل بيانات نشاطك.",
            ),
      );
      setStatus("failed");
    } finally {
      loadingRef.current = false;
    }
  }

  function openForm() {
    setOpen(true);
    if (isAuthenticated && (status === "idle" || status === "failed"))
      void load();
  }

  // Signed out: forget the previous user's registration so a new sign-in reloads it.
  useEffect(() => {
    if (isAuthenticated) return;
    setBuyer(null);
    setStatus("idle");
    setDone(null);
    setError("");
    setForm(emptyForm());
  }, [isAuthenticated]);

  // Covers signing in while the form is already open.
  useEffect(() => {
    if (open && isAuthenticated && status === "idle") void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isAuthenticated]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (status !== "ready" || noOrderableProducts) return;
    setError("");
    const quantity = parseQuantity(form.quantity);
    const selected = options.find((p) => p.id === form.product);
    const productName = usingFreeText
      ? form.product_text.trim()
      : selected?.name || "";
    if (!productName)
      return setError(
        FREE_TEXT_ALLOWED
          ? t("Choose or type the product.", "اختر المنتج أو اكتب اسمه.")
          : t(
              "Choose a product from this company's portfolio.",
              "اختر منتجاً من قائمة منتجات الشركة.",
            ),
      );
    if (quantity == null)
      return setError(
        t(
          "Enter a whole number of packs (1 or more).",
          "أدخل عدد عبوات صحيح (1 أو أكثر).",
        ),
      );
    if (!buyer) {
      if (
        form.buyer_name.trim().length < 2 ||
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
        return setError(
          t("Enter a valid phone number.", "أدخل رقم هاتف صحيح."),
        );
      if (!form.licence_declared)
        return setError(
          t(
            "Please confirm the licence declaration.",
            "يرجى تأكيد إقرار الترخيص.",
          ),
        );
      if (!form.data_consent) return setError(t(...B2B_DATA_CONSENT_REQUIRED));
    }
    setBusy(true);
    try {
      const res = await executeB2B<{ company_notified: boolean }>(
        "submit_order_request",
        {
          company_slug: companySlug,
          ...(pageSlug && pageSlug !== companySlug ? { page_slug: pageSlug } : {}),
          company_name: companyName,
          // Identity fields are used only for a first request (they file a pending registration);
          // afterwards the server always uses the stored registration.
          ...(buyer
            ? {}
            : {
                buyer_type: form.buyer_type,
                buyer_name: form.buyer_name,
                licence_number: form.licence_number,
                phone: form.phone,
                city: form.city,
                licence_declared: form.licence_declared,
                data_consent: form.data_consent,
                consent_version: B2B_CONSENT_VERSION,
              }),
          product_name: productName,
          // The server re-checks the id against this company's portfolio and stores its own product name.
          product_source: usingFreeText ? "free_text" : "portfolio",
          product_canonical_id: usingFreeText ? "" : selected?.id || "",
          quantity: String(quantity),
          note: form.note,
          website: form.website,
        },
      );
      setDone({ company_notified: Boolean(res.company_notified) });
    } catch (cause) {
      setError(
        cause instanceof B2BRequestError
          ? cause.localized(language)
          : cause instanceof Error
            ? cause.message
            : t(
                "The request could not be sent. Nothing was saved.",
                "تعذّر إرسال الطلب. لم يتم حفظ أي شيء.",
              ),
      );
    } finally {
      setBusy(false);
    }
  }

  const selectClass =
    "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

  return (
    <Card className="border-sky-500/30" dir={language === "ar" ? "rtl" : "ltr"}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <PackageSearch className="h-5 w-5 text-sky-700" />
          {t(
            "Request order (pharmacies & distributors)",
            "اطلب (للصيدليات والمخازن)",
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="relative space-y-3">
        <p className="text-xs text-muted-foreground">
          {(() => {
            const notice = copy.notice ?? FORWARD_NOTICE;
            return language === "ar" ? notice[1] : notice[0];
          })()}
        </p>
        {!open ? (
          <Button type="button" onClick={openForm}>
            {t("Request order", "اطلب")}
          </Button>
        ) : !isAuthenticated ? (
          <p className="text-sm">
            <Link href={loginNextHref()} className="text-sky-700 underline">
              {t(
                "Sign in to send an order request.",
                "سجّل الدخول لإرسال طلب.",
              )}
            </Link>
          </p>
        ) : status === "loading" || status === "idle" ? (
          <p className="text-sm text-muted-foreground">
            {t("Loading…", "جاري التحميل…")}
          </p>
        ) : status === "failed" ? (
          <div className="space-y-2">
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <Button type="button" variant="outline" onClick={() => void load()}>
              {t("Try again", "إعادة المحاولة")}
            </Button>
          </div>
        ) : done ? (
          <Alert>
            <AlertDescription>
              {done.company_notified
                ? t(
                    "Request sent. It was forwarded to the company, which will contact you directly.",
                    "تم إرسال الطلب وتحويله إلى الشركة، وستتواصل معك مباشرة.",
                  )
                : copy.savedNotForwarded
                  ? t(copy.savedNotForwarded[0], copy.savedNotForwarded[1])
                  : t(
                      "Request saved. Our team will forward it to the company, which will contact you directly.",
                      "تم حفظ الطلب. سيقوم فريقنا بتحويله إلى الشركة، وستتواصل معك مباشرة.",
                    )}{" "}
              <Link href="/b2b/register" className="underline">
                {t("View my requests", "عرض طلباتي")}
              </Link>
            </AlertDescription>
          </Alert>
        ) : buyer?.status === "rejected" ? (
          <Alert>
            <AlertDescription>
              {t(
                "Your business registration was not approved. Update it before sending requests.",
                "لم تتم الموافقة على تسجيل نشاطك. حدّث بياناتك قبل إرسال الطلبات.",
              )}{" "}
              <Link href="/b2b/register" className="underline">
                {t("Update registration", "تحديث التسجيل")}
              </Link>
            </AlertDescription>
          </Alert>
        ) : (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={submit}
            noValidate
          >
            {registered ? (
              <p className="text-sm sm:col-span-2">
                {t("Sending as", "الإرسال باسم")}:{" "}
                <bdi className="font-medium">{buyer?.buyer_name}</bdi> ·{" "}
                <bdi>{buyer?.licence_number}</bdi> ·{" "}
                {buyer?.status === "verified"
                  ? t(
                      "licence checked by MedS Hub",
                      "تمت مراجعة الترخيص من MedS Hub",
                    )
                  : t("licence pending review", "الترخيص قيد المراجعة")}{" "}
                ·{" "}
                <Link href="/b2b/register" className="underline">
                  {t("edit registration", "تعديل التسجيل")}
                </Link>
              </p>
            ) : (
              <>
                <div className="space-y-1">
                  <Label htmlFor="b2b-type">
                    {t("Buyer type", "نوع المشتري")}
                  </Label>
                  <select
                    id="b2b-type"
                    className={selectClass}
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
                          {t(BUYER_TYPE_LABELS[k][0], BUYER_TYPE_LABELS[k][1])}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b2b-name">
                    {t("Pharmacy / distributor name", "اسم الصيدلية / المخزن")}
                  </Label>
                  <Input
                    id="b2b-name"
                    required
                    maxLength={160}
                    value={form.buyer_name}
                    onChange={(e) =>
                      setForm({ ...form, buyer_name: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b2b-licence">
                    {t("Licence number", "رقم الترخيص")}
                  </Label>
                  <Input
                    id="b2b-licence"
                    required
                    maxLength={64}
                    value={form.licence_number}
                    onChange={(e) =>
                      setForm({ ...form, licence_number: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b2b-phone">{t("Phone", "التليفون")}</Label>
                  <Input
                    id="b2b-phone"
                    required
                    type="tel"
                    inputMode="tel"
                    maxLength={32}
                    dir="ltr"
                    value={form.phone}
                    onChange={(e) =>
                      setForm({ ...form, phone: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b2b-city">{t("City", "المدينة")}</Label>
                  <Input
                    id="b2b-city"
                    required
                    maxLength={80}
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                  />
                </div>
              </>
            )}
            <div className="space-y-1">
              <Label htmlFor="b2b-product">{t("Product", "المنتج")}</Label>
              {options.length > 0 ? (
                <select
                  id="b2b-product"
                  className={selectClass}
                  value={form.product}
                  onChange={(e) =>
                    setForm({ ...form, product: e.target.value })
                  }
                >
                  <option value="">
                    {t(
                      "Choose from this company's portfolio",
                      "اختر من منتجات الشركة",
                    )}
                  </option>
                  {options.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {FREE_TEXT_ALLOWED ? (
                    <option value={FREE_TEXT}>
                      {t("Other (type the name)", "منتج آخر (اكتب الاسم)")}
                    </option>
                  ) : null}
                </select>
              ) : null}
              {noOrderableProducts ? (
                <p className="text-sm text-muted-foreground" role="status">
                  {t(
                    "This company has no products listed in its portfolio yet, so an order request cannot be sent.",
                    "لا توجد منتجات مدرجة في قائمة هذه الشركة حتى الآن، لذلك لا يمكن إرسال طلب.",
                  )}
                </p>
              ) : null}
              {usingFreeText ? (
                <Input
                  id={options.length ? "b2b-product-text" : "b2b-product"}
                  aria-label={t("Product name", "اسم المنتج")}
                  maxLength={200}
                  placeholder={t(
                    "Product name, strength, pack",
                    "اسم المنتج والتركيز والعبوة",
                  )}
                  value={form.product_text}
                  onChange={(e) =>
                    setForm({ ...form, product_text: e.target.value })
                  }
                />
              ) : null}
            </div>
            <div className="space-y-1">
              <Label htmlFor="b2b-qty">
                {t("Quantity (packs)", "الكمية (عبوات)")}
              </Label>
              <Input
                id="b2b-qty"
                required
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={7}
                dir="ltr"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="b2b-note">
                {t(
                  "Note (optional, no patient data)",
                  "ملاحظة (اختياري، بدون بيانات مرضى)",
                )}
              </Label>
              <Input
                id="b2b-note"
                maxLength={500}
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </div>
            {/* Honeypot: hidden from people and assistive tech; bots that fill it are rejected server-side. */}
            <div
              aria-hidden="true"
              className="absolute -left-[9999px] h-0 w-0 overflow-hidden"
            >
              <label htmlFor="b2b-website">Website</label>
              <input
                id="b2b-website"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
              />
            </div>
            <B2BDataUseNotice
              showConsent={!buyer}
              consented={form.data_consent}
              onConsentChange={(value) =>
                setForm({ ...form, data_consent: value })
              }
            />
            {!buyer ? (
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
                    "I confirm this business holds a valid licence to purchase medicines and that the details are correct. MedS Hub will review the licence before marking it as checked.",
                    "أقرّ بأن هذا النشاط يحمل ترخيصاً سارياً لشراء الأدوية وأن البيانات صحيحة. ستراجع MedS Hub الترخيص قبل اعتماده.",
                  )}
                </span>
              </label>
            ) : null}
            {error ? (
              <Alert variant="destructive" className="sm:col-span-2">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" disabled={busy || noOrderableProducts}>
                {busy
                  ? t("Sending…", "جاري الإرسال…")
                  : copy.submitLabel
                    ? t(copy.submitLabel[0], copy.submitLabel[1])
                    : t("Send request to the company", "إرسال الطلب للشركة")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                {t("Cancel", "إلغاء")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
