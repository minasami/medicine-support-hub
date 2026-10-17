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
                "Medicine Support Hub provides transparent medicine information and protects your privacy. We never sell your personal data, medical searches, location or prescriptions, and we never use prescription data for advertising. When you place an order, we share your prescription details only with the pharmacy team assigned to that order, and we store data with the service provider described in section 3, only as this policy describes.",
                "يقدّم Medicine Support Hub معلومات دوائية شفافة ويحمي خصوصيتك. لا نبيع أبداً بياناتك الشخصية أو عمليات البحث الطبي أو موقعك أو الروشتات، ولا نستخدم بيانات الروشتات في الإعلانات أبداً. عند تقديم طلب، لا نشارك تفاصيل الروشتة إلا مع فريق الصيدلية المكلّف بهذا الطلب، ونخزّن البيانات لدى مقدّم الخدمة الموضّح في القسم ٣، وفقط على النحو الموضّح في هذه السياسة.",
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
            <li>
              <strong>{t("Patient Accounts:", "حسابات المرضى:")}</strong>{" "}
              {t(
                "Name, email address and sign-in details (including Google sign-in, if you use it), handled by Appwrite.",
                "الاسم والبريد الإلكتروني وبيانات تسجيل الدخول (بما في ذلك تسجيل الدخول بحساب Google إن استخدمته)، وتتولاها Appwrite.",
              )}
            </li>
            <li>
              <strong>{t("Prescriptions and Orders (sensitive health data):", "الروشتات والطلبات (بيانات صحية حساسة):")}</strong>{" "}
              {t(
                "If you choose to use the optional prescription feature: prescription photos; the medicines, doses, frequency and duration read from them; your edits; the pharmacy you choose; quotes, prices and order status; and chat messages and attachments in an order. The medicine catalog works without this feature.",
                "إذا اخترت استخدام خاصية الروشتة الاختيارية: صور الروشتات، والأدوية والجرعات وعدد المرات والمدة المستخرجة منها، وتعديلاتك، والصيدلية التي تختارها، وعروض الأسعار والأسعار وحالة الطلب، ورسائل المحادثة والمرفقات داخل الطلب. يعمل دليل الأدوية بدون هذه الخاصية.",
              )}
            </li>
            <li>
              <strong>{t("Pharmacy Team Members:", "أعضاء فرق الصيدليات:")}</strong>{" "}
              {t(
                "Name, email, the pharmacy you work for, and the quotes and messages you send.",
                "الاسم والبريد الإلكتروني والصيدلية التي تعمل بها، وعروض الأسعار والرسائل التي ترسلها.",
              )}
            </li>
            <li>
              <strong>{t("Text Reading:", "قراءة النص:")}</strong>{" "}
              {t(
                "The app reads text from a prescription photo on your phone (Google ML Kit) or in your browser (Tesseract.js) before the photo is uploaded.",
                "يقرأ التطبيق نص الروشتة من الصورة على هاتفك (Google ML Kit) أو في متصفحك (Tesseract.js) قبل رفع الصورة.",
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
          <p>
            {t(
              "Prescription and order data is used only to: send your order to the pharmacy you choose; let that pharmacy team prepare a quote and talk with you about the order; show you your own prescriptions and order history; and keep the service secure. We do not use prescription data for advertising, profiling or marketing, and we do not sell it.",
              "تُستخدم بيانات الروشتات والطلبات فقط من أجل: إرسال طلبك إلى الصيدلية التي تختارها؛ وتمكين فريق هذه الصيدلية من إعداد عرض سعر والتواصل معك بشأن الطلب؛ وعرض الروشتات وسجل الطلبات الخاصة بك لك؛ والحفاظ على أمان الخدمة. لا نستخدم بيانات الروشتات في الإعلانات أو التنميط أو التسويق، ولا نبيعها.",
            )}
          </p>
          <p>
            {t(
              "Pharmacist review is optional. Only if you tick the unticked \"verified pharmacists may review\" box on the upload screen, a small group of verified pharmacists may see the medicines the AI read from that prescription, to correct reading mistakes. If you leave it unticked, no reviewer is assigned.",
              "مراجعة الصيادلة اختيارية. فقط إذا حددت مربع \"مراجعة الصيادلة المعتمدين\" (غير المحدد افتراضياً) في شاشة رفع الروشتة، قد يطّلع عدد محدود من الصيادلة المعتمدين على الأدوية التي قرأها الذكاء الاصطناعي من تلك الروشتة لتصحيح أخطاء القراءة. إذا تركته دون تحديد، فلن يُكلَّف أي مراجع.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("2a. Who Can See Your Prescription", "٢أ. من يمكنه رؤية الروشتة")}
          </h2>
          <p>
            {t(
              "Your prescription records are visible to you. When you send an order to a pharmacy, only the members of that pharmacy's team can see the order: the medicines and doses in it, quotes, and the messages and attachments exchanged in that order. Other pharmacies, other users and advertisers cannot see it. These rules are enforced by per-record permissions in our database.",
              "سجلات الروشتة مرئية لك. عند إرسال طلب إلى صيدلية، لا يرى الطلب إلا أعضاء فريق تلك الصيدلية: الأدوية والجرعات الواردة فيه وعروض الأسعار والرسائل والمرفقات المتبادلة في هذا الطلب. لا تستطيع الصيدليات الأخرى ولا المستخدمون الآخرون ولا المعلنون رؤيته، وتُطبَّق هذه القواعد عبر صلاحيات لكل سجل في قاعدة البيانات.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3. Data Security & Storage", "٣. أمان البيانات والتخزين")}
          </h2>
          <p>
            {t(
              "All data is encrypted in transit (HTTPS/TLS). Account data, claim records, prescriptions, prescription images, orders, quotes and order messages are stored with Appwrite Cloud in Frankfurt, Germany (EU), which processes them on our behalf, with per-user and per-pharmacy-team access controls.",
              "تُشفَّر جميع البيانات أثناء النقل (HTTPS/TLS). تُخزَّن بيانات الحسابات ومستندات التوثيق والروشتات وصورها والطلبات وعروض الأسعار ورسائل الطلبات لدى Appwrite Cloud في فرانكفورت بألمانيا (الاتحاد الأوروبي)، والتي تعالجها نيابةً عنا، مع ضوابط وصول حسب المستخدم وفريق الصيدلية.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3a. Transfer Outside Egypt", "٣أ. نقل البيانات خارج مصر")}
          </h2>
          <p>
            {t(
              "Our servers are outside Egypt. When you use the app, your data, including prescription data, is transferred to and stored in Frankfurt, Germany (EU) with Appwrite Cloud. We protect it with encryption in transit and access controls.",
              "خوادمنا تقع خارج مصر. عند استخدامك للتطبيق تُنقل بياناتك، بما فيها بيانات الروشتات، وتُخزَّن في فرانكفورت بألمانيا (الاتحاد الأوروبي) لدى Appwrite Cloud، ونحميها بالتشفير أثناء النقل وضوابط الوصول.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3b. Your Rights and Withdrawing Consent", "٣ب. حقوقك وسحب الموافقة")}
          </h2>
          <p>
            {t(
              "Under Egypt's Personal Data Protection Law (Law 151 of 2020) you can: know what personal data we hold about you and get a copy; withdraw your consent; have your data corrected, updated or deleted; limit processing to a specific scope; be told about any breach affecting your data; and object to processing.",
              "يحق لك وفقاً لقانون حماية البيانات الشخصية المصري (القانون رقم ١٥١ لسنة ٢٠٢٠): معرفة البيانات الشخصية التي نحتفظ بها عنك والحصول على نسخة منها؛ وسحب موافقتك؛ وتصحيح بياناتك أو تحديثها أو حذفها؛ وقصر المعالجة على نطاق محدد؛ والعلم بأي اختراق يمس بياناتك؛ والاعتراض على المعالجة.",
            )}
          </p>
          <p>
            {t(
              "To withdraw consent for prescription processing, or to exercise any of these rights, email minasamitawfiksaad@gmail.com. To delete your account together with your prescriptions and orders, use Delete my account in the app or the Account & data deletion page linked below. Pharmacist review applies only to uploads where you ticked the box; leave it unticked on future uploads to keep reviewers out. Withdrawing consent does not undo work a pharmacy already did on an order before you withdrew.",
              "لسحب موافقتك على معالجة الروشتات أو لممارسة أي من هذه الحقوق، راسلنا على minasamitawfiksaad@gmail.com. ولحذف حسابك مع الروشتات والطلبات استخدم «حذف حسابي» داخل التطبيق أو صفحة حذف الحساب والبيانات المرتبطة أدناه. لا تنطبق مراجعة الصيادلة إلا على الروشتات التي حددت فيها المربع؛ اتركه دون تحديد في المرات القادمة لمنع المراجعين. سحب الموافقة لا يلغي ما قامت به الصيدلية بالفعل في طلبٍ ما قبل سحبها.",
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
            {t("5. Contact & Privacy Inquiries", "٥. التواصل واستفسارات الخصوصية")}
          </h2>
          <p>
            {t(
              "For privacy questions, to exercise your rights, to withdraw consent or to request account data removal, contact the developer at minasamitawfiksaad@gmail.com.",
              "لأي استفسارات تتعلق بالخصوصية أو لممارسة حقوقك أو سحب موافقتك أو لطلب حذف بيانات الحساب، تواصل مع المطوّر عبر minasamitawfiksaad@gmail.com.",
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
