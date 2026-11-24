import { useEffect, useState } from "react";
import { Link } from "wouter";
import { CircleExclamationPoint, BuildingComplex, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePatientAuth } from "@/lib/patient-auth";
import { useLanguage } from "@/lib/i18n";
import { isLegacySurfaceEnabled } from "@/lib/legacy-supabase-surfaces";
import { LegacyUnavailablePage } from "@/components/legacy-unavailable";

type Organization = {
  id: string;
  name: string;
  organization_type: string;
  city: string | null;
  country: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  notes: string | null;
  is_active: boolean;
};
type ProfileRole = { role?: string | null };
const ORG_TYPES = [
  "ngo",
  "commercial_pharmacy",
  "pharma_company",
  "psp",
  "donor",
  "supplier",
  "pharmacy_partner",
  "hospital",
  "corporate_csr",
  "government_program",
];
const SELECT =
  "id,name,organization_type,city,country,contact_email,contact_phone,notes,is_active";

function PlatformAdminLive() {
  const { t } = useLanguage();
  const { isAuthenticated, profile, supabaseFetch } = usePatientAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [draft, setDraft] = useState({
    name: "",
    organization_type: "ngo",
    country: "Egypt",
    city: "",
    contact_email: "",
    contact_phone: "",
    notes: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const profileRole = (profile as typeof profile & ProfileRole)?.role ?? "";
  const isAdmin = ["super_admin", "platform_admin", "admin"].includes(profileRole);

  async function load() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (!isAuthenticated)
        throw new Error(t("Please sign in first.", "يرجى تسجيل الدخول أولًا."));
      if (!isAdmin)
        throw new Error(
          t(
            "Only platform admins can manage organizations.",
            "مدراء المنصة فقط يمكنهم إدارة المنظمات.",
          ),
        );
      setOrganizations(
        await supabaseFetch<Organization[]>(
          `/rest/v1/organizations?select=${SELECT}&order=name.asc&limit=500`,
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Could not load organizations.", "تعذّر تحميل المنظمات."),
      );
    } finally {
      setLoading(false);
    }
  }

  async function createOrganization(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.name.trim()) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const created = await supabaseFetch<Organization[]>(
        `/rest/v1/organizations?select=${SELECT}`,
        {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            ...draft,
            name: draft.name.trim(),
            city: draft.city || null,
            contact_email: draft.contact_email || null,
            contact_phone: draft.contact_phone || null,
            notes: draft.notes || null,
            is_active: true,
          }),
        },
      );
      setOrganizations((current) => [created[0], ...current].filter(Boolean));
      setDraft({
        name: "",
        organization_type: "ngo",
        country: "Egypt",
        city: "",
        contact_email: "",
        contact_phone: "",
        notes: "",
      });
      setMessage(t("Organization added.", "تمت إضافة المنظمة."));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Failed to add organization.", "تعذّر إضافة المنظمة."),
      );
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    load();
  }, [isAuthenticated, profileRole]);

  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      <div className="mb-8 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("Platform Administration", "إدارة المنصة")}
          </div>
          <h1 className="text-3xl font-bold">{t("Organizations", "المنظمات")}</h1>
          <p className="text-muted-foreground">
            {t(
              "Add NGOs, pharmacies, companies, PSPs, donors, suppliers, hospitals, and partners.",
              "أضف جمعيات وصيدليات وشركات وبرامج دعم مرضى ومتبرعين وموردين ومستشفيات وشركاء.",
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href="/admin">{t("Users", "المستخدمون")}</Link>
          </Button>
          <Button variant="outline" onClick={load}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {t("Refresh", "تحديث")}
          </Button>
        </div>
      </div>
      {loading && (
        <p className="mb-4 text-muted-foreground">{t("Loading...", "جاري التحميل...")}</p>
      )}
      {error && (
        <Alert variant="destructive" className="mb-4">
          <CircleExclamationPoint className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <Alert className="mb-4">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BuildingComplex className="h-5 w-5" />
              {t("Add organization", "إضافة منظمة")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={createOrganization} className="space-y-3">
              <div>
                <Label>{t("Name", "الاسم")}</Label>
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label>{t("Type", "النوع")}</Label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={draft.organization_type}
                  onChange={(e) =>
                    setDraft({ ...draft, organization_type: e.target.value })
                  }
                >
                  {ORG_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label>{t("Country", "البلد")}</Label>
                  <Input
                    value={draft.country}
                    onChange={(e) =>
                      setDraft({ ...draft, country: e.target.value })
                    }
                  />
                </div>
                <div>
                  <Label>{t("City", "المدينة")}</Label>
                  <Input
                    value={draft.city}
                    onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label>{t("Email", "البريد")}</Label>
                  <Input
                    value={draft.contact_email}
                    onChange={(e) =>
                      setDraft({ ...draft, contact_email: e.target.value })
                    }
                  />
                </div>
                <div>
                  <Label>{t("Phone", "الهاتف")}</Label>
                  <Input
                    value={draft.contact_phone}
                    onChange={(e) =>
                      setDraft({ ...draft, contact_phone: e.target.value })
                    }
                  />
                </div>
              </div>
              <div>
                <Label>{t("Notes", "ملاحظات")}</Label>
                <Textarea
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                />
              </div>
              <Button type="submit" disabled={saving}>
                {saving
                  ? t("Adding...", "جاري الإضافة...")
                  : t("Add", "إضافة")}
              </Button>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("Organization list", "قائمة المنظمات")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {organizations.map((org) => (
              <div key={org.id} className="rounded-lg border p-3">
                <div className="flex justify-between gap-3">
                  <div>
                    <div className="font-semibold">{org.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {org.organization_type} • {" "}
                      {org.city || t("No city", "بدون مدينة")},{" "}
                      {org.country || t("No country", "بدون بلد")}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {org.contact_email ||
                        org.contact_phone ||
                        t("No contact", "بدون تواصل")}
                    </div>
                  </div>
                  <Badge variant={org.is_active ? "default" : "outline"}>
                    {org.is_active
                      ? t("active", "نشط")
                      : t("inactive", "غير نشط")}
                  </Badge>
                </div>
                {org.notes && (
                  <p className="mt-2 text-xs text-muted-foreground">{org.notes}</p>
                )}
              </div>
            ))}
            {!organizations.length && (
              <p className="text-sm text-muted-foreground">
                {t("No organizations yet.", "لا توجد منظمات بعد.")}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function PlatformAdmin() {
  if (!isLegacySurfaceEnabled("adminLegacy")) {
    return <LegacyUnavailablePage titleEn='Platform admin' titleAr='إدارة المنصة' />;
  }
  return <PlatformAdminLive />;
}
