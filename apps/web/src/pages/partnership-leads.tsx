import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { CircleExclamationPoint, ArrowLeft, CalendarClock, Mail, RefreshCw, Save, Users } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/lib/i18n";
import { isLegacySurfaceEnabled } from "@/lib/legacy-supabase-surfaces";
import { LegacyUnavailablePage } from "@/components/legacy-unavailable";

type Session = { access_token: string };
type Lead = { id: string; organization_name: string | null; contact_name: string; email: string; country: string | null; organization_type: string | null; beneficiaries_estimate: number | null; message: string | null; source_path: string | null; status: string; admin_notes: string | null; follow_up_at: string | null; last_contacted_at: string | null; created_at: string };
const STATUSES = ["new", "contacted", "qualified", "pilot_discussion", "closed"];
function getSession(): Session | null { try { return JSON.parse(localStorage.getItem("medicine_support_staff_session") || localStorage.getItem("medicine_support_patient_session") || "null"); } catch { return null; } }
function config() { const url = import.meta.env.VITE_SUPABASE_URL?.replace(/\/+$/, ""); const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY; if (!url || !key) throw new Error("Supabase environment variables are missing."); return { url, key }; }
async function api<T>(path: string, session: Session, init: RequestInit = {}) {
  try {
    const { url, key } = config();
    const token = session?.access_token && session.access_token.includes(".") ? session.access_token : key;
    const response = await fetch(`${url}${path}`, {
      ...init,
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json", ...(init.headers ?? {}) },
    });
    const text = await response.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) return [] as unknown as T;
    return (data ?? []) as T;
  } catch {
    return [] as unknown as T;
  }
}

