import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { authSession } from "@/lib/auth-adapter";

import { CircleExclamationPoint, ArrowLeft, Share2, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MedicineWebEnrichmentPanel } from "@/components/medicine-web-enrichment-panel";
import { ProductActionCard } from "@/components/product-action-card";
import { FindNearbyAvailability } from "@/components/find-nearby-availability";
import { ProductQrCard } from "@/components/product-qr-card";
import { MedicineInteractionsSection } from "@/components/interactions/medicine-interactions-section";
import PriceComparisonCard from "@/components/price-comparison-card";
import { MoodIndicatorPanel } from "@/components/mood-indicator-panel";
import { ingredientKeysFromScientificName } from "@/lib/mood-indicator/core";
import { useLanguage } from "@/lib/i18n";
import { scrubCatalogNameRaw } from "@/lib/encyclopedia-catalog";
import { shareDrugLink } from "@/lib/share-links";
import { PackshotFrame } from "@/components/packshot-frame";
import {
  alternativesCollectionUrl,
  medicineAlternativesUrl,
  companyCollectionUrl,
  encyclopediaFilteredUrl,
  genericCollectionUrl,
  isNameKeyedCatalogId,
  isPlaceholderCatalogProduct,
  isSyntheticStaticCatalogId,
  parseNameKeyedCatalogId,
} from "@/lib/catalog-links";
import { catalogNamesMatch, classifyCatalogRouteId, decodeCatalogRouteParam, parseLiveKeyedCatalogId, preferExactCatalogNameMatch, publicCatalogRouteId } from "@/lib/catalog-live-links";
import { isLiveCatalogQueryEnabled } from "@/lib/catalog-live-query-flag";
import { isLikelyWhoEssential, searchWhoEmlLocal } from "@/lib/medicine-aggregator";
import { scoreProductFields } from "@/lib/arabic-fuzzy-match";
import {
  fetchLiveMedicineByCanonicalId,
  fetchLiveMedicineByName,
  fetchMedicineByCanonicalId,
  fetchMedicineByName,
  fetchMedicinesPage,
  CatalogVerificationError,
  type MedicineListItem,
} from "@/lib/medicines-appwrite-page";
import { fetchApprovedCompanyProduct } from "@/lib/approved-company-product";
import { mergeProductWithSession } from "@/lib/session-medicine-enrichment";
import { PlatformAdminProductMenu } from "@/components/platform-admin-product-menu";
import { usePatientAuth } from "@/lib/patient-auth";
import { useRole } from "@/lib/role";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import {
  publicationBlock,
  resolvePublicRecord,
  type PublicResolution,
} from "@/lib/publication-eligibility";
import { usePageSeo } from "@/components/route-seo";
import { buildProductPageSeo } from "@/lib/product-jsonld";
import { useCanonicalIdMapPrefetch } from "@/lib/use-canonical-id-map-prefetch";

type Product = {
  id: string;
  canonical_id?: number;
  name_en?: string | null;
  name_ar?: string | null;
  scientific_name?: string | null;
  category?: string | null;
  manufacturer?: string | null;
  drug_class?: string | null;
  dosage_form?: string | null;
  route?: string | null;
  indications?: string | null;
  description?: string | null;
  price_egp?: number | null;
  prices_recorded?: number[];
  catalog_data_as_of?: string | null;
  image_url?: string | null;
  barcode?: string | null;
  [key: string]: unknown;
};

function fromAppwriteItem(item: MedicineListItem): Product {
  const product: Product = {
    id: item.$id || String(item.canonical_id),
    canonical_id: item.canonical_id,
    name_en: item.name_en,
    name_ar: item.name_ar,
    scientific_name: item.scientific_name,
    category: item.category,
    manufacturer: item.manufacturer,
    drug_class: item.drug_class,
    dosage_form: item.dosage_form,
    route: item.route,
    price_egp: item.current_price_egp,
    prices_recorded: Array.isArray(item.price_history)
      ? [...new Set(item.price_history.map((entry) => Number(entry?.price)).filter((value) => value > 0))].sort((a, b) => a - b)
      : [],
    catalog_data_as_of: item.catalog_data_as_of,
    image_url: item.image_url,
    barcode: item.barcode,
    id_source: item.id_source,
    description: item.description,
    is_hidden: item.is_hidden,
    merged_into_id: item.merged_into_id,
    merged_into_canonical_id: item.merged_into_canonical_id,
    lifecycle_status: item.lifecycle_status ?? null,
    source_kind: item.source_kind,
    $createdAt: item.$createdAt,
    visibility_source: item.visibility_source ?? null,
  };
  // Keep "absent" distinct from null for the shared visibility policy (absent = unverifiable).
  for (const key of ["is_hidden", "merged_into_id", "merged_into_canonical_id", "lifecycle_status", "source_kind", "$createdAt"] as const) {
    if (!Object.prototype.hasOwnProperty.call(item, key)) delete (product as Record<string, unknown>)[key];
  }
  return product;
}

