import { FormEvent, useEffect, useMemo, useState } from "react";
import { ID, Permission, Role } from "appwrite";
import { CircleExclamationPoint, FileSpreadsheet, PackagePlus, Upload } from "lucide-react";
import { storage } from "@/lib/appwrite";
import {
  loadCompanyWorkspaceProducts,
  submitCompanyWorkspaceProducts,
  type WorkspaceProductSummary,
} from "@/lib/company-claim-server";
import {
  PRODUCT_CSV_TEMPLATE,
  STARTER_PRODUCT_LIMIT,
  emptyProductDraft,
  importableProductRows,
  isProductLimitReached,
  parseCompanyProductCsv,
  productCounterLabel,
  validateProductDraft,
  type CompanyProductDraft,
  type ParsedProductRow,
  type ProductIssue,
} from "@/lib/company-product-import";
import { useLanguage } from "@/lib/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const IMAGE_BUCKET =
  import.meta.env.VITE_APPWRITE_PRODUCT_IMAGE_BUCKET_ID || "company_product_images";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGE_BYTES = 2_000_000;

const OPEN = new Set(["pending", "needs_review", "approved"]);

function issueText(
  issue: ProductIssue,
  t: (en: string, ar: string) => string,
  duplicateOfRow?: number,
): string {
  switch (issue) {
    case "brand_required":
      return t("Brand name (English) is required.", "اسم العلامة بالإنجليزية مطلوب.");
    case "scientific_required":
      return t("Scientific or active ingredient is required.", "الاسم العلمي أو المادة الفعالة مطلوب.");
    case "strength_required":
      return t("Strength is required.", "التركيز مطلوب.");
    case "dosage_form_required":
      return t("Dosage form is required.", "الشكل الصيدلاني مطلوب.");
    case "pack_size_required":
      return t("Pack size is required.", "حجم العبوة مطلوب.");
    case "brand_ar_long":
      return t("Arabic brand name is too long.", "اسم العلامة بالعربية طويل جدًا.");
    case "image_url_invalid":
      return t("Image URL must be an https link.", "يجب أن يكون رابط الصورة https.");
    case "eda_invalid":
      return t("EDA registration number is not valid.", "رقم تسجيل هيئة الدواء غير صالح.");
    case "duplicate_in_file":
      return t(
        `Duplicate of row ${duplicateOfRow || ""} in this file.`,
        `مكرر من الصف ${duplicateOfRow || ""} في هذا الملف.`,
      );
    case "duplicate_existing":
      return t(
        "Already in this company's products. Existing products are not replaced.",
        "موجود بالفعل ضمن منتجات الشركة. لا يتم استبدال المنتجات الحالية.",
      );
    case "over_limit":
      return t("Exceeds this company's product limit.", "يتجاوز حد منتجات هذه الشركة.");
    default:
      return issue;
  }
}

function statusLabel(status: string, t: (en: string, ar: string) => string): string {
  if (status === "approved") return t("Approved", "معتمد");
  if (status === "rejected") return t("Rejected", "مرفوض");
  return t("Needs review", "بانتظار المراجعة");
}

