/**
 * /pharmacy/counter - pharmacy stock and a simple counter sale.
 *
 * One page, one pharmacy at a time: create your pharmacy if you have none, scan or type an item into
 * stock, put items in a cart, record the sale, and print a plain receipt. Stock is decremented by the
 * API inside the same transaction that records the sale, and every row is scoped to the signed-in
 * member by RLS - another pharmacy's stock is not readable from here even by id.
 *
 * Payment is a field that defaults to cash. No card payments, no VAT receipt, no refunds in this pass.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { BarcodeScanner } from "@/components/barcode-scanner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { phase2, Phase2ApiError } from "@/lib/aws-phase2/client";

type Pharmacy = { $id: string; name: string; address: string | null };
type Stock = {
  $id: string; name: string; barcode: string | null; unit: string;
  quantity: number | string; sale_price_egp: number | string | null; cost_price_egp: number | string | null;
  $updatedAt?: string;
};
type CartLine = { stock: Stock; quantity: number };
type Receipt = {
  sale: { $id: string; total_egp: number | string; payment_method: string; $createdAt?: string };
  items: Array<{ name: string; quantity: number; unit_price_egp: number; line_total_egp: number }>;
};

const money = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? "-" : `${Number(v).toFixed(2)} EGP`);

export default function PharmacyCounter() {
  const { t } = useLanguage();
  const [pharmacies, setPharmacies] = useState<Pharmacy[] | null>(null);
  const [pharmacyId, setPharmacyId] = useState("");
  const [stock, setStock] = useState<Stock[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newAddress, setNewAddress] = useState("");

  const [scanning, setScanning] = useState(false);
  const [form, setForm] = useState({ barcode: "", name: "", unit: "", quantity: "1", cost: "", price: "" });

  const [cart, setCart] = useState<CartLine[]>([]);
  const [payment, setPayment] = useState("cash");
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const call = useCallback(async <T,>(path: string, init?: { method?: "GET" | "POST"; body?: unknown }) =>
    phase2().request<T>(path, init as never), []);

  const loadPharmacies = useCallback(async () => {
    try {
      const list = await call<Pharmacy[]>("/v2/pharmacy/mine");
      setPharmacies(list);
      setPharmacyId(current => current || list[0]?.$id || "");
    } catch (e) {
      if (e instanceof Phase2ApiError && e.status === 401) setError(t("Sign in to use the counter.", "سجّل الدخول لاستخدام الكاشير."));
      else setError(e instanceof Error ? e.message : t("Could not load your pharmacy", "تعذر تحميل صيدليتك"));
      setPharmacies([]);
    }
  }, [call, t]);

  const loadStock = useCallback(async (id: string) => {
    if (!id) { setStock([]); return; }
    try { setStock(await call<Stock[]>(`/v2/pharmacy/${id}/stock`)); }
    catch (e) { setError(e instanceof Error ? e.message : t("Could not load stock", "تعذر تحميل المخزون")); }
  }, [call, t]);

  useEffect(() => { void loadPharmacies(); }, [loadPharmacies]);
  useEffect(() => { void loadStock(pharmacyId); }, [pharmacyId, loadStock]);

  const pharmacy = pharmacies?.find(p => p.$id === pharmacyId) ?? null;
  const total = useMemo(() => cart.reduce((sum, l) => sum + Number(l.stock.sale_price_egp ?? 0) * l.quantity, 0), [cart]);

  async function createPharmacy() {
    setBusy(true); setError(null); setNotice(null);
    try {
      const created = await call<Pharmacy>("/v2/pharmacy", { method: "POST", body: { name: newName.trim(), address: newAddress.trim() || undefined } });
      setNotice(t("Pharmacy created. It is yours to run.", "تم إنشاء الصيدلية. أصبحت مسؤولًا عنها."));
      setNewName(""); setNewAddress("");
      await loadPharmacies();
      setPharmacyId(created.$id);
    } catch (e) { setError(e instanceof Error ? e.message : t("Could not create the pharmacy", "تعذر إنشاء الصيدلية")); }
    finally { setBusy(false); }
  }

  async function addToStock() {
    if (!pharmacyId) return;
    const barcode = form.barcode.trim();
    const name = form.name.trim();
    const quantity = Number(form.quantity || "1");
    if (!name) { setError(t("Give the item a name before adding it.", "أدخل اسم الصنف قبل إضافته.")); return; }
    if (!Number.isFinite(quantity) || quantity < 0) { setError(t("Quantity must be a number.", "الكمية يجب أن تكون رقمًا.")); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await call(`/v2/pharmacy/${pharmacyId}/stock`, { method: "POST", body: {
        barcode: barcode || undefined, name, unit: form.unit.trim() || undefined, quantity,
        cost_price_egp: form.cost === "" ? undefined : Number(form.cost),
        sale_price_egp: form.price === "" ? undefined : Number(form.price),
      } });
      setNotice(t(`${name} added to stock (+${quantity}).`, `تمت إضافة ${name} إلى المخزون (+${quantity}).`));
      setForm({ barcode: "", name: "", unit: "", quantity: "1", cost: "", price: "" });
      await loadStock(pharmacyId);
    } catch (e) { setError(e instanceof Error ? e.message : t("Could not add to stock", "تعذر الإضافة إلى المخزون")); }
    finally { setBusy(false); }
  }

  function onScanned(code: string) {
    setScanning(false);
    setForm(f => ({ ...f, barcode: code }));
    setNotice(t(`Scanned ${code}. Check the name and quantity, then add it.`, `تم مسح ${code}. راجع الاسم والكمية ثم أضف.`));
  }

  function addToCart(row: Stock) {
    setReceipt(null);
    setCart(lines => {
      const found = lines.find(l => l.stock.$id === row.$id);
      if (found) return lines.map(l => (l.stock.$id === row.$id ? { ...l, quantity: l.quantity + 1 } : l));
      return [...lines, { stock: row, quantity: 1 }];
    });
  }

  function setLineQuantity(id: string, quantity: number) {
    setCart(lines => lines.map(l => (l.stock.$id === id ? { ...l, quantity: Math.max(0, quantity) } : l)).filter(l => l.quantity > 0));
  }

  async function recordSale() {
    if (!pharmacyId || cart.length === 0) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await call<Receipt>(`/v2/pharmacy/${pharmacyId}/sales`, { method: "POST", body: {
        payment_method: payment,
        items: cart.map(l => ({ stock_id: l.stock.$id, quantity: l.quantity })),
      } });
      setReceipt(result);
      setCart([]);
      await loadStock(pharmacyId);
    } catch (e) { setError(e instanceof Error ? e.message : t("Could not record the sale", "تعذر تسجيل البيع")); }
    finally { setBusy(false); }
  }

  if (pharmacies === null) {
    return <div className="container mx-auto max-w-3xl px-4 py-10 text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</div>;
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold">{t("Pharmacy counter", "كاشير الصيدلية")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Stock and counter sales for your own pharmacy. What you record here is private to this pharmacy.",
             "المخزون ومبيعات الكاشير لصيدليتك. ما تسجله هنا خاص بهذه الصيدلية فقط.")}
        </p>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}

      {pharmacies.length === 0 ? (
        <Card>
          <CardHeader><CardTitle>{t("Create your pharmacy", "أنشئ صيدليتك")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {t("No pharmacy is linked to this sign-in yet. Creating one makes you its first member and opens the counter straight away. MedS Hub staff verification is a separate step and does not block the counter.",
                 "لا توجد صيدلية مرتبطة بهذا الحساب. إنشاء صيدلية يجعلك أول عضو فيها ويُفتح الكاشير فورًا. تحقق فريق MedS Hub خطوة منفصلة ولا يمنع استخدام الكاشير.")}
            </p>
            <Input placeholder={t("Pharmacy name", "اسم الصيدلية")} value={newName} onChange={e => setNewName(e.target.value)} />
            <Input placeholder={t("Address (optional)", "العنوان (اختياري)")} value={newAddress} onChange={e => setNewAddress(e.target.value)} />
            <Button onClick={createPharmacy} disabled={busy || !newName.trim()}>
              {busy ? t("Creating…", "جارٍ الإنشاء…") : t("Create pharmacy", "إنشاء الصيدلية")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle>{pharmacy?.name ?? t("Your pharmacy", "صيدليتك")}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {pharmacies.length > 1 && (
                <select className="w-full rounded-md border bg-background p-2 text-sm" value={pharmacyId} onChange={e => { setPharmacyId(e.target.value); setCart([]); }}>
                  {pharmacies.map(p => <option key={p.$id} value={p.$id}>{p.name}</option>)}
                </select>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={() => setScanning(s => !s)}>
                  {scanning ? t("Stop camera", "إيقاف الكاميرا") : t("Scan a pack", "امسح علبة")}
                </Button>
                <span className="text-xs text-muted-foreground">{t("or type the barcode below", "أو اكتب الباركود أدناه")}</span>
              </div>
              {scanning && <BarcodeScanner active={scanning} onDetected={code => onScanned(code)} />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Add to stock", "إضافة إلى المخزون")}</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              <Input placeholder={t("Barcode", "الباركود")} value={form.barcode} onChange={e => setForm({ ...form, barcode: e.target.value })} />
              <Input placeholder={t("Item name", "اسم الصنف")} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <Input placeholder={t("Unit (box, strip…)", "الوحدة (علبة، شريط…)")} value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })} />
              <Input placeholder={t("Quantity", "الكمية")} value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })} inputMode="decimal" />
              <Input placeholder={t("Cost price (optional)", "سعر التكلفة (اختياري)")} value={form.cost} onChange={e => setForm({ ...form, cost: e.target.value })} inputMode="decimal" />
              <Input placeholder={t("Sale price (optional)", "سعر البيع (اختياري)")} value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} inputMode="decimal" />
              <div className="sm:col-span-2">
                <Button onClick={() => void addToStock()} disabled={busy}>{t("Add to stock", "إضافة إلى المخزون")}</Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Stock", "المخزون")}</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {stock.length === 0 && <p className="text-sm text-muted-foreground">{t("Nothing in stock yet. Scan a pack or add an item above.", "لا يوجد مخزون بعد. امسح علبة أو أضف صنفًا بالأعلى.")}</p>}
              {stock.map(row => (
                <div key={row.$id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                  <div>
                    <div className="font-medium">{row.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {row.barcode ? `${row.barcode} · ` : ""}{t("in stock", "متاح")}: {Number(row.quantity)} · {money(row.sale_price_egp)}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" disabled={Number(row.quantity) <= 0} onClick={() => addToCart(row)}>
                    {t("Add to cart", "أضف إلى السلة")}
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t("Counter sale", "بيع من الكاشير")}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {cart.length === 0 && <p className="text-sm text-muted-foreground">{t("The cart is empty.", "السلة فارغة.")}</p>}
              {cart.map(line => (
                <div key={line.stock.$id} className="flex items-center justify-between gap-3">
                  <span className="text-sm">{line.stock.name}</span>
                  <div className="flex items-center gap-2">
                    <Input className="w-20" value={String(line.quantity)} inputMode="decimal"
                      onChange={e => setLineQuantity(line.stock.$id, Number(e.target.value || "0"))} />
                    <span className="w-28 text-right text-sm">{money(Number(line.stock.sale_price_egp ?? 0) * line.quantity)}</span>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
                <label className="flex items-center gap-2 text-sm">
                  {t("Payment", "الدفع")}
                  <select className="rounded-md border bg-background p-2 text-sm" value={payment} onChange={e => setPayment(e.target.value)}>
                    <option value="cash">{t("Cash", "نقدًا")}</option>
                    <option value="other">{t("Other (recorded, not processed)", "أخرى (تُسجَّل فقط)")}</option>
                  </select>
                </label>
                <div className="text-lg font-semibold">{money(total)}</div>
              </div>
              <Button onClick={() => void recordSale()} disabled={busy || cart.length === 0}>
                {busy ? t("Recording…", "جارٍ التسجيل…") : t("Record sale", "تسجيل البيع")}
              </Button>
            </CardContent>
          </Card>

          {receipt && (
            <Card>
              <CardHeader><CardTitle>{t("Receipt", "الإيصال")}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="font-medium">{pharmacy?.name}</div>
                <div className="text-xs text-muted-foreground">
                  {receipt.sale.$createdAt ? new Date(receipt.sale.$createdAt).toLocaleString() : ""} · {t("payment", "الدفع")}: {receipt.sale.payment_method}
                </div>
                <ul className="divide-y">
                  {receipt.items.map((item, index) => (
                    <li key={index} className="flex justify-between py-1">
                      <span>{item.name} × {item.quantity}</span>
                      <span>{money(item.line_total_egp)}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex justify-between border-t pt-2 font-semibold">
                  <span>{t("Total", "الإجمالي")}</span><span>{money(receipt.sale.total_egp)}</span>
                </div>
                <Button variant="outline" onClick={() => window.print()}>{t("Print", "طباعة")}</Button>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
