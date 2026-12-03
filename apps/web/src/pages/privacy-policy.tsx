import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { Shield, Lock, FileText, CircleCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { B2BPrivacySection } from "@/components/b2b-privacy-section";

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
            "Last updated: 31 October 2026 • Medicine Support Hub Platform",
            "آخر تحديث: ٣١ أكتوبر ٢٠٢٦ • منصة دليل الخدمات والأدوية الطبية",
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
                "Medicine Support Hub provides transparent medicine information and protects your privacy. We never sell your personal data, medical searches, location or prescriptions, and we never use prescription data for advertising. When you place an order, we share your prescription details only with the pharmacy team assigned to that order, and we store data with the service providers described in section 3, only as this policy describes.",
                "يقدّم Medicine Support Hub معلومات دوائية شفافة ويحمي خصوصيتك. لا نبيع أبداً بياناتك الشخصية أو عمليات البحث الطبي أو موقعك أو الروشتات، ولا نستخدم بيانات الروشتات في الإعلانات أبداً. عند تقديم طلب، لا نشارك تفاصيل الروشتة إلا مع فريق الصيدلية المكلّف بهذا الطلب، ونخزّن البيانات لدى مقدّمي الخدمة الموضّحين في القسم ٣، وفقط على النحو الموضّح في هذه السياسة.",
              )}
            </p>
          </CardContent>
        </Card>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("0. Who We Are (Data Controller)", "٠. من نحن (المتحكم في البيانات)")}
          </h2>
          <p>
            {t(
              "The controller of your personal data is Mena Samy Tawfik Saad (also known as Mina Sami Tawfik), operating MedS Hub (company not yet registered). Contact: minasamitawfiksaad@gmail.com.",
              "المتحكم في بياناتك الشخصية هو مينا سامي توفيق سعد (Mena Samy Tawfik Saad)، المعروف أيضاً باسم Mina Sami Tawfik، الذي يدير MedS Hub (شركة لم تُسجَّل بعد). للتواصل: minasamitawfiksaad@gmail.com.",
            )}
          </p>
        </section>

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
          <p>
            {t(
              "Amazon Web Services (AWS) in the us-east-1 region (United States) serves the public medicine catalog to the website. When the catalog loads, AWS receives your request, including your IP address and browser details, as any web server does. No account, prescription or order data is stored on or sent to AWS.",
              "تقدّم Amazon Web Services (AWS) في منطقة us-east-1 (الولايات المتحدة) دليل الأدوية العام للموقع. عند تحميل الدليل تستقبل AWS طلبك، بما في ذلك عنوان IP وبيانات المتصفح، كما يحدث مع أي خادم ويب. لا تُخزَّن بيانات الحسابات أو الروشتات أو الطلبات لدى AWS ولا تُرسل إليها.",
            )}
          </p>
          <p>
            {t(
              "If our optional server-side prescription reading assistant is switched on, the text read from a prescription (not the photo) is sent to Google Cloud Vertex AI in the United States (us-central1) to help structure the medicines and doses. Google processes it on our behalf.",
              "إذا كان مساعد قراءة الروشتات الاختياري على الخادم مُفعّلاً، يُرسل النص المقروء من الروشتة (وليس الصورة) إلى Google Cloud Vertex AI في الولايات المتحدة (us-central1) للمساعدة في تنظيم الأدوية والجرعات، وتعالجه Google نيابةً عنا.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3a. Transfer Outside Egypt", "٣أ. نقل البيانات خارج مصر")}
          </h2>
          <p>
            {t(
              "Our servers are outside Egypt. When you use the app, your data, including prescription data, is transferred to and stored in Frankfurt, Germany (EU) with Appwrite Cloud. Catalog requests (including your IP address) go to AWS in the United States, and, if the reading assistant is on, prescription text goes to Google Cloud in the United States, as described in section 3. We protect it with encryption in transit and access controls.",
              "خوادمنا تقع خارج مصر. عند استخدامك للتطبيق تُنقل بياناتك، بما فيها بيانات الروشتات، وتُخزَّن في فرانكفورت بألمانيا (الاتحاد الأوروبي) لدى Appwrite Cloud. وتذهب طلبات الدليل (بما فيها عنوان IP) إلى AWS في الولايات المتحدة، وإذا كان مساعد القراءة مُفعّلاً يذهب نص الروشتة إلى Google Cloud في الولايات المتحدة، كما هو موضّح في القسم ٣. ونحميها بالتشفير أثناء النقل وضوابط الوصول.",
            )}
          </p>
          <p>
            {t(
              "By using the app and by ticking the separate cross-border transfer consent box (unticked by default) when you upload a prescription, you consent to this transfer of your personal data, including health data, to Germany (EU) and the United States for the purposes in this policy. You can withdraw this consent at any time as described in section 3b; we will then stop transferring your new data, although some features, such as prescription orders, will no longer work.",
              "باستخدامك للتطبيق وبتحديدك مربع الموافقة المستقل على النقل خارج مصر (غير محدد افتراضياً) عند رفع روشتة، فإنك توافق على نقل بياناتك الشخصية، بما فيها البيانات الصحية، إلى ألمانيا (الاتحاد الأوروبي) والولايات المتحدة للأغراض الواردة في هذه السياسة. يمكنك سحب هذه الموافقة في أي وقت كما هو موضّح في القسم ٣ب، وسنتوقف حينها عن نقل بياناتك الجديدة، مع أن بعض الخصائص، مثل طلبات الروشتات، لن تعمل بعد ذلك.",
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
              "To withdraw consent for prescription processing and cross-border transfer, use Withdraw consent on your Account page; this clears your saved consent records and you will be asked again before any new upload. Withdrawing does not delete prescriptions already uploaded. You can also email minasamitawfiksaad@gmail.com to withdraw consent or exercise any of these rights. To delete your account together with your prescriptions and orders, use Delete my account in the app or the Account & data deletion page linked below. Pharmacist review applies only to uploads where you ticked the box; leave it unticked on future uploads to keep reviewers out. Withdrawing consent does not undo work a pharmacy already did on an order before you withdrew.",
              "لسحب موافقتك على معالجة الروشتات ونقل البيانات خارج مصر استخدم «سحب الموافقة» في صفحة حسابك؛ يؤدي ذلك إلى مسح سجلات موافقتك المحفوظة، وسيُطلب منك الموافقة من جديد قبل أي رفع جديد. سحب الموافقة لا يحذف الروشتات المرفوعة بالفعل. يمكنك أيضاً مراسلتنا على minasamitawfiksaad@gmail.com لسحب الموافقة أو لممارسة أي من هذه الحقوق. ولحذف حسابك مع الروشتات والطلبات استخدم «حذف حسابي» داخل التطبيق أو صفحة حذف الحساب والبيانات المرتبطة أدناه. لا تنطبق مراجعة الصيادلة إلا على الروشتات التي حددت فيها المربع؛ اتركه دون تحديد في المرات القادمة لمنع المراجعين. سحب الموافقة لا يلغي ما قامت به الصيدلية بالفعل في طلبٍ ما قبل سحبها.",
            )}
          </p>
          <p>
            {t(
              "If you believe we have not handled your personal data lawfully, you have the right to file a complaint with Egypt's Personal Data Protection Center (PDPC). We would appreciate the chance to address your concern first at the email above.",
              "إذا رأيت أننا لم نتعامل مع بياناتك الشخصية وفقاً للقانون، يحق لك تقديم شكوى إلى مركز حماية البيانات الشخصية في مصر. ونرحب بأن تتيح لنا فرصة معالجة الأمر أولاً عبر البريد الإلكتروني أعلاه.",
            )}
          </p>
        </section>

        {/* TODO(founder): define and enforce retention periods (e.g. auto-delete prescription images after N days) and then state them here. No automatic retention period is enforced in code today. */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3c. How Long We Keep Data", "٣ج. مدة الاحتفاظ بالبيانات")}
          </h2>
          <p>
            {t(
              "When you use Delete my account in the app, your account, prescriptions and orders are deleted from our live systems immediately. Emailed deletion requests are handled as described on the Account & data deletion page. Apart from that, we keep your data until you delete it or ask us to delete it.",
              "عند استخدام «حذف حسابي» داخل التطبيق، يُحذف حسابك والروشتات والطلبات من أنظمتنا فوراً. وتُعالَج طلبات الحذف المرسلة بالبريد الإلكتروني كما هو موضّح في صفحة حذف الحساب والبيانات. وفيما عدا ذلك، نحتفظ ببياناتك حتى تحذفها أو تطلب منا حذفها.",
            )}
          </p>
        </section>

        <B2BPrivacySection />

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3d. Website Analytics (Google Tag Manager)", "٣د. تحليلات الموقع (Google Tag Manager)")}
          </h2>
          <p>
            {t(
              "Our website loads Google Tag Manager (container GTM-WLV5JX7C) after the page has loaded; it is not loaded inside our Android app. Google Tag Manager can load Google measurement tags that use cookies and collect page addresses, IP address, browser and device information and on-site interactions, which Google processes, including in the United States. We do not deliberately send prescription, order, account or medicine-search data to Google tags. You can block or delete these cookies in your browser settings, or use Google's opt-out add-on at tools.google.com/dlpage/gaoptout.",
              "يُحمّل موقعنا Google Tag Manager (الحاوية GTM-WLV5JX7C) بعد اكتمال تحميل الصفحة، ولا يُحمَّل داخل تطبيق أندرويد. يمكن لـ Google Tag Manager تحميل وسوم قياس من Google تستخدم ملفات تعريف الارتباط وتجمع عناوين الصفحات وعنوان IP وبيانات المتصفح والجهاز والتفاعلات داخل الموقع، وتعالجها Google بما في ذلك في الولايات المتحدة. لا نرسل عمداً بيانات الروشتات أو الطلبات أو الحسابات أو عمليات البحث عن الأدوية إلى وسوم Google. يمكنك حظر ملفات تعريف الارتباط هذه أو حذفها من إعدادات متصفحك، أو استخدام إضافة إلغاء الاشتراك من Google على tools.google.com/dlpage/gaoptout.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("3e. Children", "٣هـ. الأطفال")}
          </h2>
          <p>
            {t(
              "Medicine Support Hub is not directed at children under 15. Children under 15 may use the service, including uploading prescriptions, only with the consent of a parent or legal guardian, who should manage the account. If you believe a child under 15 has given us personal data without guardian consent, email us and we will delete it.",
              "منصة Medicine Support Hub غير موجّهة للأطفال دون ١٥ عاماً. ولا يجوز للأطفال دون ١٥ عاماً استخدام الخدمة، بما في ذلك رفع الروشتات، إلا بموافقة أحد الوالدين أو الولي القانوني الذي ينبغي أن يدير الحساب. إذا كنت تعتقد أن طفلاً دون ١٥ عاماً قدّم لنا بيانات شخصية دون موافقة وليه، راسلنا وسنحذفها.",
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
