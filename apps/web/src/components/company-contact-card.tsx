/**
 * Public contact block for a company page (B2B pilot, behind VITE_B2B_PILOT_ENABLED).
 * Shows only what the company's Appwrite profile publishes AND only when that profile is
 * verified + public (see toPublicCompanyContact). Nothing is invented: absent -> empty state.
 */
import { Earth, Mail, MapPin, MessageCircle, Phone, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import type { CompanyProfileState, PublicCompanyContact } from "@/lib/b2b/company-profile-view";

export function CompanyContactCard({
  contact,
  state,
}: {
  contact: PublicCompanyContact | null;
  state: CompanyProfileState;
}) {
  const { t, language } = useLanguage();
  return (
    <Card dir={language === "ar" ? "rtl" : "ltr"}>
      <CardHeader>
        <CardTitle className="text-lg">
          {t("Company contact details", "بيانات التواصل مع الشركة")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {contact ? (
          <>
            <p className="mb-3 text-xs text-muted-foreground">
              {t(
                "Published in this company's MedS Hub profile.",
                "منشورة في ملف الشركة على MedS Hub.",
              )}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {contact.address ? (
                <Item icon={MapPin} label={t("Address", "العنوان")} value={contact.address} autoDir />
              ) : null}
              {contact.email ? (
                <Item
                  icon={Mail}
                  label={t("Email", "البريد الإلكتروني")}
                  value={contact.email}
                  href={`mailto:${contact.email}`}
                />
              ) : null}
              {contact.phone && contact.phoneHref ? (
                <Item
                  icon={Phone}
                  label={t("Phone", "الهاتف")}
                  value={contact.phone}
                  href={`tel:${contact.phoneHref}`}
                />
              ) : null}
              {contact.whatsapp ? (
                <Item
                  icon={MessageCircle}
                  label={t("WhatsApp", "واتساب")}
                  value={contact.whatsapp}
                  href={contact.whatsappDigits ? `https://wa.me/${contact.whatsappDigits}` : undefined}
                />
              ) : null}
              {contact.website && contact.websiteHost ? (
                <Item
                  icon={Earth}
                  label={t("Website", "الموقع الإلكتروني")}
                  value={contact.websiteHost}
                  href={contact.website}
                />
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {state === "loading"
              ? t("Loading…", "جاري التحميل…")
              : state === "unknown"
              ? t(
                  "Contact details could not be loaded right now.",
                  "تعذّر تحميل بيانات التواصل الآن.",
                )
              : state === "verified"
                ? t(
                    "This company has not published contact details on MedS Hub.",
                    "لم تنشر هذه الشركة بيانات تواصل على MedS Hub.",
                  )
                : t(
                    "No public contact details are available for this company on MedS Hub.",
                    "لا توجد بيانات تواصل عامة لهذه الشركة على MedS Hub.",
                  )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Item({
  icon: Icon,
  label,
  value,
  href,
  autoDir = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  href?: string;
  /** Address may include Arabic; keep first-strong direction. Phone, email and URLs stay LTR. */
  autoDir?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
        <Icon className="h-4 w-4" aria-hidden="true" />
        {label}
      </span>
      <bdi
        className="mt-1 block break-words text-sm font-medium"
        dir={autoDir ? "auto" : "ltr"}
      >
        {value}
      </bdi>
    </>
  );
  return href ? (
    <a
      href={href}
      target={href.startsWith("http") ? "_blank" : undefined}
      rel="noopener noreferrer"
      className="rounded-xl border bg-background p-3 hover:border-primary/50"
    >
      {body}
    </a>
  ) : (
    <div className="rounded-xl border bg-background p-3">{body}</div>
  );
}
