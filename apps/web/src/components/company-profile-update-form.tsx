import { useState, FormEvent, useEffect } from "react";
import { usePatientAuth } from "@/lib/patient-auth";
import { fetchPublicCompanyProfile } from "@/lib/company-workspace-catalog";
import { updateCompanyWorkspaceProfile } from "@/lib/company-claim-server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useLanguage } from "@/lib/i18n";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function CompanyProfileUpdateForm({ companySlug }: { companySlug?: string } = {}) {
  const { t } = useLanguage();
  const { session } = usePatientAuth();
  
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  
  const [profileId, setProfileId] = useState<string | null>(null);
  
  // Form fields
  const [displayName, setDisplayName] = useState("");
  const [companyType, setCompanyType] = useState("pharma_company");
  const [description, setDescription] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [mobilePhone, setMobilePhone] = useState("");
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [whatsappSameAsMobile, setWhatsappSameAsMobile] = useState(false);
  const [publishContactPhones, setPublishContactPhones] = useState(false);
  const [loadedPublishContactPhones, setLoadedPublishContactPhones] = useState(false);
  const [country, setCountry] = useState("Egypt");
  const [city, setCity] = useState("Cairo");
  const [logoUrl, setLogoUrl] = useState("");

  // Array fields (comma separated in input for UX)
  const [therapeuticAreas, setTherapeuticAreas] = useState("");
  const [productCategories, setProductCategories] = useState("");
  const [capabilities, setCapabilities] = useState("");
  const [services, setServices] = useState("");
  const [differentiators, setDifferentiators] = useState("");
  const [supportPrograms, setSupportPrograms] = useState("");

  useEffect(() => {
    async function loadCompanyProfile() {
      if (!session?.user?.id) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        // Query user company membership or claim
        const targetSlug = companySlug || "soulpharma";
        const p = await fetchPublicCompanyProfile(targetSlug);

        if (p) {
          setProfileId(p.id);
          setDisplayName(p.display_name || "");
          setCompanyType(p.company_type || "pharma_company");
          setDescription(p.description || "");
          setWebsiteUrl(p.website_url || "");
          setContactEmail(p.contact_email || session?.user?.email || "");
          setMobilePhone(p.mobile_phone || "");
          setWhatsappPhone(p.whatsapp_phone || "");
          setWhatsappSameAsMobile(p.whatsapp_same_as_mobile === true);
          setPublishContactPhones(p.publish_contact_phones === true);
          setLoadedPublishContactPhones(p.publish_contact_phones === true);
          setCountry(p.country || "Egypt");
          setCity(p.city || "Cairo");
          setLogoUrl(p.logo_url || "");
          setTherapeuticAreas(p.therapeutic_areas.join(", "));
          setProductCategories(p.product_categories.join(", "));
          setCapabilities(p.capabilities.join(", "));
          setServices(p.services.join(", "));
          setDifferentiators(p.differentiators || "");
          setSupportPrograms(p.support_programs.join(", "));
        }
      } catch (err) {
        console.error("Error loading company profile:", err);
      } finally {
        setLoading(false);
      }
    }

    void loadCompanyProfile();
  }, [session?.user?.id, session?.user?.email, companySlug]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!session?.user?.id) return;

    setBusy(true);
    setError(null);
    setMessage(null);

    const parseList = (str: string) => str.split(",").map(s => s.trim()).filter(Boolean);

    const payload: Record<string, unknown> = {
      display_name: displayName.trim(),
      company_type: companyType,
      description: description.trim(),
      website_url: websiteUrl.trim(),
      contact_email: contactEmail.trim(),
      mobile_phone: mobilePhone.trim().slice(0, 32),
      whatsapp_phone: (whatsappSameAsMobile ? "" : whatsappPhone.trim()).slice(0, 32),
      whatsapp_same_as_mobile: whatsappSameAsMobile,
      country: country.trim(),
      city: city.trim(),
      logo_url: logoUrl.trim() || null,
      therapeutic_areas: parseList(therapeuticAreas),
      product_categories: parseList(productCategories),
      capabilities: parseList(capabilities),
      services: parseList(services),
      differentiators: differentiators.trim(),
      support_programs: parseList(supportPrograms),
      updated_at: new Date().toISOString(),
    };
    // Only send the new attribute when the checkbox changed, so a normal save
    // does not write an unprovisioned field and break profile edits before --apply.
    if (publishContactPhones !== loadedPublishContactPhones) {
      payload.publish_contact_phones = publishContactPhones;
    }

    try {
      const targetSlug = companySlug || "soulpharma";
      if (!profileId) {
        throw new Error(t(
          "This company profile is provisioned when a claim is approved.",
          "يتم إنشاء الملف التعريفي للشركة عند اعتماد الطلب.",
        ));
      }
      await updateCompanyWorkspaceProfile(profileId, targetSlug, payload);

      setLoadedPublishContactPhones(publishContactPhones);
      setMessage(t("Company profile updated successfully!", "تم تحديث الملف التعريفي للشركة بنجاح!"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not update company profile.", "تعذر تحديث الملف التعريفي للشركة."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <Spinner className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <Card className="mb-8 border-emerald-500/20 shadow-md">
      <CardHeader className="bg-gradient-to-r from-emerald-50/50 via-teal-50/30 to-background dark:from-emerald-950/20 dark:via-teal-950/10">
        <CardTitle className="flex items-center gap-2 text-xl font-bold text-emerald-800 dark:text-emerald-300">
          🏢 {t("Update Official Company Profile", "تحديث الملف التعريفي الرسمي للشركة")}
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-6">
        {error && (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert className="mb-4 border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{t("Official Company Name", "اسم الشركة الرسمي")}</Label>
              <Input
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                placeholder="Soul Pharma"
                required
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Company Type", "نوع الشركة / الكيان")}</Label>
              <Select value={companyType} onValueChange={setCompanyType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pharma_company">{t("Pharmaceutical Manufacturer", "شركة مصنعة للأدوية")}</SelectItem>
                  <SelectItem value="distributor">{t("Medical Distributor / Wholesaler", "موزع / تاجر جملة طبي")}</SelectItem>
                  <SelectItem value="biotech">{t("Biotech & Speciality", "شركة تكنولوجيا حيوية وتخصصية")}</SelectItem>
                  <SelectItem value="cosmetic">{t("Cosmetics & Personal Care", "مستحضرات التجميل والعناية الشخصية")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>{t("Contact Email", "البريد الإلكتروني للتواصل")}</Label>
              <Input
                type="email"
                value={contactEmail}
                onChange={e => setContactEmail(e.target.value)}
                placeholder="contact@soulpharma.com"
                required
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Mobile phone", "الهاتف المحمول")}</Label>
              <Input
                type="tel"
                value={mobilePhone}
                onChange={e => setMobilePhone(e.target.value)}
                maxLength={32}
                autoComplete="tel"
              />
            </div>

            <div className="space-y-2 md:col-span-2">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={whatsappSameAsMobile}
                  onChange={e => setWhatsappSameAsMobile(e.target.checked)}
                />
                <span>{t("WhatsApp is the same as the mobile number", "رقم واتساب هو نفسه رقم المحمول")}</span>
              </label>
              {whatsappSameAsMobile ? null : (
                <div className="space-y-2">
                  <Label>{t("WhatsApp number", "رقم واتساب")}</Label>
                  <Input
                    type="tel"
                    value={whatsappPhone}
                    onChange={e => setWhatsappPhone(e.target.value)}
                    maxLength={32}
                  />
                </div>
              )}
            </div>

            <div className="space-y-2 md:col-span-2 rounded-md border border-amber-300/80 bg-amber-50/70 p-3 dark:border-amber-700 dark:bg-amber-950/30">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={publishContactPhones}
                  onChange={e => setPublishContactPhones(e.target.checked)}
                />
                <span>
                  {t(
                    "Publish this mobile and WhatsApp number on the public company page. Leave unchecked to keep them private. Checking this makes the numbers visible to anyone who opens the page.",
                    "انشر رقم المحمول وواتساب على صفحة الشركة العامة. اترك الخيار دون تحديد لإبقائهما خاصّين. تحديد هذا الخيار يجعل الأرقام ظاهرة لأي شخص يفتح الصفحة.",
                  )}
                </span>
              </label>
            </div>

            <div className="space-y-2">
              <Label>{t("Official Website", "الموقع الإلكتروني الرسمي")}</Label>
              <Input
                type="url"
                value={websiteUrl}
                onChange={e => setWebsiteUrl(e.target.value)}
                placeholder="https://soulpharma.com"
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Country", "الدولة")}</Label>
              <Input
                value={country}
                onChange={e => setCountry(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Headquarters City", "مدينة المقر الرئيسي")}</Label>
              <Input
                value={city}
                onChange={e => setCity(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t("Company Description / Overview", "نبذة عن الشركة والأنشطة الرئيسية")}</Label>
            <Textarea
              rows={3}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder={t("Brief background about manufacturing capacity, history, and market presence...", "نبذة عن القدرة التصنيعية والتاريخ والتواجد في السوق...")}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div className="space-y-2">
              <Label>{t("Therapeutic Areas (comma separated)", "المجالات العلاجية (مفصولة بفواصل)")}</Label>
              <Input
                value={therapeuticAreas}
                onChange={e => setTherapeuticAreas(e.target.value)}
                placeholder="Cardiology, Oncology, Pediatrics, OTC"
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Product Categories (comma separated)", "فئات المنتجات (مفصولة بفواصل)")}</Label>
              <Input
                value={productCategories}
                onChange={e => setProductCategories(e.target.value)}
                placeholder="Prescription Medicines, OTC, Medical Devices"
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Manufacturing & Supply Capabilities", "إمكانيات التصنيع والإمداد")}</Label>
              <Input
                value={capabilities}
                onChange={e => setCapabilities(e.target.value)}
                placeholder="Sterile Injectables, Solid Oral Dosage, Cold Chain"
              />
            </div>

            <div className="space-y-2">
              <Label>{t("Services & Patient Programs", "الخدمات وبرامج رعاية المرضى")}</Label>
              <Input
                value={supportPrograms}
                onChange={e => setSupportPrograms(e.target.value)}
                placeholder="Co-pay assistance, Disease awareness, Free screening"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t("Official Logo / Document Image", "صورة الشعار أو ملف الاعتماد الرسمية")}</Label>
            <Input
              type="file"
              accept="image/*,.pdf"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const { uploadToAppwriteStorage } = await import("@/lib/appwrite-storage");
                  const res = await uploadToAppwriteStorage(file, "company_documents");
                  if (res?.url) setLogoUrl(res.url);
                } catch {}
              }}
            />
            {logoUrl && (
              <p className="text-xs text-emerald-600 truncate font-mono mt-1">
                ✓ Appwrite Bucket Logo: {logoUrl}
              </p>
            )}
          </div>

          <Button type="submit" disabled={busy} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold">
            {busy ? <Spinner className="mr-2 h-4 w-4 animate-spin" /> : null}
            {busy ? t("Saving Profile…", "جارٍ حفظ الملف…") : t("Save Official Company Profile", "حفظ الملف التعريفي الرسمي للشركة")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