export function CompanyProductListing({
  profileId,
  companyName,
  canAdd,
}: {
  profileId: string;
  companySlug: string;
  companyName: string;
  canAdd: boolean;
}) {
  const { t } = useLanguage();
  const [summary, setSummary] = useState<WorkspaceProductSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<CompanyProductDraft>(emptyProductDraft);
  const [formIssues, setFormIssues] = useState<ProductIssue[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedProductRow[] | null>(null);
  const [headerIssues, setHeaderIssues] = useState<string[]>([]);

  const limit = summary?.product_limit || STARTER_PRODUCT_LIMIT;
  const used = summary?.used || 0;
  const remaining = Math.max(0, limit - used);
  const reached = isProductLimitReached(used, limit);
  const existingKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const product of summary?.products || []) {
      if (OPEN.has(product.status) && product.identity_key) keys.add(product.identity_key);
    }
    return keys;
  }, [summary]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const next = await loadCompanyWorkspaceProducts(profileId);
        if (!cancelled) setSummary(next);
      } catch (cause) {
        if (!cancelled) {
          setSummary(null);
          setError(
            cause instanceof Error
              ? cause.message
              : t("Could not load company products.", "تعذر تحميل منتجات الشركة."),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  function updateDraft(field: keyof CompanyProductDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setFormIssues([]);
  }

  async function onImage(file: File | null) {
    setError(null);
    if (!file) return;
    if (!IMAGE_TYPES.has(file.type) || file.size > MAX_IMAGE_BYTES) {
      setError(
        t(
          "Use a JPEG, PNG, WebP, or GIF image up to 2 MB, or paste an https image URL.",
          "استخدم صورة JPEG أو PNG أو WebP أو GIF حتى 2 ميجابايت، أو الصق رابط https.",
        ),
      );
      return;
    }
    setBusy(true);
    try {
      const created = await storage.createFile(IMAGE_BUCKET, ID.unique(), file, [
        Permission.read(Role.any()),
      ]);
      const viewed: unknown = await Promise.resolve(storage.getFileView(IMAGE_BUCKET, created.$id));
      const url = typeof viewed === "string" ? viewed : viewed instanceof URL ? viewed.href : "";
      if (!url.startsWith("https://")) {
        throw new Error(
          t(
            "The image was stored, but it does not have an https link yet. Paste an https image URL instead.",
            "تم حفظ الصورة، لكن لا يوجد لها رابط https بعد. الصق رابط صورة https بدلًا من ذلك.",
          ),
        );
      }
      updateDraft("image_url", url);
      setMessage(t("Image attached.", "تم إرفاق الصورة."));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t(
              "Image upload is not available yet. Paste an https image URL instead.",
              "رفع الصورة غير متاح بعد. الصق رابط صورة https بدلًا من ذلك.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitDraft(event: FormEvent) {
    event.preventDefault();
    const issues = validateProductDraft(draft);
    setFormIssues(issues);
    if (issues.length || reached || !canAdd) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const next = await submitCompanyWorkspaceProducts(profileId, [draft]);
      setSummary(next);
      setDraft(emptyProductDraft());
      setMessage(
        t(
          "Product submitted for review. It is not public until an administrator approves it.",
          "تم إرسال المنتج للمراجعة. لن يظهر للعامة قبل موافقة المسؤول.",
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not add this product.", "تعذر إضافة هذا المنتج."));
    } finally {
      setBusy(false);
    }
  }

  function onCsv(file: File | null) {
    setError(null);
    setMessage(null);
    setParsed(null);
    setHeaderIssues([]);
    setFileName(file?.name || null);
    if (!file) return;
    if (file.size > 1_000_000) {
      setError(t("CSV files must be 1 MB or smaller.", "يجب ألا يزيد ملف CSV عن 1 ميجابايت."));
      return;
    }
    void file.text().then((text) => {
      const result = parseCompanyProductCsv(text, existingKeys, remaining);
      setParsed(result.rows);
      setHeaderIssues(result.headerIssues);
    });
  }

  function downloadTemplate() {
    const blob = new Blob([PRODUCT_CSV_TEMPLATE], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "company-products-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function confirmImport() {
    if (!parsed) return;
    const ready = importableProductRows(parsed);
    if (!ready.length || reached || !canAdd) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const next = await submitCompanyWorkspaceProducts(
        profileId,
        ready.map((row) => row.draft),
      );
      setSummary(next);
      setParsed(null);
      setFileName(null);
      setMessage(
        t(
          `${ready.length} products submitted for review. Nothing already listed was overwritten, and new products stay private until approval.`,
          `تم إرسال ${ready.length} منتجات للمراجعة. لم يتم استبدال أي منتج موجود، وتبقى المنتجات الجديدة غير عامة حتى الموافقة.`,
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not import products.", "تعذر استيراد المنتجات."));
    } finally {
      setBusy(false);
    }
  }

  const importable = parsed ? importableProductRows(parsed) : [];

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <PackagePlus className="h-5 w-5 text-primary" />
              {t("Add products", "إضافة منتجات")}
            </CardTitle>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              {t(
                `${companyName} can add products one at a time or from a CSV file. New products stay in review and are not public until an administrator approves them. Approved products use the existing product page and QR codes.`,
                `يمكن لـ ${companyName} إضافة المنتجات واحدًا واحدًا أو من ملف CSV. تبقى المنتجات الجديدة قيد المراجعة وغير عامة حتى يوافق المسؤول. تستخدم المنتجات المعتمدة صفحة المنتج ورموز QR الحالية.`,
              )}
            </p>
          </div>
          <Badge variant={reached ? "destructive" : "secondary"}>{productCounterLabel(used, limit)}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {loading && (
          <p className="text-sm text-muted-foreground">{t("Loading products…", "جاري تحميل المنتجات…")}</p>
        )}
        {reached && (
          <Alert>
            <CircleExclamationPoint className="h-4 w-4" />
            <AlertDescription>
              {t(
                `This company has reached its limit of ${limit} products. Pending and approved products both count. Ask a platform administrator to raise the product limit for this company. No payment is required on this page.`,
                `بلغت هذه الشركة حدها وهو ${limit} منتجات. تُحتسب المنتجات قيد المراجعة والمعتمدة معًا. اطلب من مسؤول المنصة رفع حد المنتجات لهذه الشركة. لا يلزم دفع في هذه الصفحة.`,
              )}
            </AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert>
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        )}

        {summary && summary.products.length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-3 font-semibold">{t("Brand", "العلامة")}</th>
                  <th className="p-3 font-semibold">{t("Ingredient", "المادة")}</th>
                  <th className="p-3 font-semibold">{t("Strength", "التركيز")}</th>
                  <th className="p-3 font-semibold">{t("Status", "الحالة")}</th>
                </tr>
              </thead>
              <tbody>
                {summary.products.map((product) => (
                  <tr key={product.id} className="border-t">
                    <td className="p-3">
                      <div className="font-medium">{product.brand_name_en}</div>
                      {product.brand_name_ar && (
                        <div className="text-xs text-muted-foreground">{product.brand_name_ar}</div>
                      )}
                    </td>
                    <td className="p-3">{product.scientific_name}</td>
                    <td className="p-3">
                      {product.strength} · {product.dosage_form} · {product.pack_size}
                    </td>
                    <td className="p-3">
                      <Badge variant={product.status === "approved" ? "default" : "outline"}>
                        {statusLabel(product.status, t)}
                      </Badge>
                      {product.status === "approved" && product.canonical_id ? (
                        <a className="mt-1 block text-xs text-primary underline" href={`/drug/${product.canonical_id}`}>
                          {t("Product page", "صفحة المنتج")}
                        </a>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {canAdd && !reached && (
          <form onSubmit={submitDraft} className="grid gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="brand-en">{t("Brand name (English)", "اسم العلامة (إنجليزي)")}</Label>
              <Input id="brand-en" className="mt-1" value={draft.brand_name_en} onChange={(event) => updateDraft("brand_name_en", event.target.value)} required minLength={2} maxLength={200} />
            </div>
            <div>
              <Label htmlFor="brand-ar">{t("Brand name (Arabic, optional)", "اسم العلامة (عربي، اختياري)")}</Label>
              <Input id="brand-ar" className="mt-1" value={draft.brand_name_ar} onChange={(event) => updateDraft("brand_name_ar", event.target.value)} maxLength={200} />
            </div>
            <div>
              <Label htmlFor="scientific">{t("Scientific / active ingredient", "الاسم العلمي / المادة الفعالة")}</Label>
              <Input id="scientific" className="mt-1" value={draft.scientific_name} onChange={(event) => updateDraft("scientific_name", event.target.value)} required minLength={2} maxLength={300} />
            </div>
            <div>
              <Label htmlFor="strength">{t("Strength", "التركيز")}</Label>
              <Input id="strength" className="mt-1" value={draft.strength} onChange={(event) => updateDraft("strength", event.target.value)} required maxLength={80} placeholder="500 mg" />
            </div>
            <div>
              <Label htmlFor="dosage">{t("Dosage form", "الشكل الصيدلاني")}</Label>
              <Input id="dosage" className="mt-1" value={draft.dosage_form} onChange={(event) => updateDraft("dosage_form", event.target.value)} required maxLength={80} placeholder="Tablet" />
            </div>
            <div>
              <Label htmlFor="pack">{t("Pack size", "حجم العبوة")}</Label>
              <Input id="pack" className="mt-1" value={draft.pack_size} onChange={(event) => updateDraft("pack_size", event.target.value)} required maxLength={80} placeholder="20 tablets" />
            </div>
            <div>
              <Label htmlFor="eda">{t("EDA registration number (optional)", "رقم تسجيل هيئة الدواء (اختياري)")}</Label>
              <Input id="eda" className="mt-1" value={draft.eda_registration_number} onChange={(event) => updateDraft("eda_registration_number", event.target.value)} maxLength={64} />
            </div>
            <div>
              <Label htmlFor="image-url">{t("Image URL (optional, https)", "رابط الصورة (اختياري، https)")}</Label>
              <Input id="image-url" className="mt-1" inputMode="url" value={draft.image_url} onChange={(event) => updateDraft("image_url", event.target.value)} maxLength={500} placeholder="https://" />
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="image-file">{t("Or upload a pack image", "أو ارفع صورة العبوة")}</Label>
              <Input id="image-file" className="mt-1" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={(event) => void onImage(event.target.files?.[0] || null)} />
            </div>
            {formIssues.length > 0 && (
              <Alert variant="destructive" className="md:col-span-2">
                <AlertDescription>{formIssues.map((issue) => issueText(issue, t)).join(" ")}</AlertDescription>
              </Alert>
            )}
            <div className="md:col-span-2">
              <Button type="submit" disabled={busy || loading}>
                {t("Submit product for review", "إرسال المنتج للمراجعة")}
              </Button>
            </div>
          </form>
        )}

        {!canAdd && (
          <p className="text-sm text-muted-foreground">
            {t("Viewers can see the product count. Company admins and members can add products.", "يمكن للمشاهدين رؤية عدد المنتجات. يمكن لمسؤولي الشركة والأعضاء إضافة المنتجات.")}
          </p>
        )}

        {canAdd && !reached && (
          <section className="space-y-3 rounded-xl border border-dashed p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-semibold">
                  <FileSpreadsheet className="h-4 w-4" />
                  {t("Import CSV", "استيراد CSV")}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(
                    "Download the template, preview every row, then confirm. Duplicates in the file or in this company's products are shown and are not imported.",
                    "نزّل القالب، راجع كل صف، ثم أكّد. تظهر المكررات داخل الملف أو ضمن منتجات الشركة ولا يتم استيرادها.",
                  )}
                </p>
              </div>
              <Button type="button" variant="outline" onClick={downloadTemplate}>
                {t("Download template", "تنزيل القالب")}
              </Button>
            </div>
            <Input type="file" accept=".csv,text/csv" onChange={(event) => onCsv(event.target.files?.[0] || null)} />
            {fileName && <p className="text-xs text-muted-foreground">{fileName}</p>}
            {headerIssues.length > 0 && (
              <Alert variant="destructive">
                <AlertDescription>
                  {headerIssues.includes("missing_header")
                    ? t("The CSV needs a header row.", "يحتاج ملف CSV إلى صف عناوين.")
                    : t(
                        "The CSV is missing a required column: brand name, scientific name, strength, dosage form, or pack size.",
                        "ينقص ملف CSV عمود مطلوب: اسم العلامة أو الاسم العلمي أو التركيز أو الشكل أو حجم العبوة.",
                      )}
                </AlertDescription>
              </Alert>
            )}
            {parsed && (
              <div className="space-y-3">
                <p className="text-sm">
                  {t(
                    `${importable.length} rows ready to import. ${parsed.length - importable.length} rows have errors and will be skipped.`,
                    `${importable.length} صفوف جاهزة للاستيراد. ${parsed.length - importable.length} صفوف بها أخطاء وسيتم تخطيها.`,
                  )}
                </p>
                <div className="max-h-80 overflow-auto rounded-xl border">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="sticky top-0 bg-muted text-left">
                      <tr>
                        <th className="p-2">#</th>
                        <th className="p-2">{t("Brand", "العلامة")}</th>
                        <th className="p-2">{t("Ingredient", "المادة")}</th>
                        <th className="p-2">{t("Strength", "التركيز")}</th>
                        <th className="p-2">{t("Form", "الشكل")}</th>
                        <th className="p-2">{t("Pack", "العبوة")}</th>
                        <th className="p-2">{t("Result", "النتيجة")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.map((row) => (
                        <tr key={row.rowNumber} className="border-t align-top">
                          <td className="p-2">{row.rowNumber}</td>
                          <td className="p-2">{row.draft.brand_name_en}</td>
                          <td className="p-2">{row.draft.scientific_name}</td>
                          <td className="p-2">{row.draft.strength}</td>
                          <td className="p-2">{row.draft.dosage_form}</td>
                          <td className="p-2">{row.draft.pack_size}</td>
                          <td className="p-2">
                            {row.issues.length === 0 ? (
                              <span className="text-emerald-700">{t("Ready", "جاهز")}</span>
                            ) : (
                              <span className="text-destructive">
                                {row.issues.map((issue) => issueText(issue, t, row.duplicateOfRow)).join(" ")}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Button type="button" disabled={busy || importable.length === 0} onClick={() => void confirmImport()}>
                  <Upload className="mr-2 h-4 w-4" />
                  {t(`Import ${importable.length} products`, `استيراد ${importable.length} منتجات`)}
                </Button>
              </div>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}
