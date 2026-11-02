import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SERVICE_CATEGORIES, type ServiceCategory } from "@/lib/marketplace/rules";
import {
  deleteListing, listListings, me, myProvider, openRequestsFor, saveListing, saveProvider, type ListingDoc, type ProviderDoc, type RequestDoc,
} from "@/lib/marketplace/api";
import { MarketDisclaimer, useCategoryLabel, useStatusLabel } from "./shared";

const splitList = (s: string) => s.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 30);

export default function ProviderDashboard() {
  const { t } = useLanguage();
  const cat = useCategoryLabel();
  const st = useStatusLabel();
  const [uid, setUid] = useState("");
  const [prov, setProv] = useState<ProviderDoc | null>(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [cats, setCats] = useState<ServiceCategory[]>([]);
  const [areas, setAreas] = useState("");
  const [licence, setLicence] = useState("");
  const [declared, setDeclared] = useState(false);
  const [active, setActive] = useState(true);
  const [listings, setListings] = useState<ListingDoc[]>([]);
  const [requests, setRequests] = useState<RequestDoc[]>([]);
  const [edit, setEdit] = useState<Partial<ListingDoc> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function load(u: string) {
    const p = await myProvider(u);
    setProv(p);
    if (p) {
      setName(p.display_name);
      setBio(p.bio ?? "");
      setCats(p.categories as ServiceCategory[]);
      setAreas(p.areas.join(", "));
      setLicence(p.licence_number ?? "");
      setDeclared(p.licence_declared);
      setActive(p.active);
      setListings(await listListings(p.$id));
      setRequests(await openRequestsFor(p));
    }
  }
  useEffect(() => {
    me()
      .then((u) => {
        setUid(u.id);
        return load(u.id);
      })
      .catch((e) => setMsg(String(e.message || e)));
  }, []);

  async function saveProfile() {
    if (!name.trim() || !cats.length || !splitList(areas).length) {
      setMsg(t("Name, at least one category and one area are required.", "الاسم وفئة ومنطقة واحدة على الأقل مطلوبة."));
      return;
    }
    try {
      await saveProvider(
        uid,
        { display_name: name.trim().slice(0, 120), bio: bio.slice(0, 1000), categories: cats, areas: splitList(areas), licence_number: licence.trim().slice(0, 64), licence_declared: declared, active },
        prov?.$id,
      );
      await load(uid);
      setMsg(t("Saved", "تم الحفظ"));
    } catch (e) {
      setMsg(String((e as Error).message || e));
    }
  }

  async function saveL() {
    if (!prov || !edit?.title || !edit.category) return;
    try {
      await saveListing(
        uid,
        prov.$id,
        { title: edit.title.slice(0, 120), category: edit.category, description: (edit.description ?? "").slice(0, 1000), price_from_egp: edit.price_from_egp || undefined, active: edit.active ?? true },
        edit.$id,
      );
      setEdit(null);
      setListings(await listListings(prov.$id));
    } catch (e) {
      setMsg(String((e as Error).message || e));
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4">
      <h1 className="text-2xl font-bold">{t("Provider dashboard", "لوحة مقدم الخدمة")}</h1>
      <MarketDisclaimer />
      {msg && <p className="text-sm">{msg}</p>}

      <section className="space-y-2 rounded-lg border p-3">
        <h2 className="font-semibold">{t("Profile", "الملف الشخصي")} {prov?.verified && <span className="ms-2 rounded bg-emerald-100 px-2 text-xs text-emerald-900">{t("Verified", "موثّق")}</span>}</h2>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Display name", "الاسم المعروض")} />
        <Textarea value={bio} onChange={(e) => setBio(e.target.value)} placeholder={t("About your service", "عن خدمتك")} />
        <div className="flex flex-wrap gap-2 text-sm">
          {SERVICE_CATEGORIES.map((c) => (
            <label key={c.id} className="flex items-center gap-1">
              <input type="checkbox" checked={cats.includes(c.id)} onChange={(e) => setCats((x) => (e.target.checked ? [...x, c.id] : x.filter((y) => y !== c.id)))} />
              {cat(c.id)}
            </label>
          ))}
        </div>
        <Input value={areas} onChange={(e) => setAreas(e.target.value)} placeholder={t("Cities/areas served, comma-separated (* = everywhere)", "المدن/المناطق، مفصولة بفواصل (* = كل مكان)")} />
        <Input value={licence} onChange={(e) => setLicence(e.target.value)} placeholder={t("Licence / registration number (if applicable)", "رقم الترخيص / القيد (إن وجد)")} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
          {t("I declare I hold any licence required for the services I offer.", "أُقر بأنني أحمل أي ترخيص مطلوب للخدمات التي أقدمها.")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("Accepting new requests", "أستقبل طلبات جديدة")}
        </label>
        <Button onClick={saveProfile}>{t("Save profile", "حفظ الملف")}</Button>
      </section>

      {prov && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{t("My service listings", "خدماتي المعروضة")}</h2>
            <Button size="sm" variant="outline" onClick={() => setEdit({ category: cats[0], active: true })}>{t("Add listing", "إضافة خدمة")}</Button>
          </div>
          {edit && (
            <div className="space-y-2 rounded-md border p-2">
              <Input value={edit.title ?? ""} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder={t("Title", "العنوان")} />
              <select className="w-full rounded-md border p-2 text-sm" value={edit.category ?? ""} onChange={(e) => setEdit({ ...edit, category: e.target.value as ServiceCategory })}>
                {SERVICE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{cat(c.id)}</option>)}
              </select>
              <Textarea value={edit.description ?? ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder={t("Description", "الوصف")} />
              <Input type="number" min={0} value={edit.price_from_egp ?? ""} onChange={(e) => setEdit({ ...edit, price_from_egp: Number(e.target.value) || undefined })} placeholder={t("Starting price (EGP, optional)", "السعر يبدأ من (ج.م، اختياري)")} />
              <div className="flex gap-2">
                <Button size="sm" onClick={saveL}>{t("Save", "حفظ")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>{t("Cancel", "إلغاء")}</Button>
              </div>
            </div>
          )}
          {listings.map((l) => (
            <div key={l.$id} className="flex items-center justify-between rounded-md border p-2 text-sm">
              <span>{l.title} · {cat(l.category)}{l.active ? "" : ` · ${t("hidden", "مخفية")}`}</span>
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setEdit(l)}>{t("Edit", "تعديل")}</Button>
                <Button size="sm" variant="ghost" onClick={async () => { await deleteListing(l.$id); setListings(await listListings(prov.$id)); }}>{t("Delete", "حذف")}</Button>
              </span>
            </div>
          ))}
        </section>
      )}

      {prov && (
        <section className="space-y-2">
          <h2 className="font-semibold">{t("Matching requests", "طلبات مطابقة")}</h2>
          {requests.length === 0 && <p className="text-sm text-muted-foreground">{t("No open requests in your categories and areas.", "لا توجد طلبات مفتوحة في فئاتك ومناطقك.")}</p>}
          {requests.map((r) => (
            <Link key={r.$id} href={`/services/request/${r.$id}`} className="block rounded-md border p-2 text-sm hover:bg-muted">
              {cat(r.category)} · {r.city}{r.area ? ` · ${r.area}` : ""} · {st(r.status)}
              <div className="line-clamp-2 text-xs text-muted-foreground">{r.description}</div>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
