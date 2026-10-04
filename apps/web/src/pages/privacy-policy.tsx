import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Shield, Lock, FileText, CheckCircle2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export default function PrivacyPolicyPage() {
  const { t } = useLanguage();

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
            "Effective Date: October 2026 • Medicine Support Hub Platform",
            "تاريخ النفاذ: أكتوبر ٢٠٢٦ • منصة دليل الخدمات والأدوية الطبية",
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
            <p>
              {t(
                "Medicine Support Hub is dedicated to providing transparent pharmaceutical information while safeguarding user privacy. We do not sell personal medical queries, location data, or prescription records to third parties.",
                "تلتزم منصة دليل الخدمات والأدوية بتوفير معلومات دوائية شفافة مع التزام كامل بحماية خصوصية المستخدمين. لا نقوم ببيع أو مشاركة بيانات البحث الطبي أو الموقع أو معلومات السجلات مع أي أطراف خارجية.",
              )}
            </p>
          </CardContent>
        </Card>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("1. Information We Collect", "١. البيانات التي نجمعها")}
          </h2>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong>{t("Public Catalog Queries:", "استعلامات الدليل العام:")}</strong>{" "}
              {t(
                "Search queries, barcode scans, and category filter selections performed on the public encyclopedia.",
                "كلمات البحث، عمليات مسح الباركود، وتصفية الفئات الدوائية المجراة على الموسوعة العامة.",
              )}
            </li>
            <li>
              <strong>{t("Manufacturer Representatives:", "ممثلي الشركات المصنعة:")}</strong>{" "}
              {t(
                "Name, professional email address, company affiliation, and authorization credentials submitted during company account registration and claim verification.",
                "الاسم، البريد الإلكتروني المهني، التبعية للشركة، وإثباتات التفويض المقدمة عند تسجيل حسابات الشركات وتوثيق الملكية.",
              )}
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("2. How We Use Data", "٢. كيفية استخدام البيانات")}
          </h2>
          <p>
            {t(
              "Catalog and account data is used to display verified medicine information, calculate price accuracy metrics, facilitate manufacturer product updates, and ensure compliance with regulatory standards.",
              "تستخدم بيانات الدليل والحسابات لعرض معلومات الأدوية الموثقة، حساب مؤشرات دقة الأسعار، تمكين الشركات من تحديث بيانات مستحضراتها، وضمان الامتثال للمعايير التنظيمية.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3. Data Security & Storage", "٣. أمان البيانات والتخزين")}
          </h2>
          <p>
            {t(
              "All data transmissions are encrypted via TLS 1.3. User account data and claim records are stored securely within our Appwrite Cloud infrastructure with strict role-based access control.",
              "تتم جميع عمليات نقل البيانات مشفرة باستخدام TLS 1.3. يتم تخزين بيانات الحسابات ومستندات التوثيق بأمان عبر منصة Appwrite Cloud المشفرة مع تطبيق صلاحيات وصول صارمة.",
            )}
          </p>
        </section>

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
            {t("5. Contact & Privacy Inquiries", "٥. التواصل واستفسارات الخصوصية")}
          </h2>
          <p>
            {t(
              "For questions regarding data privacy or to request account data removal, please contact privacy@medicinesupport.app.",
              "لأي استفسارات تتعلق بخصوصية البيانات أو لطلب حذف بيانات الحساب، يرجى التواصل عبر privacy@medicinesupport.app.",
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
        </section>
      </div>
    </div>
  );
}
