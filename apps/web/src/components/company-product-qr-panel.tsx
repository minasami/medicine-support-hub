import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download, LoaderCircle, Printer, QrCode } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import {
  PRODUCT_QR_DISCLAIMER,
  canonicalIdFromPortfolioRow,
  dataUrlToBytes,
  downloadBytes,
  productQrFileStem,
  productQrPayload,
  zipStored,
} from "@/lib/product-qr";
import { isSafeQrSvg, renderProductQr } from "@/lib/product-qr-image";
import { loadCompanyWorkspaceProducts } from "@/lib/company-claim-server";

type PortfolioRow = {
  canonical_id?: string | number | null;
  id?: string | number | null;
  product_url?: string | null;
  product_name?: string | null;
  name_en?: string | null;
  name_ar?: string | null;
  manufacturer?: string | null;
  scientific_name?: string | null;
  generic_name?: string | null;
};

type QrProduct = {
  canonicalId: string;
  nameEn: string;
  nameAr: string;
  manufacturer: string;
};

const PAGE_SIZE = 60;
const MAX_PAGES = 8;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
}

function toProduct(row: PortfolioRow): QrProduct | null {
  const canonicalId = canonicalIdFromPortfolioRow(row);
  if (!canonicalId) return null;
  return {
    canonicalId,
    nameEn: String(row.name_en || row.product_name || row.scientific_name || row.generic_name || "").trim(),
    nameAr: String(row.name_ar || "").trim(),
    manufacturer: String(row.manufacturer || "").trim(),
  };
}

