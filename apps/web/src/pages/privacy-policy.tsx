import { Fragment, useEffect } from "react";
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Shield, Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { B2BPrivacySection } from "@/components/b2b-privacy-section";
import {
  POLICY_UPDATED,
  POLICY_VERSION,
  PRIVACY_EMAIL_LIVE,
  SECTIONS,
  SUMMARY,
  VERSIONING,
  type Block,
} from "@/lib/privacy-policy-content";

function renderBlock(block: Block, key: number, t: (en: string, ar: string) => string) {
  if (block.kind === "p") return <p key={key}>{t(...block.text)}</p>;
  if (block.kind === "ul") {
    return (
      <ul key={key} className="list-disc ps-5 space-y-2">
        {block.items.map((item) => (
          <li key={item[0]}>{t(...item)}</li>
        ))}
      </ul>
    );
  }
  return (
    <div key={key} className="overflow-x-auto">
      <table className="w-full text-start text-xs border-collapse">
        <thead>
          <tr>
            {block.head.map((h) => (
              <th key={h[0]} className="border p-2 text-start font-semibold text-foreground">
                {t(...h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row) => (
            <tr key={row[0][0]}>
              {row.map((cell) => (
                <td key={cell[0]} className="border p-2 align-top">
                  {t(...cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PrivacyPolicyPage() {
  const { t } = useLanguage();

  // Deep links such as /privacy#analytics (used by the cookie consent bar): this page is lazy-loaded and the router
  // navigates with pushState, so the browser does not scroll to the fragment by itself.
  useEffect(() => {
    let id = window.location.hash.replace(/^#/, "");
    try {
      id = decodeURIComponent(id);
    } catch {
      /* malformed percent-encoding in the fragment: use it as typed */
    }
    if (!id) return;
    const frame = window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="container mx-auto max-w-4xl px-4 py-12 space-y-8">
      <div className="border-b pb-6 space-y-2">
        <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold text-sm">
          <Shield className="h-4 w-4" />
          <span>{t("Legal & Compliance", "الشروط والأحكام والامتثال")}</span>
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          {t("Privacy Policy & Data Governance", "سياسة الخصوصية وحوكمة البيانات")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t(
            `Version ${POLICY_VERSION} • Last updated: ${POLICY_UPDATED[0]} • Medicine Support Hub Platform`,
            `الإصدار ${POLICY_VERSION} • آخر تحديث: ${POLICY_UPDATED[1]} • منصة دليل الخدمات والأدوية الطبية`,
          )}
        </p>
      </div>

      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        <Card className="border-emerald-500/20 bg-emerald-50/50 dark:bg-emerald-950/20">
          <CardContent className="p-6 space-y-3">
            <h2 className="text-base font-bold text-foreground flex items-center gap-2">
              <Lock className="h-4 w-4 text-emerald-600" />
              {t("Medical Information & Privacy Assurance", "ضمان الخصوصية والبيانات الطبية")}
            </h2>
            <p>{t(...SUMMARY)}</p>
          </CardContent>
        </Card>

        {SECTIONS.map((section) => (
          <Fragment key={section.id}>
            {/* 3f (B2B pilot, renders only when the flag is on) sits between 3e and 3g (jobs) */}
            {section.id === "jobs" ? <B2BPrivacySection /> : null}
            <section id={section.id} className="space-y-3 scroll-mt-28">
              <h2 className="text-lg font-bold text-foreground">{t(...section.title)}</h2>
              {section.blocks.map((block, index) => renderBlock(block, index, t))}
            </section>
          </Fragment>
        ))}

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("4. Medical Disclaimer", "٤. إخلاء المسؤولية الطبية")}
          </h2>
          <Card className="border-amber-500/30 bg-amber-50/50 dark:bg-amber-950/20">
            <CardContent className="p-4 text-amber-900 dark:text-amber-200">
              {t(
                "The content provided on Medicine Support Hub is for informational and educational purposes only. It is not intended to be a substitute for professional medical advice, diagnosis, or treatment. Always seek the advice of your physician or qualified health provider.",
                "المعلومات المتوفرة على دليل الخدمات والأدوية هي لأغراض إعلامية وتثقيفية فقط، ولا تعتبر بديلاً عن الاستشارة الطبية المتخصصة أو التشخيص أو العلاج. احرص دائماً على استشارة الطبيب أو الصيدلي المختص.",
              )}
            </CardContent>
          </Card>
        </section>


        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("Android Advertising & Your Choices", "إعلانات أندرويد وخياراتك")}
          </h2>
          <p>
            {t(
              "When advertising is enabled in our Android app, Google AdMob provides non-personalized banners on the About and Manifesto pages. Google may process IP addresses (including approximate location), device and advertising identifiers, ad interactions, and diagnostic data to deliver and measure ads and prevent fraud. Non-personalized ads can still use identifiers and require consent.",
              "عند تفعيل الإعلانات في تطبيق أندرويد، تعرض Google AdMob إعلانات بانر غير مخصصة على صفحتي نبذة عنا والبيان. قد تعالج Google عناوين IP (بما يشمل الموقع التقريبي) ومعرّفات الجهاز والإعلانات والتفاعل مع الإعلانات وبيانات التشخيص لعرض الإعلانات وقياسها ومنع الاحتيال. قد تستخدم الإعلانات غير المخصصة معرّفات وتحتاج إلى موافقة.",
            )}
          </p>
          <p>
            {t(
              "RevenueCat measures ad impressions, clicks, and revenue using an anonymous SDK user identifier and a fixed public-page placement label. Automatic device-identifier collection in RevenueCat is disabled. Our advertising bridge does not send medicine searches, barcode values, patient information, email addresses, or account identifiers as ad targeting data.",
              "تقيس RevenueCat مرات ظهور الإعلانات والنقرات والإيرادات باستخدام معرّف مستخدم مجهول في حزمة البرمجيات وتسمية ثابتة لموضع الإعلان على الصفحات العامة. جمع معرّفات الجهاز تلقائياً في RevenueCat معطل. لا يرسل جسر الإعلانات كلمات البحث عن الأدوية أو قيم الباركود أو معلومات المرضى أو البريد الإلكتروني أو معرّفات الحسابات كبيانات لاستهداف الإعلانات.",
            )}
          </p>
          <p>
            {t(
              "In our Android app, ads are shown only on the About and Manifesto pages; they never appear on prescription, order or account screens. No prescription, order or health data is sent to Google AdMob or RevenueCat.",
              "في تطبيق أندرويد، تظهر الإعلانات فقط في صفحتي نبذة عنا والبيان، ولا تظهر أبداً في صفحات الروشتات أو الطلبات أو الحساب. لا تُرسل أي بيانات روشتات أو طلبات أو بيانات صحية إلى Google AdMob أو RevenueCat.",
            )}
          </p>
          <p>
            {t(
              "Where required, Google's consent form lets you accept, decline, or manage your choices before ads load. You can reopen the advertising privacy options from the app footer when available. You can also manage your advertising identifier in Android settings.",
              "حيثما يلزم، يتيح نموذج موافقة Google قبول اختياراتك أو رفضها أو إدارتها قبل تحميل الإعلانات. يمكنك إعادة فتح خيارات خصوصية الإعلانات من تذييل التطبيق عندما تكون متاحة، كما يمكنك إدارة معرّف الإعلانات في إعدادات أندرويد.",
            )}
          </p>
          <p>
            <a className="underline" href="https://policies.google.com/privacy">
              {t("Google Privacy Policy", "سياسة خصوصية Google")}
            </a>{" · "}
            <a className="underline" href="https://www.revenuecat.com/privacy/">
              {t("RevenueCat Privacy Policy", "سياسة خصوصية RevenueCat")}
            </a>
          </p>
        </section>

        <section className="space-y-3 border-t pt-4">
          <h2 className="text-lg font-bold text-foreground">
            {t("5. Contact, Versions & Privacy Inquiries", "٥. التواصل والإصدارات واستفسارات الخصوصية")}
          </h2>
          <p>
            {t(
              `For privacy questions, to exercise your rights, to withdraw consent or to request account data removal, email ${PRIVACY_EMAIL_LIVE}. We answer within 30 days.`,
              `لأي استفسارات تتعلق بالخصوصية أو لممارسة حقوقك أو سحب موافقتك أو لطلب حذف بيانات الحساب، راسلنا على ${PRIVACY_EMAIL_LIVE}. ونردّ خلال ٣٠ يوماً.`,
            )}
          </p>
          <p>
            {t(
              "To delete your account and data yourself in the app, or to request deletion without signing in, see ",
              "لحذف حسابك وبياناتك بنفسك من داخل التطبيق، أو لطلب الحذف دون تسجيل الدخول، راجع ",
            )}
            <Link href="/account-deletion" className="underline text-emerald-700 dark:text-emerald-400">
              {t("Account & data deletion", "حذف الحساب والبيانات")}
            </Link>
            .
          </p>
          <p>{t(...VERSIONING)}</p>
        </section>
      </div>
    </div>
  );
}
