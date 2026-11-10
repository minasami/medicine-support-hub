import { useEffect, useState } from "react";
import { Copy, Download, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/lib/i18n";
import {
  PRODUCT_QR_DISCLAIMER,
  downloadBytes,
  downloadTextFile,
  dataUrlToBytes,
  productQrFileStem,
  productQrPayload,
} from "@/lib/product-qr";
import { isSafeQrSvg, renderProductQr } from "@/lib/product-qr-image";

export function ProductQrCard({
  canonicalId,
  productName,
}: {
  canonicalId: string | number;
  productName?: string | null;
}) {
  const { t } = useLanguage();
  const { toast } = useToast();
  const payload = productQrPayload(canonicalId);
  const [svg, setSvg] = useState<string | null>(null);
  const [png, setPng] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const stem = productQrFileStem(canonicalId, productName);
  const label = productName?.trim() || payload;

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setSvg(null);
    setPng(null);
    void renderProductQr(canonicalId)
      .then((qr) => {
        if (cancelled) return;
        setSvg(qr.svg);
        setPng(qr.pngDataUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [canonicalId]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(payload);
      toast({ title: t("Link copied", "تم نسخ الرابط") });
    } catch {
      toast({
        title: t("Could not copy. Select the link and copy it.", "تعذر النسخ. حدّد الرابط وانسخه."),
        variant: "destructive",
      });
    }
  }

  function downloadPng() {
    if (!png) return;
    downloadBytes(`${stem}.png`, dataUrlToBytes(png), "image/png");
  }

  function downloadSvg() {
    if (!svg || !isSafeQrSvg(svg)) return;
    downloadTextFile(`${stem}.svg`, svg, "image/svg+xml");
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <QrCode className="h-5 w-5 text-teal-700" />
          {t("Product page QR", "رمز صفحة المنتج")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{t(PRODUCT_QR_DISCLAIMER.en, PRODUCT_QR_DISCLAIMER.ar)}</p>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="inline-flex rounded-lg bg-white p-3">
            {png ? (
              <img
                src={png}
                alt={t(`QR code for ${label}`, `رمز QR لـ ${label}`)}
                width={180}
                height={180}
                className="h-[180px] w-[180px]"
              />
            ) : svg && isSafeQrSvg(svg) ? (
              <div
                className="h-[180px] w-[180px] [&_svg]:h-full [&_svg]:w-full"
                role="img"
                aria-label={t(`QR code for ${label}`, `رمز QR لـ ${label}`)}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ) : (
              <div className="flex h-[180px] w-[180px] items-center justify-center text-center text-xs text-slate-500">
                {failed
                  ? t("Could not build this QR code.", "تعذر إنشاء رمز QR.")
                  : t("Preparing QR code…", "جارٍ تجهيز رمز QR…")}
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <label className="block text-xs font-medium text-muted-foreground">
              {t("Product link", "رابط المنتج")}
              <input
                readOnly
                value={payload}
                onFocus={(event) => event.currentTarget.select()}
                className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 font-mono text-xs text-foreground"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={downloadPng} disabled={!png}>
                <Download className="h-4 w-4" />
                {t("Download PNG", "تنزيل PNG")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={downloadSvg} disabled={!svg}>
                <Download className="h-4 w-4" />
                {t("Download SVG", "تنزيل SVG")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void copyLink()}>
                <Copy className="h-4 w-4" />
                {t("Copy link", "نسخ الرابط")}
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
