import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SERVICE_CATEGORIES, categorizeRequest, type ServiceCategory } from "@/lib/marketplace/rules";
import { createRequest, listListings, me, myRequests, type ListingDoc, type RequestDoc } from "@/lib/marketplace/api";
import { BackendUnavailableNotice } from "@/components/backend-unavailable";
import { isBackendUnavailable, type BackendFailure } from "@/lib/backend-availability";
import { MarketDisclaimer, ReportButton, useCategoryLabel, useStatusLabel } from "./shared";

export default function MarketplaceHome() {
  const { t } = useLanguage();
  const cat = useCategoryLabel();
  const st = useStatusLabel();
  const [uid, setUid] = useState<string | null>(null);
  const [listings, setListings] = useState<ListingDoc[]>([]);
  const [mine, setMine] = useState<RequestDoc[]>([]);
  const [category, setCategory] = useState<ServiceCategory | "">("");
  const [description, setDescription] = useState("");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [preferred, setPreferred] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [backendFailure, setBackendFailure] = useState<BackendFailure | null>(null);

  useEffect(() => {
    listListings()
      .then(setListings)
      .catch((cause) => {
        if (isBackendUnavailable(cause)) setBackendFailure(cause.failure);
      });
    me()
      .then(async (u) => {
        setUid(u.id);
        setMine(await myRequests(u.id));
      })
      .catch(() => setUid(null));
  }, []);

  const suggested = !category && description ? categorizeRequest(description) : null;

  async function submit() {
    const c = (category || suggested) as ServiceCategory | null;
    if (!uid || !c || description.trim().length < 5 || !city.trim()) {
      setMsg(t("Choose a category, describe the service and enter your city.", "اختر الفئة، واوصف الخدمة، وأدخل مدينتك."));
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { doc, matched } = await createRequest({
        category: c,
        description: description.trim().slice(0, 1000),
        city: city.trim(),
        area: area.trim() || undefined,
        preferred_time: preferred || undefined,
      });
      setMine((m) => [doc, ...m]);
      setDescription("");
      setMsg(
        matched
          ? t(`Sent. ${matched} provider(s) in your area can quote.`, `تم الإرسال. ${matched} من مقدمي الخدمة في منطقتك يمكنهم إرسال عروض.`)
          : t("Sent. No providers cover this area yet — we logged the demand.", "تم الإرسال. لا يوجد مقدمو خدمة في هذه المنطقة بعد — سجّلنا الطلب."),
      );
    } catch (e) {
      setMsg(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">{t("Home & care services", "خدمات منزلية ورعاية")}</h1>
        <MarketDisclaimer />
        <Link href="/services/provider" className="text-sm text-primary underline">
          {t("Offer your services", "قدّم خدماتك")}
        </Link>
      </header>

      <section className="space-y-2 rounded-lg border p-3">
        <h2 className="font-semibold">{t("Request a service", "اطلب خدمة")}</h2>
        {!uid && <p className="text-sm">{t("Sign in to send a request.", "سجّل الدخول لإرسال طلب.")}</p>}
        <select className="w-full rounded-md border p-2 text-sm" value={category} onChange={(e) => setCategory(e.target.value as ServiceCategory)}>
          <option value="">{t("Category…", "الفئة…")}</option>
          {SERVICE_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>{cat(c.id)}</option>
          ))}
        </select>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t("What do you need? Don't include phone numbers or medical records.", "ماذا تحتاج؟ لا تكتب أرقام هواتف أو سجلات طبية.")}
        />
        {suggested && <p className="text-xs text-muted-foreground">{t("Suggested category:", "الفئة المقترحة:")} {cat(suggested)}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder={t("City", "المدينة")} />
          <Input value={area} onChange={(e) => setArea(e.target.value)} placeholder={t("Area (optional)", "المنطقة (اختياري)")} />
        </div>
        <Input type="datetime-local" value={preferred} onChange={(e) => setPreferred(e.target.value)} aria-label={t("Preferred time", "الوقت المفضل")} />
        <Button disabled={!uid || busy} onClick={submit}>{t("Send request", "إرسال الطلب")}</Button>
        {msg && <p className="text-sm">{msg}</p>}
      </section>

      {uid && mine.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">{t("My requests", "طلباتي")}</h2>
          {mine.map((r) => (
            <Link key={r.$id} href={`/services/request/${r.$id}`} className="block rounded-md border p-2 text-sm hover:bg-muted">
              {cat(r.category)} · {r.city} · <span className="font-medium">{st(r.status)}</span>
            </Link>
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">{t("Available services", "الخدمات المتاحة")}</h2>
        {backendFailure && <BackendUnavailableNotice failure={backendFailure} />}
        {!backendFailure && listings.length === 0 && <p className="text-sm text-muted-foreground">{t("No listings yet.", "لا توجد خدمات بعد.")}</p>}
        {listings.map((l) => (
          <div key={l.$id} className="flex items-start justify-between rounded-md border p-2 text-sm">
            <div>
              <div className="font-medium">{l.title}</div>
              <div className="text-xs text-muted-foreground">
                {cat(l.category)}
                {l.price_from_egp ? ` · ${t("from", "من")} ${l.price_from_egp} ${t("EGP", "ج.م")}` : ""}
              </div>
              {l.description && <p className="mt-1">{l.description}</p>}
            </div>
            <ReportButton type="listing" id={l.$id} />
          </div>
        ))}
      </section>
    </div>
  );
}
