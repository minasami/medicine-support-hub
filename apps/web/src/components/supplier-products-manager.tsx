/**
 * Supplier price list on the AWS B2B catalogue API.
 *
 * GET /v2/b2b/suppliers/{slug}/products?scope=manage (inactive items included), POST /v2/b2b/supplier/products,
 * PATCH /v2/b2b/supplier/products/{productId}. The API already owns supplier products, so this adds no new routes:
 * it replaces the Appwrite product listing that the Cognito sign-in can no longer call.
 */
import { FormEvent, useCallback, useEffect, useState } from "react";
import { LoaderCircle, PencilLine, Pill, Plus } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/i18n";
import { Phase2ApiError, phase2 } from "@/lib/aws-phase2/client";

type Product = {
  /** The API returns document ids as $id; older shapes used id. */
  $id?: string;
  id?: string;
  name: string;
  unit: string | null;
  pack_size: string | null;
  price_egp: string | number | null;
  is_active: boolean;
};

type Draft = { name: string; unit: string; pack_size: string; price_egp: string };

const EMPTY: Draft = { name: "", unit: "", pack_size: "", price_egp: "" };

function rowId(product: Product): string {
  return product.$id ?? product.id ?? "";
}

function toDraft(product: Product): Draft {
  return {
    name: product.name ?? "",
    unit: product.unit ?? "",
    pack_size: product.pack_size ?? "",
    price_egp: product.price_egp === null || product.price_egp === undefined ? "" : String(product.price_egp),
  };
}

