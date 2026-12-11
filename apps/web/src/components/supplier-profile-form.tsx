/**
 * Company profile editing on the AWS Phase 2 API.
 *
 * Reads GET /v2/supplier/profile and saves PATCH /v2/supplier/profile. Only the fields the supplier_profiles
 * table actually stores are shown. The old Appwrite form also had company type, publish flags and a map picker;
 * those are not in the table yet, so they are not rendered rather than left as inputs whose values would be
 * silently dropped.
 */
import { useCallback, useEffect, useState } from "react";
import { Building2, CircleCheck, LoaderCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/lib/i18n";
import { Phase2ApiError, phase2 } from "@/lib/aws-phase2/client";

type Profile = {
  company_slug: string;
  company_name: string | null;
  website: string | null;
  about: string | null;
  phone: string | null;
  address: string | null;
  logo_url: string | null;
  public_email: string | null;
  can_edit?: boolean;
};

const TEXT_FIELDS = ["company_name", "public_email", "phone", "website", "address"] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Draft = Record<TextField, string> & { about: string };

const EMPTY: Draft = {
  company_name: "",
  public_email: "",
  phone: "",
  website: "",
  address: "",
  about: "",
};

function toDraft(row: Profile): Draft {
  return {
    company_name: row.company_name ?? "",
    public_email: row.public_email ?? "",
    phone: row.phone ?? "",
    website: row.website ?? "",
    address: row.address ?? "",
    about: row.about ?? "",
  };
}

export function SupplierProfileForm({
  companySlug,
  companyName,
}: {
  companySlug: string;
  companyName: string;
}) {
  const { t } = useLanguage();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const row = await phase2().request<Profile>("/v2/supplier/profile", {
        query: { company: companySlug },
      });
      setProfile(row);
      setDraft(toDraft(row));
    } catch (err) {
      setError(
        err instanceof Phase2ApiError
          ? err.message
          : t("Could not load the company profile.", "تعذر تحميل ملف الشركة."),
      );
    } finally {
      setLoading(false);
    }
  }, [companySlug, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = (key: keyof Draft) => (value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };

  const clearedField = (Object.keys(draft) as (keyof Draft)[]).find(
    (key) => draft[key].trim() === "" && (profile?.[key as keyof Profile] ?? "") !== "",
  );

  async function save() {
    if (clearedField) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const row = await phase2().request<Profile>("/v2/supplier/profile", {
        method: "PATCH",
        body: { company: companySlug, ...draft },
      });
      setProfile(row);
      setDraft(toDraft(row));
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Phase2ApiError
          ? err.message
          : t("Could not save the company profile.", "تعذر حفظ ملف الشركة."),
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          {t("Loading the company profile…", "جارٍ تحميل ملف الشركة…")}
        </CardContent>
      </Card>
    );
  }

  const canEdit = profile?.can_edit !== false;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Building2 className="h-5 w-5 text-primary" />
          {t("Company profile", "ملف الشركة")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {t(
            "These details are what buyers and the public company page see. Only a verified representative of this company can change them.",
            "هذه البيانات هي ما يراه المشترون وصفحة الشركة العامة. لا يغيّرها إلا ممثل موثّق لهذه الشركة.",
          )}
        </p>

        {!canEdit && (
          <Alert>
            <AlertDescription>
              {t(
                "Your account can view this profile but is not recorded as a verified representative, so saving is switched off.",
                "حسابك يستطيع عرض هذا الملف لكنه غير مسجّل كممثل موثّق، لذلك الحفظ متوقف.",
              )}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="profile-name">{t("Company name", "اسم الشركة")}</Label>
            <Input
              id="profile-name"
              value={draft.company_name}
              disabled={!canEdit}
              onChange={(event) => set("company_name")(event.target.value)}
              placeholder={companyName}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-email">{t("Public email", "البريد العام")}</Label>
            <Input
              id="profile-email"
              type="email"
              value={draft.public_email}
              disabled={!canEdit}
              onChange={(event) => set("public_email")(event.target.value)}
              placeholder="orders@company.com"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-phone">{t("Phone", "الهاتف")}</Label>
            <Input
              id="profile-phone"
              value={draft.phone}
              disabled={!canEdit}
              onChange={(event) => set("phone")(event.target.value)}
              placeholder="+20 3 000 0000"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-website">{t("Website", "الموقع")}</Label>
            <Input
              id="profile-website"
              value={draft.website}
              disabled={!canEdit}
              onChange={(event) => set("website")(event.target.value)}
              placeholder="https://company.com"
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="profile-address">{t("Address", "العنوان")}</Label>
          <Input
            id="profile-address"
            value={draft.address}
            disabled={!canEdit}
            onChange={(event) => set("address")(event.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="profile-about">{t("About the company", "عن الشركة")}</Label>
          <Textarea
            id="profile-about"
            rows={5}
            value={draft.about}
            disabled={!canEdit}
            onChange={(event) => set("about")(event.target.value)}
          />
        </div>

        {clearedField && (
          <Alert>
            <AlertDescription>
              {t(
                "Removing a saved value is not supported yet. Fill the field back in, or leave it as it is.",
                "حذف قيمة محفوظة غير مدعوم بعد. أعد تعبئة الحقل أو اتركه كما هو.",
              )}
            </AlertDescription>
          </Alert>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {saved && (
          <Alert>
            <AlertDescription className="flex items-center gap-2">
              <CircleCheck className="h-4 w-4" />
              {t("Saved. Buyers see this now.", "تم الحفظ. يرى المشترون هذا الآن.")}
            </AlertDescription>
          </Alert>
        )}

        {canEdit && (
          <Button onClick={() => void save()} disabled={saving || Boolean(clearedField)}>
            {saving && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
            {t("Save profile", "حفظ الملف")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