export function CompanyProductQrPanel({
  companySlug,
  companyName,
  profileId,
}: {
  companySlug: string;
  companyName: string;
  profileId?: string;
}) {
  const { t, language } = useLanguage();
  const { toast } = useToast();
  const { supabaseFetch } = usePatientAuth();
  const fetchRef = useRef(supabaseFetch);
  fetchRef.current = supabaseFetch;
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [products, setProducts] = useState<QrProduct[]>([]);
  const [nextOffset, setNextOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"zip" | "print" | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => setSubmittedQuery(query.trim()), 300);
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      setProducts([]);
      setNextOffset(0);
      setHasMore(false);
      try {
        const page = await loadPage(companySlug, submittedQuery, 0);
        if (cancelled) return;
        const merged = [...page.products];
        if (profileId) {
          try {
            const summary = await loadCompanyWorkspaceProducts(profileId);
            const seen = new Set(merged.map((item) => item.canonicalId));
            for (const row of summary.products) {
              if (row.status !== "approved" || row.canonical_id == null) continue;
              const canonicalId = String(row.canonical_id);
              if (!canonicalId || seen.has(canonicalId)) continue;
              seen.add(canonicalId);
              merged.push({
                canonicalId,
                nameEn: row.brand_name_en,
                nameAr: row.brand_name_ar || "",
                manufacturer: companyName,
              });
            }
          } catch {
            // The portfolio QR list still works when product listing is not deployed yet.
          }
        }
        setProducts(merged);
        setNextOffset(page.fetched);
        setHasMore(page.hasMore);
      } catch (cause) {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : t("Could not load this company's medicines.", "تعذر تحميل أدوية هذه الشركة."),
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
    // supabaseFetch is kept on a ref; it is recreated every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companySlug, companyName, profileId, submittedQuery]);

  async function loadPage(slug: string, search: string, offset: number) {
    const path =
      `/rest/v1/rpc/company_medicine_portfolio_page?p_company_slug=${encodeURIComponent(slug)}` +
      `&p_query=${encodeURIComponent(search)}&p_limit=${PAGE_SIZE}&p_offset=${offset}`;
    const rows = await fetchRef.current<PortfolioRow[]>(path);
    const list = Array.isArray(rows) ? rows : [];
    const seen = new Set<string>();
    const products: QrProduct[] = [];
    for (const row of list) {
      const item = toProduct(row);
      if (!item || seen.has(item.canonicalId)) continue;
      seen.add(item.canonicalId);
      products.push(item);
    }
    return {
      products,
      fetched: list.length,
      hasMore: list.length >= PAGE_SIZE && offset / PAGE_SIZE + 1 < MAX_PAGES,
    };
  }

  async function loadMore() {
    setLoadingMore(true);
    setError(null);
    try {
      const page = await loadPage(companySlug, submittedQuery, nextOffset);
      const known = new Set(products.map((item) => item.canonicalId));
      const fresh = page.products.filter((item) => !known.has(item.canonicalId));
      setProducts((current) => {
        const seen = new Set(current.map((item) => item.canonicalId));
        const next = [...current];
        for (const item of page.products) {
          if (seen.has(item.canonicalId)) continue;
          seen.add(item.canonicalId);
          next.push(item);
        }
        return next;
      });
      setNextOffset((current) => current + page.fetched);
      setHasMore(page.hasMore && fresh.length > 0);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not load more medicines.", "تعذر تحميل المزيد من الأدوية."),
      );
    } finally {
      setLoadingMore(false);
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter((item) =>
      [item.nameEn, item.nameAr, item.canonicalId, item.manufacturer].join(" ").toLowerCase().includes(q),
    );
  }, [products, query]);

  function displayName(item: QrProduct): string {
    if (language === "ar") return item.nameAr || item.nameEn || item.canonicalId;
    return item.nameEn || item.nameAr || item.canonicalId;
  }

  async function copyLink(canonicalId: string) {
    const payload = productQrPayload(canonicalId);
    try {
      await navigator.clipboard.writeText(payload);
      toast({ title: t("Link copied", "تم نسخ الرابط") });
    } catch {
      toast({
        title: t("Could not copy. The link is the product page URL.", "تعذر النسخ. الرابط هو عنوان صفحة المنتج."),
        variant: "destructive",
      });
    }
  }

  async function downloadOne(item: QrProduct, kind: "png" | "svg") {
    const qr = await renderProductQr(item.canonicalId);
    const stem = productQrFileStem(item.canonicalId, displayName(item));
    if (kind === "png" && qr.pngDataUrl) {
      downloadBytes(`${stem}.png`, dataUrlToBytes(qr.pngDataUrl), "image/png");
      return;
    }
    downloadBytes(`${stem}.svg`, new TextEncoder().encode(qr.svg), "image/svg+xml");
  }

  async function downloadZip() {
    if (!visible.length) return;
    setBusy("zip");
    setProgress(null);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      const used = new Set<string>();
      for (let i = 0; i < visible.length; i++) {
        const item = visible[i];
        setProgress(t(`Preparing ${i + 1} of ${visible.length}…`, `جارٍ تجهيز ${i + 1} من ${visible.length}…`));
        const qr = await renderProductQr(item.canonicalId);
        const stem = productQrFileStem(item.canonicalId, displayName(item));
        const ext = qr.pngDataUrl ? "png" : "svg";
        let filename = `${stem}.${ext}`;
        if (used.has(filename)) filename = `${stem}-${i + 1}.${ext}`;
        used.add(filename);
        files.push({
          name: filename,
          data: qr.pngDataUrl ? dataUrlToBytes(qr.pngDataUrl) : new TextEncoder().encode(qr.svg),
        });
      }
      const zip = zipStored(files);
      const slug = companySlug.replace(/[^\w.-]+/g, "-").slice(0, 48) || "company";
      downloadBytes(`meds-hub-${slug}-product-qr.zip`, zip, "application/zip");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not build the QR archive.", "تعذر إنشاء أرشيف رموز QR."),
      );
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  async function printSheet() {
    if (!visible.length) return;
    setBusy("print");
    setProgress(null);
    try {
      const cards: string[] = [];
      for (let i = 0; i < visible.length; i++) {
        const item = visible[i];
        setProgress(t(`Preparing ${i + 1} of ${visible.length}…`, `جارٍ تجهيز ${i + 1} من ${visible.length}…`));
        const qr = await renderProductQr(item.canonicalId);
        if (!isSafeQrSvg(qr.svg)) continue;
        const name = escapeHtml(displayName(item));
        const payload = escapeHtml(qr.payload);
        cards.push(
          `<figure class="card"><div class="qr">${qr.svg}</div><figcaption><strong>${name}</strong><div class="url">${payload}</div></figcaption></figure>`,
        );
      }
      const popup = window.open("", "_blank", "noopener,noreferrer");
      if (!popup) {
        setError(
          t(
            "Allow pop-ups to print the sheet, or download the ZIP instead.",
            "اسمح بالنوافذ المنبثقة لطباعة الورقة، أو نزّل ملف ZIP.",
          ),
        );
        return;
      }
      const disclaimer = escapeHtml(t(PRODUCT_QR_DISCLAIMER.en, PRODUCT_QR_DISCLAIMER.ar));
      const title = escapeHtml(
        t(`Meds Hub product QR codes — ${companyName}`, `رموز QR لصفحات منتجات Meds Hub — ${companyName}`),
      );
      popup.document.open();
      popup.document.write(`<!DOCTYPE html><html lang="${language}" dir="${language === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><title>${title}</title><style>
        body{font-family:system-ui,sans-serif;margin:24px;color:#111}
        h1{font-size:20px;margin:0 0 8px}
        .note{font-size:13px;max-width:720px;margin:0 0 20px}
        .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
        .card{break-inside:avoid;border:1px solid #ddd;border-radius:12px;padding:12px;margin:0;text-align:center}
        .qr svg{width:180px;height:180px}
        figcaption{margin-top:8px;font-size:13px}
        .url{margin-top:4px;word-break:break-all;font-family:ui-monospace,monospace;font-size:10px;color:#333}
      </style></head><body><h1>${title}</h1><p class="note">${disclaimer}</p><div class="grid">${cards.join("")}</div></body></html>`);
      popup.document.close();
      popup.focus();
      popup.print();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("Could not open the print sheet.", "تعذر فتح ورقة الطباعة."),
      );
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  return (
    <Card className="border-teal-700/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-teal-700" />
          {t("Product page QR codes", "رموز QR لصفحات المنتجات")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {t(
            `Download a QR code for each medicine already linked to ${companyName}. Scanning it, or opening the link, opens that product on Meds Hub.`,
            `نزّل رمز QR لكل دواء مرتبط بالفعل بـ ${companyName}. مسحه أو فتح رابطه يفتح صفحة ذلك المنتج على Meds Hub.`,
          )}
        </p>
        <p className="text-sm text-muted-foreground">{t(PRODUCT_QR_DISCLAIMER.en, PRODUCT_QR_DISCLAIMER.ar)}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search linked medicines", "ابحث في الأدوية المرتبطة")}
            aria-label={t("Search linked medicines", "ابحث في الأدوية المرتبطة")}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void downloadZip()} disabled={!visible.length || busy != null}>
            {busy === "zip" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {t("Download ZIP of PNGs", "تنزيل ZIP لصور PNG")}
          </Button>
          <Button type="button" variant="outline" onClick={() => void printSheet()} disabled={!visible.length || busy != null}>
            {busy === "print" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
            {t("Print sheet", "طباعة ورقة")}
          </Button>
        </div>
        {progress ? <p className="text-xs text-muted-foreground">{progress}</p> : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            {t("Loading linked medicines…", "جارٍ تحميل الأدوية المرتبطة…")}
          </p>
        ) : visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {products.length === 0
              ? t(
                  "No medicines with a product page are linked to this company yet.",
                  "لا توجد أدوية لها صفحة منتج مرتبطة بهذه الشركة بعد.",
                )
              : t("No linked medicines match this search.", "لا توجد أدوية مرتبطة تطابق هذا البحث.")}
          </p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {visible.map((item) => {
              const name = displayName(item);
              const payload = productQrPayload(item.canonicalId);
              return (
                <li key={item.canonicalId} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{name}</p>
                    <p className="truncate font-mono text-xs text-muted-foreground">{payload}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => void downloadOne(item, "png").catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))}>
                      <Download className="h-4 w-4" />
                      PNG
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => void downloadOne(item, "svg").catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))}>
                      <Download className="h-4 w-4" />
                      SVG
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => void copyLink(item.canonicalId)}>
                      <Copy className="h-4 w-4" />
                      {t("Copy link", "نسخ الرابط")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {hasMore ? (
          <Button type="button" variant="outline" onClick={() => void loadMore()} disabled={loadingMore || busy != null}>
            {loadingMore ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            {t("Load more linked medicines", "تحميل المزيد من الأدوية المرتبطة")}
          </Button>
        ) : null}
        {visible.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t(
              "The ZIP and print sheet use the medicines listed here.",
              "يستخدم ملف ZIP وورقة الطباعة الأدوية المعروضة هنا.",
            )}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