export function SupplierProductsManager({
  companySlug,
  companyName,
}: {
  companySlug: string;
  companyName: string;
}) {
  const { t } = useLanguage();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(EMPTY);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await phase2().request<Product[]>(`/v2/b2b/suppliers/${companySlug}/products`, {
        query: { scope: "manage" },
      });
      setProducts(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(
        err instanceof Phase2ApiError
          ? err.message
          : t("Could not load the price list.", "تعذر تحميل قائمة الأسعار."),
      );
    } finally {
      setLoading(false);
    }
  }, [companySlug, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const price = (value: string) => Number(value.replace(/,/g, ""));

  async function addProduct(event: FormEvent) {
    event.preventDefault();
    const name = draft.name.trim();
    const value = price(draft.price_egp);
    if (!name || !Number.isFinite(value) || value < 0) return;
    setBusy(true);
    setError(null);
    try {
      await phase2().request<Product>("/v2/b2b/supplier/products", {
        method: "POST",
        body: {
          company_slug: companySlug,
          name,
          unit: draft.unit.trim(),
          pack_size: draft.pack_size.trim(),
          price_egp: value,
        },
      });
      setDraft(EMPTY);
      setAdding(false);
      await load();
    } catch (err) {
      setError(
        err instanceof Phase2ApiError ? err.message : t("Could not add the product.", "تعذر إضافة المنتج."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(product: Product) {
    const value = price(edit.price_egp);
    if (!edit.name.trim() || !Number.isFinite(value) || value < 0) return;
    setBusy(true);
    setError(null);
    try {
      const row = await phase2().request<Product>(`/v2/b2b/supplier/products/${rowId(product)}`, {
        method: "PATCH",
        body: {
          name: edit.name.trim(),
          unit: edit.unit.trim(),
          pack_size: edit.pack_size.trim(),
          price_egp: value,
        },
      });
      setProducts((current) => current.map((item) => (rowId(item) === rowId(row) ? { ...item, ...row } : item)));
      setEditingId(null);
    } catch (err) {
      setError(
        err instanceof Phase2ApiError ? err.message : t("Could not save the product.", "تعذر حفظ المنتج."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(product: Product) {
    setBusy(true);
    setError(null);
    try {
      const row = await phase2().request<Product>(`/v2/b2b/supplier/products/${rowId(product)}`, {
        method: "PATCH",
        body: { is_active: !product.is_active },
      });
      setProducts((current) => current.map((item) => (rowId(item) === rowId(row) ? { ...item, ...row } : item)));
    } catch (err) {
      setError(
        err instanceof Phase2ApiError ? err.message : t("Could not change the product.", "تعذر تغيير المنتج."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Pill className="h-5 w-5 text-primary" />
          {t("Price list", "قائمة الأسعار")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {t(
            "These are the products buyers can order from this company, at the prices you set. Only active products appear in the buyer catalogue.",
            "هذه المنتجات التي يمكن للمشترين طلبها من الشركة، بالأسعار التي تحددها. تظهر المنتجات النشطة فقط في كتالوج المشترين.",
          )}
        </p>

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            {t("Loading the price list…", "جارٍ تحميل قائمة الأسعار…")}
          </div>
        ) : products.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("No products yet. Add the first one below.", "لا توجد منتجات بعد. أضف الأول بالأسفل.")}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {products.map((product) => (
              <li key={rowId(product)} className="px-4 py-3">
                {editingId === rowId(product) ? (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input
                        aria-label={t("Product name", "اسم المنتج")}
                        value={edit.name}
                        onChange={(event) => setEdit({ ...edit, name: event.target.value })}
                      />
                      <Input
                        aria-label={t("Price in EGP", "السعر بالجنيه")}
                        inputMode="decimal"
                        value={edit.price_egp}
                        onChange={(event) => setEdit({ ...edit, price_egp: event.target.value })}
                      />
                      <Input
                        aria-label={t("Unit", "الوحدة")}
                        value={edit.unit}
                        onChange={(event) => setEdit({ ...edit, unit: event.target.value })}
                      />
                      <Input
                        aria-label={t("Pack size", "حجم العبوة")}
                        value={edit.pack_size}
                        onChange={(event) => setEdit({ ...edit, pack_size: event.target.value })}
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={busy} onClick={() => void saveEdit(product)}>
                        {t("Save", "حفظ")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                        {t("Cancel", "إلغاء")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{product.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {[product.pack_size, product.unit].filter(Boolean).join(" · ") || t("no pack details", "بدون تفاصيل عبوة")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">
                        {product.price_egp === null || product.price_egp === undefined
                          ? t("no price", "بدون سعر")
                          : `${Number(product.price_egp).toFixed(2)} ${t("EGP", "ج.م")}`}
                      </span>
                      <Badge variant={product.is_active ? "secondary" : "outline"}>
                        {product.is_active ? t("Active", "نشط") : t("Hidden", "مخفي")}
                      </Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(rowId(product));
                          setEdit(toDraft(product));
                        }}
                      >
                        <PencilLine className="mr-1 h-4 w-4" />
                        {t("Edit", "تعديل")}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void toggleActive(product)}>
                        {product.is_active ? t("Hide", "إخفاء") : t("Show", "إظهار")}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {adding ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={addProduct}>
            <div className="space-y-2">
              <Label htmlFor="product-name">{t("Product name", "اسم المنتج")}</Label>
              <Input
                id="product-name"
                required
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder={t("e.g. Amlodipine 5 mg tablets", "مثال: أملوديبين ٥ مجم أقراص")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-price">{t("Price in EGP", "السعر بالجنيه")}</Label>
              <Input
                id="product-price"
                required
                inputMode="decimal"
                value={draft.price_egp}
                onChange={(event) => setDraft({ ...draft, price_egp: event.target.value })}
                placeholder="0.00"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-pack">{t("Pack size", "حجم العبوة")}</Label>
              <Input
                id="product-pack"
                value={draft.pack_size}
                onChange={(event) => setDraft({ ...draft, pack_size: event.target.value })}
                placeholder={t("e.g. 30 tablets", "مثال: ٣٠ قرصًا")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-unit">{t("Unit", "الوحدة")}</Label>
              <Input
                id="product-unit"
                value={draft.unit}
                onChange={(event) => setDraft({ ...draft, unit: event.target.value })}
                placeholder={t("e.g. box", "مثال: علبة")}
              />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={busy}>
                {busy && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
                {t("Add product", "إضافة منتج")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                {t("Cancel", "إلغاء")}
              </Button>
            </div>
          </form>
        ) : (
          <Button onClick={() => setAdding(true)} variant="outline">
            <Plus className="mr-2 h-4 w-4" />
            {t("Add a product", "إضافة منتج")} — {companyName}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