/** Error code for "visibility could not be verified online" (rendered as the load-error state with retry). */
const UNVERIFIED = "__catalog_unverified__";

function searchNameFromRouteId(id: string): string {
  const decoded = decodeCatalogRouteParam(id);
  const live = parseLiveKeyedCatalogId(decoded);
  if (live?.expectedName) return live.expectedName;
  if (isNameKeyedCatalogId(decoded)) return parseNameKeyedCatalogId(decoded) || decoded;
  return decoded;
}


async function resolveCatalogProduct(
  idOrName: string,
  fresh = false,
): Promise<Product | null> {
  const route = classifyCatalogRouteId(idOrName);
  if (route.kind === "invalid") return null;
  if (route.kind === "live_id") {
    const byId = await fetchLiveMedicineByCanonicalId(route.canonicalId, { fresh });
    if (!byId) return null;
    const p = fromAppwriteItem(byId);
    if (route.expectedName && !preferExactCatalogNameMatch(route.expectedName, null, p)) return null;
    if (isPlaceholderCatalogProduct(p)) return null;
    return p;
  }
  const nameKey = isNameKeyedCatalogId(idOrName)
    ? parseNameKeyedCatalogId(idOrName)
    : null;
  const searchKey = (route.kind === "name" ? route.name : (nameKey || idOrName)).trim();
  if (!searchKey) return null;
  // Legacy links use the Appwrite document id "med_<canonical_id>" (e.g. /medicine/med_1002 = Concor 5mg).
  // Resolve them by id; never fuzzy-search the literal "med_1002" (that matched unrelated products).
  if (route.kind === "legacy_med") {
    const byId = await fetchMedicineByCanonicalId(route.canonicalId, { fresh });
    if (byId && !isPlaceholderCatalogProduct(fromAppwriteItem(byId))) return fromAppwriteItem(byId);
    return null;
  }

  if (/^\d+$/.test(searchKey) && !isSyntheticStaticCatalogId(searchKey)) {
    const byId = await fetchMedicineByCanonicalId(Number(searchKey), { fresh });
    if (byId) {
      const p = fromAppwriteItem(byId);
      const blockedWorkspace = p.source_kind === "company_workspace" && Boolean(publicationBlock(p));
      if (!isPlaceholderCatalogProduct(p) && !blockedWorkspace) return p;
    }
    const approved = await fetchApprovedCompanyProduct(Number(searchKey));
    if (approved && !isPlaceholderCatalogProduct(approved)) return approved;
    // A canonical id lookup is authoritative (signed catalog or live collection): no name/API guessing that
    // could surface an unverified row for this id.
    return null;
  }

  if (nameKey || route.kind === "name") {
    let byName = await fetchMedicineByName(searchKey);
    const localExact = Boolean(byName && catalogNamesMatch(searchKey, byName.name_en, byName.name_ar));
    if (!localExact && isLiveCatalogQueryEnabled()) {
      try {
        const liveByName = await fetchLiveMedicineByName(searchKey, { fresh });
        byName = preferExactCatalogNameMatch(searchKey, byName, liveByName);
      } catch (error) {
        if (error instanceof CatalogVerificationError) throw error;
        throw error;
      }
    }
    if (byName) {
      const p = fromAppwriteItem(byName);
      if (!isPlaceholderCatalogProduct(p)) {
        if (
          typeof window !== "undefined" &&
          byName.canonical_id &&
          byName.id_source === "live_db" &&
          !isSyntheticStaticCatalogId(String(byName.canonical_id))
        ) {
          const livePath = `/catalog/${byName.canonical_id}`;
          if (!window.location.pathname.endsWith(livePath)) {
            window.history.replaceState(null, "", livePath);
          }
        }
        return p;
      }
    }
    const page = await fetchMedicinesPage({
      limit: 24,
      filters: { query: searchKey },
    });
    let best: MedicineListItem | null = null;
    let bestScore = 0;
    for (const item of page.items) {
      const { score } = scoreProductFields(searchKey, {
        name_en: item.name_en,
        name_ar: item.name_ar,
        scientific_name: item.scientific_name,
      });
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    if (best && bestScore >= 40) {
      const p = fromAppwriteItem(best);
      if (!isPlaceholderCatalogProduct(p)) return p;
    }
  }

  try {
    const res = await fetch("/api/medicines/catalog?limit=500");
    const data = (await res.json().catch(() => ({}))) as {
      products?: Product[];
    };
    const list = data.products || [];
    let best: Product | null = null;
    let bestScore = 0;
    for (const p of list) {
      if (p.id === idOrName || String(p.id) === searchKey || String(p.canonical_id) === searchKey) {
        best = p;
        bestScore = 100;
        break;
      }
      const { score } = scoreProductFields(searchKey, {
        name_en: p.name_en,
        name_ar: p.name_ar,
        scientific_name: p.scientific_name,
      });
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (
      best &&
      isSyntheticStaticCatalogId(String(best.id || "")) &&
      bestScore < 55 &&
      !nameKey
    ) {
      best = null;
    }
    if (best && isPlaceholderCatalogProduct(best)) best = null;
    if (best && bestScore >= 40) return best;
  } catch {
    /* ignore */
  }

  return null;
}

function useCatalogProduct(idOrName: string | undefined, retryNonce = 0): {
  product: Product | null;
  loading: boolean;
  error: string | null;
  setProduct: Dispatch<SetStateAction<Product | null>>;
} {
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!idOrName) {
        setLoading(false);
        setError("Missing product id");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const best = await resolveCatalogProduct(idOrName, retryNonce > 0);
        if (!cancelled) {
          if (!best) {
            setError("Product not found");
            setProduct(null);
          } else {
            setProduct(mergeProductWithSession(best) as Product);
          }
        }
      } catch (e) {
        if (!cancelled) {
          setProduct(null);
          setError(e instanceof CatalogVerificationError ? UNVERIFIED : e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [idOrName, retryNonce]);

  return { product, loading, error, setProduct };
}

export default function MedicineDetailPage() {
  useCanonicalIdMapPrefetch();
  const [, p1] = useRoute("/medicines/:id");
  const [, p2] = useRoute("/medicine/:id");
  const [, p3] = useRoute("/catalog/:id");
  const [, p4] = useRoute("/drug/:id");
  const id = p1?.id || p2?.id || p3?.id || p4?.id;
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (en: string, arText: string) => (ar ? arText : en);
  // Retry = a new nonce: the lookup (and any merge-target lookup) runs again with a fresh live request.
  const [retryNonce, setRetryNonce] = useState(0);
  const { product: loadedProduct, loading, error: rawError, setProduct } = useCatalogProduct(id, retryNonce);
  const [, navigate] = useLocation();
  const { session, profile, loading: authLoading } = usePatientAuth();
  const { user } = useRole();
  const isAdmin = isPlatformAdminUser({
    email: session?.user?.email || (user as { username?: string } | null)?.username || null,
    profileRole: profile?.role || (user as { role?: string } | null)?.role || null,
  });
  // Public visitors never see a hidden / merged / withdrawn / archived record as a normal product, even when it
  // comes from the cloud fallback. Admins keep the full record with its status notices.
  const blocked = loadedProduct ? publicationBlock(loadedProduct) : null;
  const [resolution, setResolution] = useState<PublicResolution<Product> | null>(null);
  useEffect(() => {
    setResolution(null);
    if (!loadedProduct || !blocked || isAdmin || authLoading) return;
    let cancelled = false;
    void resolvePublicRecord<Product>(loadedProduct, async (cid) => {
      const item = await fetchMedicineByCanonicalId(cid, { fresh: retryNonce > 0 });
      return item ? fromAppwriteItem(item) : null;
    }).then((r) => {
      if (cancelled) return;
      setResolution(r);
      if (r.kind === "redirect") navigate(`/medicines/${r.canonicalId}`, { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [loadedProduct, blocked, isAdmin, authLoading, navigate, retryNonce]);
  const publicBlocked = Boolean(loadedProduct && blocked && !isAdmin);
  // A blocked record is never rendered for public visitors: it falls through to the unavailable state below.
  const product = publicBlocked ? null : loadedProduct;
  // Visibility could not be verified (initial lookup or merge-target lookup failed): load-error state with retry,
  // never a guessed product, never "unavailable", never a redirect.
  const unverified = rawError === UNVERIFIED || (publicBlocked && resolution?.kind === "error");
  const error = unverified
    ? t(
        "We couldn't verify this product right now. Check your connection and try again.",
        "تعذّر التحقق من هذا المنتج الآن. تحقّق من اتصالك وحاول مرة أخرى.",
      )
    : rawError;
  const canRetry = Boolean(error && error !== "Product not found" && error !== "Missing product id");

  const whoEssential = useMemo(() => {
    if (!product) return false;
    if ((product as { who_essential?: boolean }).who_essential) return true;
    const keys = [
      product.scientific_name,
      product.name_en,
      product.name_ar,
    ].filter(Boolean) as string[];
    for (const k of keys) {
      if (isLikelyWhoEssential(k, 85)) return true;
    }
    return false;
  }, [product]);

  const whoHits = useMemo(() => {
    if (!product) return [];
    const q =
      product.scientific_name || product.name_en || product.name_ar || "";
    return searchWhoEmlLocal(q, 3, 70);
  }, [product]);

  // Display only: the imported names carry debris like "(N/A)"; scrub it here, never in the stored row.
  const productTitle = product
    ? scrubCatalogNameRaw(
        (ar ? product.name_ar || product.name_en : product.name_en || product.name_ar) ||
          product.scientific_name ||
          product.id,
      )
    : "";
  const alternativesHref = product
    ? medicineAlternativesUrl(product.canonical_id, {
        idSource: (product.id_source as "live_db" | "static_dataset" | "unknown") || "unknown",
        nameEn: product.name_en,
        nameAr: product.name_ar,
      })
    : null;
  const productSeo = useMemo(() => {
    const waiting = loading || (publicBlocked && (authLoading || !resolution || resolution.kind === "redirect"));
    const fallbackPath = typeof window !== "undefined" ? window.location.pathname : "/";
    return buildProductPageSeo({
      waiting,
      error,
      product: product
        ? {
            name_en: product.name_en,
            name_ar: product.name_ar,
            scientific_name: product.scientific_name,
            description: product.description,
            image_url: product.image_url,
            manufacturer: product.manufacturer,
            barcode: product.barcode,
            canonical_id: product.canonical_id,
            // The price the page shows, so a Product block can carry an offer that matches it.
            price_egp: product.price_egp ?? null,
            id: publicCatalogRouteId({
              canonical_id: product.canonical_id,
              name_en: product.name_en,
              name_ar: product.name_ar,
              id_source: typeof product.id_source === "string" ? product.id_source : null,
            }) || id || product.id,
            id_source: typeof product.id_source === "string" ? product.id_source : null,
          }
        : null,
      visibleName: productTitle,
      blocked: Boolean(blocked),
      fallbackPath,
    });
  }, [loading, publicBlocked, authLoading, resolution, product, productTitle, id, blocked, error]);
  usePageSeo(productSeo);

  if (loading || (publicBlocked && (authLoading || !resolution || resolution.kind === "redirect"))) {
    return (
      <main className="mx-auto max-w-3xl p-6" dir={ar ? "rtl" : "ltr"}>
        <p className="text-sm text-muted-foreground">
          {t("Loading…", "جاري التحميل…")}
        </p>
      </main>
    );
  }

  if (error || !product) {
    // A product that is not in the public catalog (removed, hidden, merged, withdrawn or never existed) gets an
    // explicit "unavailable" state; other failures (e.g. network) keep the error text.
    const unavailable = !product && (!error || error === "Product not found");
    return (
      <main
        className="mx-auto max-w-3xl space-y-4 p-6"
        dir={ar ? "rtl" : "ltr"}
        data-testid={unavailable ? "medicine-unavailable" : "medicine-load-error"}
      >
        <Alert variant="destructive">
          <CircleExclamationPoint className="h-4 w-4" />
          <AlertDescription>
            {unavailable
              ? t(
                  "This product is not available in the public catalog.",
                  "هذا المنتج غير متاح في الكتالوج العام.",
                )
              : error}
          </AlertDescription>
        </Alert>
        <Button variant="outline" asChild>
          <a href="/medicines">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("Back to encyclopedia", "العودة للموسوعة")}
          </a>
        </Button>
        {canRetry ? (
          <Button
            variant="default"
            className="ms-2"
            data-testid="medicine-retry"
            onClick={() => setRetryNonce((n) => n + 1)}
          >
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        ) : null}
        {id && (
          <p className="text-sm text-muted-foreground space-x-2">
            <a
              href={`/medicines?q=${encodeURIComponent(searchNameFromRouteId(id))}`}
              className="text-sky-700 underline-offset-4 hover:underline"
            >
              {t("Search encyclopedia for this name", "ابحث في الموسوعة عن هذا الاسم")}
            </a>
            {" \u00b7 "}
            <a
              href={`/world-search?q=${encodeURIComponent(searchNameFromRouteId(id))}`}
              className="text-sky-700 underline-offset-4 hover:underline"
            >
              {t("World search", "بحث عالمي")}
            </a>
          </p>
        )}
      </main>
    );
  }

  const title = productTitle;

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 pb-16" dir={ar ? "rtl" : "ltr"}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" asChild>
          <a href="/medicines">
            <ArrowLeft className="h-4 w-4" />
          </a>
        </Button>
        <h1 className="text-xl font-semibold flex-1 min-w-0">{title}</h1>
        <Button
          variant="outline"
          size="sm"
          className="rounded-full"
          onClick={() =>
            void shareDrugLink({
              canonicalId: product.canonical_id || product.id,
              name: title,
            })
          }
        >
          <Share2 className="mr-1.5 h-3.5 w-3.5" />
          {t("Share", "مشاركة")}
        </Button>
        <PlatformAdminProductMenu
          compact={false}
          item={{
            $id: product.id,
            canonical_id: Number(product.canonical_id || 0),
            name_en: product.name_en || null,
            name_ar: product.name_ar || null,
            scientific_name: product.scientific_name || null,
            manufacturer: product.manufacturer || null,
            category: null,
            dosage_form: product.dosage_form || null,
            strength: null,
            drug_class: product.drug_class || null,
            route: product.route || null,
            product_type: null,
            current_price_egp: product.price_egp ?? null,
            image_url: product.image_url || null,
            barcode: product.barcode || null,
            description: product.description || null,
            is_hidden: Boolean(product.is_hidden),
            merged_into_id: (product.merged_into_id as string) || null,
            merged_into_canonical_id:
              product.merged_into_canonical_id != null
                ? Number(product.merged_into_canonical_id)
                : null,
          } satisfies MedicineListItem}
          onChanged={(patch) =>
            setProduct((prev) => (prev ? { ...prev, ...patch } : prev))
          }
        />
        {whoEssential && (
          <Badge className="bg-emerald-100 text-emerald-900 hover:bg-emerald-100">
            <ShieldCheck className="mr-1 h-3 w-3" />
            {t("WHO Essential", "دواء أساسي (WHO)")}
          </Badge>
        )}
      </div>

      {product.catalog_data_as_of !== undefined && (
        <p className="text-xs text-muted-foreground" role="status">
          {product.catalog_data_as_of
            ? t(`Showing the catalog snapshot from ${new Date(product.catalog_data_as_of).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}.`, `نعرض نسخة الكتالوج بتاريخ ${new Date(product.catalog_data_as_of).toLocaleDateString("ar-EG", { dateStyle: "long", timeZone: "UTC" })}.`)
            : t("Catalog snapshot date unavailable.", "تاريخ نسخة الكتالوج غير متاح.")}
          {" "}{t("Confirm current price and availability with the pharmacy.", "تأكد من السعر الحالي والتوفر لدى الصيدلية.")}
        </p>
      )}

      {product.merged_into_canonical_id || product.merged_into_id ? (
        <Alert>
          <AlertDescription>
            {t(
              "This product was merged into another monograph.",
              "تم دمج هذا المنتج في مونوغراف آخر.",
            )}{" "}
            <a
              className="underline text-sky-700"
              href={
                product.merged_into_canonical_id
                  ? `/medicines/${product.merged_into_canonical_id}`
                  : `/medicines`
              }
            >
              {t("Open canonical product", "فتح المنتج الأساسي")}
            </a>
          </AlertDescription>
        </Alert>
      ) : null}
      {product.is_hidden ? (
        <Alert>
          <AlertDescription>
            {t("Hidden from public catalog (admin only).", "مخفي من الكتالوج العام (للمشرف فقط).")}
          </AlertDescription>
        </Alert>
      ) : null}

      <PackshotFrame url={product.image_url} alt={title} variant="hero" className="border-dashed" />

      <Card>
        <CardContent className="space-y-2 p-4 text-sm">
          {product.scientific_name && (
            <p>
              <span className="text-muted-foreground">{t("INN", "الاسم العلمي")}: </span>
              <Link
                href={genericCollectionUrl(String(product.scientific_name))}
                className="text-sky-700 underline-offset-4 hover:underline"
              >
                {product.scientific_name}
              </Link>
              {" \u00b7 "}
              <Link
                href={encyclopediaFilteredUrl({ scientificName: String(product.scientific_name) })}
                className="text-xs text-teal-700 underline-offset-4 hover:underline"
              >
                {t("Filter encyclopedia", "تصفية الموسوعة")}
              </Link>
            </p>
          )}
          {alternativesHref ? (
            <p>
              <Link
                href={alternativesHref}
                className="font-medium text-teal-800 underline-offset-4 hover:underline"
              >
                {t("Alternatives and similars", "بدائل ومثائله")}
              </Link>
            </p>
          ) : null}
          {product.manufacturer && (
            <p>
              <span className="text-muted-foreground">{t("Manufacturer", "الشركة")}: </span>
              <Link
                href={companyCollectionUrl(String(product.manufacturer))}
                className="text-sky-700 underline-offset-4 hover:underline"
              >
                {product.manufacturer}
              </Link>
              {" \u00b7 "}
              <Link
                href={encyclopediaFilteredUrl({ manufacturer: String(product.manufacturer) })}
                className="text-xs text-teal-700 underline-offset-4 hover:underline"
              >
                {t("Filter encyclopedia", "تصفية الموسوعة")}
              </Link>
            </p>
          )}
          {product.drug_class && (
            <p>
              <span className="text-muted-foreground">{t("Class", "التصنيف")}: </span>
              <Link
                href={alternativesCollectionUrl(String(product.drug_class))}
                className="text-sky-700 underline-offset-4 hover:underline"
              >
                {product.drug_class}
              </Link>
              {" \u00b7 "}
              <Link
                href={encyclopediaFilteredUrl({ drugClass: String(product.drug_class) })}
                className="text-xs text-teal-700 underline-offset-4 hover:underline"
              >
                {t("Filter encyclopedia", "تصفية الموسوعة")}
              </Link>
            </p>
          )}
          {product.strength ? (
            <p>
              <span className="text-muted-foreground">{t("Strength", "التركيز")}: </span>
              {String(product.strength)}
            </p>
          ) : null}
          {product.pack_size ? (
            <p>
              <span className="text-muted-foreground">{t("Pack size", "حجم العبوة")}: </span>
              {String(product.pack_size)}
            </p>
          ) : null}
          {product.eda_registration_number ? (
            <p>
              <span className="text-muted-foreground">{t("EDA registration", "تسجيل هيئة الدواء")}: </span>
              {String(product.eda_registration_number)}
            </p>
          ) : null}
          {product.dosage_form ? (
            <p>
              <span className="text-muted-foreground">{t("Dosage form", "الشكل الصيدلاني")}: </span>
              <Link
                href={encyclopediaFilteredUrl({ dosageForm: String(product.dosage_form) })}
                className="text-sky-700 underline-offset-4 hover:underline"
              >
                {String(product.dosage_form)}
              </Link>
            </p>
          ) : null}
          {product.route ? (
            <p>
              <span className="text-muted-foreground">{t("Route", "طريق الإعطاء")}: </span>
              <Link
                href={encyclopediaFilteredUrl({ route: String(product.route) })}
                className="text-sky-700 underline-offset-4 hover:underline"
              >
                {String(product.route)}
              </Link>
            </p>
          ) : null}
          {product.price_egp != null && (
            <p>
              <span className="text-muted-foreground">{t("Indicative price (EGP)", "سعر استرشادي (جنيه)")}: </span>
              {product.price_egp}
              <span className="block text-[11px] leading-snug text-muted-foreground">
                {t(
                  "Indicative only. Taken from the imported catalogue dataset, not from the Egyptian Drug Authority. Confirm the price with the pharmacy.",
                  "استرشادي فقط. مأخوذ من بيانات الكتالوج المستوردة، وليس من هيئة الدواء المصرية. تأكد من السعر لدى الصيدلية.",
                )}
              </span>
              {(product.prices_recorded?.length ?? 0) > 1 && (
                <span className="mt-1 block text-[11px] leading-snug text-amber-700">
                  {t(
                    `The catalogue holds ${product.prices_recorded!.length} recorded prices for this barcode: ${product.prices_recorded!.join(" and ")} EGP. Neither is confirmed as current.`,
                    `الكتالوج يحتوي على ${product.prices_recorded!.length} أسعار مسجّلة لهذا الباركود: ${product.prices_recorded!.join(" و ")} جنيه. لا يمكن تأكيد أيّهما كسعر حالي.`,
                  )}
                </span>
              )}
            </p>
          )}
          <ReferenceAndSupplierPrices productId={String(product.id)} />
          <CheckOnAuthority tradeName={scrubCatalogNameRaw(String(product.name_en || product.name_ar || ""))} />
          {(product.indications || product.description) && (
            <p className="pt-2 leading-relaxed">
              {String(product.indications || product.description)}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Renders nothing unless VITE_MOOD_INDICATOR_ENABLED=true. Brand → active ingredient(s) via scientific_name. */}
      <MoodIndicatorPanel
        subjectType="medicine_ingredient"
        subjectKeys={ingredientKeysFromScientificName(product.scientific_name).slice(0, 3)}
        subjectLabel={title}
        productRef={product.canonical_id != null ? String(product.canonical_id) : null}
      />

      {id ? <ProductQrCard canonicalId={product ? publicCatalogRouteId({ canonical_id: product.canonical_id, name_en: product.name_en, name_ar: product.name_ar, id_source: typeof product.id_source === "string" ? product.id_source : null }) || decodeCatalogRouteParam(id) : decodeCatalogRouteParam(id)} productName={title} /> : null}

      <PriceComparisonCard
        productId={String(product.canonical_id ?? id ?? "")}
        nameAsPrinted={String(product.name_en || product.name_ar || title || "")}
        scientificName={product.scientific_name || null}
        priceEgp={typeof product.price_egp === "number" ? product.price_egp : null}
        category={typeof product.category === "string" ? product.category : null}
      />

      <MedicineInteractionsSection
        canonicalId={product.canonical_id ?? id}
        title={title}
        scientificName={product.scientific_name}
      />

      <FindNearbyAvailability
        medicineId={String(product.canonical_id || id || "")}
        skuLabel={title}
      />

      <ProductActionCard
        showMonograph={false}
        product={{
          name_en: product.name_en,
          name_ar: product.name_ar,
          scientific_name: product.scientific_name,
          manufacturer: product.manufacturer,
          drug_class: product.drug_class,
          price_egp: product.price_egp,
          canonical_id: product.canonical_id,
          id_source: (product.id_source as "live_db" | "static_dataset" | "unknown") || "unknown",
          barcode: product.barcode,
        }}
      />

      {whoHits.length > 0 && (
        <Alert className="border-emerald-200 bg-emerald-50">
          <ShieldCheck className="h-4 w-4 text-emerald-700" />
          <AlertDescription className="text-emerald-900 text-sm">
            {t(
              "Matches WHO Essential Medicines List:",
              "يطابق قائمة الأدوية الأساسية لمنظمة الصحة العالمية:",
            )}{" "}
            {whoHits.map((h) => h.name_en).join(", ")}
          </AlertDescription>
        </Alert>
      )}

      <MedicineWebEnrichmentPanel
        product={{
          id: product.id,
          canonical_id: product.canonical_id,
          name_en: product.name_en,
          name_ar: product.name_ar,
          scientific_name: product.scientific_name,
          manufacturer: product.manufacturer,
          drug_class: product.drug_class,
          indications: product.indications || product.description,
          image_url: product.image_url,
          barcode: product.barcode,
        }}
        onApplied={(patch) => {
          setProduct(
            mergeProductWithSession({
              ...product,
              ...patch,
            }) as Product,
          );
        }}
      />

      <p className="text-xs text-muted-foreground">
        <a
          href={`/world-search?q=${encodeURIComponent(
            product.scientific_name || product.name_en || "",
          )}`}
          className="text-sky-700 underline-offset-4 hover:underline"
        >
          {t("World medicine search", "بحث عالمي عن الأدوية")}
        </a>
        {" \u00b7 "}
        <a href="/medicines" className="text-sky-700 underline-offset-4 hover:underline">
          {t("Local encyclopedia", "الموسوعة المحلية")}
        </a>
      </p>
    </main>
  );
}

/**
 * Where the page has no reference price, the visitor can still check the Authority itself. There is no URL to
 * pre-fill: the Authority's search form posts back, its "View" links are JavaScript postbacks, and every search
 * needs the image code printed on the page. So this hands over the trade name in one tap and opens the search,
 * rather than a link that looks pre-filled and lands on an empty form.
 */
function CheckOnAuthority({ tradeName }: { tradeName: string }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  if (!tradeName) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(tradeName);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="mt-3 rounded-md border border-dashed p-3">
      <p className="text-sm font-semibold">
        {t("Check this product on the Egyptian Drug Authority", "تحقق من هذا المستحضر لدى هيئة الدواء المصرية")}
      </p>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
        {t(
          "The Authority's drug database is the only official price. Its search wants the whole trade name, including strength and pack size - a short name can come back empty even for a registered drug. Copy the full name, open the search, paste it into Trade Name, and type the code the page shows.",
          "قاعدة بيانات هيئة الدواء هي المصدر الرسمي الوحيد للسعر. البحث يقبل الاسم التجاري كاملًا، بما فيه التركيز وحجم العلبة، والاسم المختصر قد لا يرجع نتيجة حتى للمستحضر المسجل. انسخ الاسم كاملًا، وافتح البحث، والصقه في خانة Trade Name، واكتب الكود الظاهر على الصفحة.",
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="rounded bg-muted px-2 py-1 font-mono text-[11px]">{tradeName}</code>
        <button type="button" onClick={() => void copy()} className="rounded border px-2 py-1 text-[11px] font-semibold">
          {copied ? t("Copied", "تم النسخ") : t("Copy the full trade name", "انسخ الاسم التجاري كاملًا")}
        </button>
        <a
          href="https://eservices.edaegypt.gov.eg/EDASearch/SearchRegDrugs.aspx"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[11px] text-sky-700 underline underline-offset-4"
        >
          {t("Open the Authority's search", "افتح بحث الهيئة")}
        </a>
      </div>
    </div>
  );
}

/**
 * Two blocks, always two blocks, never one number: the EDA registered pack price, and the published supplier
 * offers for the same pack. One API call, and the access rules live in the database function behind it, so this
 * renders nothing at all when there is nothing to show rather than inventing a placeholder.
 */
function ReferenceAndSupplierPrices({ productId }: { productId: string }) {
  const { t } = useLanguage();
  const [data, setData] = useState<{
    reference: { price_egp: number; pack_text: string; source_id: string; retrieved_at: string; eda_reg_no?: string | null } | null;
    supplier_offers: { supplier_name: string; price_egp: number; pack_text: string; effective_date: string | null }[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const base = (import.meta.env.VITE_PHARMALINK_API_URL as string | undefined) ?? "";
    if (!base) return;
    (async () => {
      try {
        // Signed-out read first: the public route returns exactly the two blocks below and nothing else, so a
        // pharmacist with no account sees the reference price too. No token is sent.
        const root = base.replace(/\/$/, "");
        // The October snapshot documents carry no $id, so a product loaded from the snapshot has its numeric
        // canonical id here while the reference table keys medicines as med_<canonical id>. Normalise, so both
        // paths ask about the same medicine.
        const medicineId = /^\d+$/.test(productId) ? `med_${productId}` : productId;
        const id = encodeURIComponent(medicineId);
        let response = await fetch(`${root}/pharmalink/public/prices?medicine_id=${id}`, {
          credentials: "omit",
          redirect: "error",
        });
        // Until the public route is deployed it answers 404. Fall back to the signed-in route so an account
        // holder keeps exactly what they see today; a visitor without one sees nothing, as today.
        if (!response.ok) {
          const token = await authSession.getToken();
          if (!token) return;
          response = await fetch(`${root}/pharmalink/prices/comparison?medicine_id=${id}`, {
            headers: { Authorization: `Bearer ${token}` },
            credentials: "omit",
            redirect: "error",
          });
        }
        if (!response.ok) return;
        const payload = (await response.json()).data;
        if (!cancelled && payload) setData({ reference: payload.reference ?? null, supplier_offers: payload.supplier_offers ?? [] });
      } catch {
        /* no comparison available: show nothing rather than a broken block */
      }
    })();
    return () => { cancelled = true; };
  }, [productId]);

  if (!data || (!data.reference && data.supplier_offers.length === 0)) return null;
  const cheapest = data.supplier_offers.reduce<number | null>((min, offer) => (min === null || offer.price_egp < min ? offer.price_egp : min), null);

  return (
    <div className="mt-4 space-y-3">
      {data.reference ? (
        <div className="rounded-md border border-emerald-600/30 bg-emerald-50/40 p-3 dark:bg-emerald-950/20">
          <p className="text-sm font-semibold">{t("Reference price (Egyptian Drug Authority)", "السعر المرجعي (هيئة الدواء المصرية)")}</p>
          <p className="text-lg font-bold tabular-nums">
            {data.reference.price_egp.toFixed(2)} {t("EGP", "ج.م")} · {data.reference.pack_text}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("Registered with the Authority", "مسجّل لدى الهيئة")}
            {data.reference.eda_reg_no ? ` · ${data.reference.eda_reg_no}` : ""}
            {" · "}
            {t("last checked", "آخر استعلام")} {new Date(data.reference.retrieved_at).toLocaleDateString()}
          </p>
        </div>
      ) : null}
      {data.supplier_offers.length > 0 ? (
        <div className="rounded-md border p-3">
          <p className="text-sm font-semibold">
            {t("Supplier offers", "عروض الموردين")} — {t("from", "من")} {cheapest?.toFixed(2)} {t("EGP", "ج.م")}
          </p>
          <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
            {data.supplier_offers.map((offer, index) => (
              <li key={`${offer.supplier_name}-${index}`}>
                {offer.supplier_name} · {offer.price_egp.toFixed(2)} {t("EGP", "ج.م")}
                {offer.effective_date ? ` · ${t("effective from", "سعر ساري من")} ${new Date(offer.effective_date).toLocaleDateString()}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