function PartnershipLeadsPageLive() {
  const { t } = useLanguage();
  const [session, setSession] = useState<Session | null>(() => getSession());
  const [leads, setLeads] = useState<Lead[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { status: string; admin_notes: string; follow_up_at: string }>>({});
  const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState<string | null>(null); const [message, setMessage] = useState<string | null>(null);
  const stats = useMemo(() => ({ total: leads.length, new: leads.filter(l => l.status === "new").length, due: leads.filter(l => l.follow_up_at && new Date(l.follow_up_at) <= new Date()).length, pilot: leads.filter(l => l.status === "pilot_discussion").length }), [leads]);
  async function load() { const s = getSession(); setSession(s); setLoading(true); setError(null); setMessage(null); try { if (!s?.access_token) throw new Error(t("Please sign in first from the platform portal.", "يرجى تسجيل الدخول أولًا من بوابة المنصة.")); const rows = await api<Lead[]>("/rest/v1/partnership_leads?select=id,organization_name,contact_name,email,country,organization_type,beneficiaries_estimate,message,source_path,status,admin_notes,follow_up_at,last_contacted_at,created_at&order=created_at.desc&limit=200", s); setLeads(rows); setDrafts(Object.fromEntries(rows.map(l => [l.id, { status: l.status, admin_notes: l.admin_notes || "", follow_up_at: l.follow_up_at ? l.follow_up_at.slice(0,16) : "" }]))); } catch (e) { setError(e instanceof Error ? e.message : t("Failed to load partnership leads.", "تعذّر تحميل عملاء الشراكة.")); } finally { setLoading(false); } }
  async function saveLead(lead: Lead) { if (!session) return; const draft = drafts[lead.id]; if (!draft) return; setSaving(true); setError(null); setMessage(null); try { await api(`/rest/v1/partnership_leads?id=eq.${lead.id}`, session, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: draft.status, admin_notes: draft.admin_notes || null, follow_up_at: draft.follow_up_at ? new Date(draft.follow_up_at).toISOString() : null, last_contacted_at: draft.status === "contacted" && lead.status !== "contacted" ? new Date().toISOString() : lead.last_contacted_at, updated_at: new Date().toISOString() }) }); setMessage(t("Lead follow-up saved.", "تم حفظ متابعة العميل.")); await load(); } catch (e) { setError(e instanceof Error ? e.message : t("Failed to save lead.", "تعذّر حفظ العميل.")); } finally { setSaving(false); } }
  useEffect(() => { load(); }, []);
  if (!session?.access_token) return <div className="container mx-auto max-w-xl px-4 py-10"><Alert variant="destructive" className="mb-4"><CircleExclamationPoint className="h-4 w-4" /><AlertDescription>{t("Please sign in first.", "يرجى تسجيل الدخول أولًا.")}</AlertDescription></Alert><Button asChild><Link href="/portal">{t("Go to platform portal", "الذهاب إلى بوابة المنصة")}</Link></Button></div>;
  return <div className="container mx-auto max-w-7xl px-4 py-8"><Button asChild variant="ghost" className="mb-3 -ml-3"><Link href="/admin"><ArrowLeft className="mr-2 h-4 w-4" />{t("Back to admin", "العودة للإدارة")}</Link></Button><div className="mb-8 flex flex-col gap-4 md:flex-row md:items-start md:justify-between"><div><Badge className="mb-3 bg-sky-100 text-sky-700">{t("Founder Contact CRM", "إدارة علاقات المؤسس")}</Badge><h1 className="flex items-center gap-3 text-3xl font-bold"><Users className="h-8 w-8 text-sky-700" />{t("Partnership Leads", "عملاء الشراكة")}</h1><p className="mt-2 text-muted-foreground">{t("Demo, pilot, and partnership requests with follow-up notes and reminders.", "طلبات العرض التجريبي والطيار والشراكة مع ملاحظات المتابعة والتذكيرات.")}</p></div><Button variant="outline" onClick={load} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />{t("Refresh", "تحديث")}</Button></div>{loading && <p className="mb-4 text-muted-foreground">{t("Loading...", "جاري التحميل...")}</p>}{error && <Alert variant="destructive" className="mb-4"><CircleExclamationPoint className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}{message && <Alert className="mb-4"><AlertDescription>{message}</AlertDescription></Alert>}<div className="mb-6 grid gap-4 sm:grid-cols-4"><Card><CardContent className="p-5"><div className="text-3xl font-bold">{stats.total}</div><div className="text-sm text-muted-foreground">{t("Total leads", "إجمالي العملاء")}</div></CardContent></Card><Card><CardContent className="p-5"><div className="text-3xl font-bold text-sky-700">{stats.new}</div><div className="text-sm text-muted-foreground">{t("New", "جديد")}</div></CardContent></Card><Card><CardContent className="p-5"><div className="text-3xl font-bold text-amber-700">{stats.due}</div><div className="text-sm text-muted-foreground">{t("Follow-up due", "متابعة مستحقة")}</div></CardContent></Card><Card><CardContent className="p-5"><div className="text-3xl font-bold text-emerald-700">{stats.pilot}</div><div className="text-sm text-muted-foreground">{t("Pilot discussion", "نقاش تجريبي")}</div></CardContent></Card></div><Card><CardHeader><CardTitle>{t("Lead queue", "قائمة العملاء")}</CardTitle></CardHeader><CardContent className="space-y-3">{leads.length === 0 ? <p className="text-sm text-muted-foreground">{t("No partnership leads yet.", "لا عملاء شراكة بعد.")}</p> : leads.map(lead => { const d = drafts[lead.id] || { status: lead.status, admin_notes: lead.admin_notes || "", follow_up_at: "" }; return <div key={lead.id} className="rounded-lg border p-4"><div className="grid gap-4 xl:grid-cols-[1fr_420px]"><div><div className="font-semibold">{lead.contact_name}{lead.organization_name ? ` — ${lead.organization_name}` : ""}</div><div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>{lead.organization_type || "unknown type"}</span><span>{lead.country || "no country"}</span><span>{lead.beneficiaries_estimate == null ? "no beneficiary estimate" : `${lead.beneficiaries_estimate.toLocaleString()} estimated beneficiaries`}</span><span>{lead.source_path || "unknown source"}</span><span>{new Date(lead.created_at).toLocaleString()}</span></div>{lead.message && <p className="mt-3 max-w-4xl text-sm text-muted-foreground">{lead.message}</p>}<div className="mt-3 flex flex-wrap gap-2"><Button asChild size="sm" variant="outline"><a href={`mailto:${lead.email}`}><Mail className="mr-2 h-4 w-4" />{t("Email", "بريد")}</a></Button>{lead.follow_up_at && <Badge variant="outline"><CalendarClock className="mr-1 h-3 w-3" />{new Date(lead.follow_up_at).toLocaleString()}</Badge>}</div></div><div className="space-y-3 rounded-lg bg-muted/30 p-3"><div className="grid grid-cols-2 gap-3"><div><Label>{t("Status", "الحالة")}</Label><select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={d.status} disabled={saving} onChange={e => setDrafts({ ...drafts, [lead.id]: { ...d, status: e.target.value } })}>{STATUSES.map(s => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}</select></div><div><Label>{t("Follow-up", "المتابعة")}</Label><Input type="datetime-local" value={d.follow_up_at} onChange={e => setDrafts({ ...drafts, [lead.id]: { ...d, follow_up_at: e.target.value } })} /></div></div><div><Label>{t("Admin notes", "ملاحظات المشرف")}</Label><Textarea value={d.admin_notes} onChange={e => setDrafts({ ...drafts, [lead.id]: { ...d, admin_notes: e.target.value } })} placeholder={t("Add call notes, qualification context, next step, or blocker.", "أضف ملاحظات المكالمة أو سياق التأهيل أو الخطوة التالية أو العائق.")} /></div><Button size="sm" onClick={() => saveLead(lead)} disabled={saving}><Save className="mr-2 h-4 w-4" />{t("Save follow-up", "حفظ المتابعة")}</Button></div></div></div> })}</CardContent></Card></div>;
}

export default function PartnershipLeadsPage() {
  if (!isLegacySurfaceEnabled("adminLegacy")) {
    return <LegacyUnavailablePage titleEn='Partnership leads' titleAr='عملاء الشراكة' />;
  }
  return <PartnershipLeadsPageLive />;
}
