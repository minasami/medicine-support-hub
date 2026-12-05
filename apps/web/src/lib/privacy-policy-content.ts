/**
 * Privacy policy text (English + Arabic), rendered by pages/privacy-policy.tsx.
 * Written 2026-12-03 for review by a licensed Egyptian lawyer. It is NOT legally reviewed.
 * No bracketed placeholders: every statement is either backed by what the code and production setup do on 2026-12-03, or is a plain statement of what we do not have.
 * Keep the Arabic faithful to the English: change both together.
 */
export type Bi = readonly [string, string];

export const POLICY_VERSION = "2026-12-03";
export const POLICY_UPDATED: Bi = ["3 December 2026", "٣ ديسمبر ٢٠٢٦"];

export const PRIVACY_EMAIL_LIVE = "minasamitawfiksaad@gmail.com";

export type Block =
  | { kind: "p"; text: Bi }
  | { kind: "ul"; items: Bi[] }
  | { kind: "table"; head: Bi[]; rows: Bi[][] };
export type Section = { id: string; title: Bi; blocks: Block[] };

const p = (en: string, ar: string): Block => ({ kind: "p", text: [en, ar] });

export const SUMMARY: Bi = [
  "We never sell your personal data, medical searches, location or prescriptions, and we never use prescription data for advertising. When you send an order, your prescription details go only to the pharmacy team assigned to that order, to the service providers listed in section 3 that store or carry the data for us, and, for B2B requests, to MedS Hub administrators and the company you chose. Nobody else sees them.",
  "لا نبيع أبداً بياناتك الشخصية أو عمليات البحث الطبي أو موقعك أو الروشتات، ولا نستخدم بيانات الروشتات في الإعلانات أبداً. عند إرسال طلب، تصل تفاصيل الروشتة فقط إلى فريق الصيدلية المكلّف بالطلب، وإلى مقدّمي الخدمة الواردين في القسم ٣ الذين يخزّنون البيانات أو ينقلونها لحسابنا، وفي طلبات B2B إلى مشرفي MedS Hub والشركة التي اخترتها. ولا يراها أحد غير ذلك.",
];

export const SECTIONS: Section[] = [
  {
    id: "controller",
    title: ["0. Who We Are (Data Controller)", "٠. من نحن (المتحكم في البيانات)"],
    blocks: [
      p(
        "The controller of your personal data is Mina Samy Tawfik Saad, an individual, who runs MedS Hub. MedS Hub is not a registered company yet.",
        "المتحكم في بياناتك الشخصية هو مينا سامي توفيق سعد، وهو شخص طبيعي يدير MedS Hub. وMedS Hub ليست شركة مسجّلة حتى الآن.",
      ),
      { kind: "ul", items: [
        ["We do not publish a postal address. Contact us by email.", "لا ننشر عنواناً بريدياً. تواصل معنا بالبريد الإلكتروني."],
        ["Privacy contact: " + PRIVACY_EMAIL_LIVE + ".", "جهة الاتصال للخصوصية: " + PRIVACY_EMAIL_LIVE + "."],
        ["We answer privacy requests within 30 days.", "نردّ على طلبات الخصوصية خلال ٣٠ يوماً."],
      ] },
    ],
  },
  {
    id: "collect",
    title: ["1. Information We Collect", "١. البيانات التي نجمعها"],
    blocks: [{ kind: "ul", items: [
      ["Public catalog queries: search words, barcode scans and category filters used on the public medicine catalog.", "استعلامات الدليل العام: كلمات البحث وعمليات مسح الباركود وتصفية الفئات في دليل الأدوية العام."],
      ["Manufacturer representatives: name, work email, company, and the proof of authority you submit when you register or claim a company.", "ممثلو الشركات المصنعة: الاسم والبريد الإلكتروني المهني والشركة وإثبات التفويض الذي تقدّمه عند التسجيل أو توثيق ملكية شركة."],
      ["Patient accounts: name, email and sign-in details (including Google Sign-In if you use it), held by Amazon Web Services (Cognito) in us-east-1, United States.", "حسابات المرضى: الاسم والبريد الإلكتروني وبيانات تسجيل الدخول (بما فيها تسجيل الدخول بحساب Google إن استخدمته)، وتحتفظ بها Amazon Web Services (Cognito) في منطقة us-east-1 بالولايات المتحدة."],
      ["Prescriptions and orders (health data, which is sensitive): only if you use the optional prescription feature. Prescription photos; the medicines, doses, frequency and duration read from them; your edits; the pharmacy you choose; quotes, prices and order status; and chat messages and attachments in an order. The medicine catalog works without this feature.", "الروشتات والطلبات (بيانات صحية، وهي حساسة): فقط إذا استخدمت خاصية الروشتة الاختيارية. صور الروشتات، والأدوية والجرعات وعدد المرات والمدة المستخرجة منها، وتعديلاتك، والصيدلية التي تختارها، وعروض الأسعار والأسعار وحالة الطلب، ورسائل المحادثة والمرفقات داخل الطلب. يعمل دليل الأدوية بدون هذه الخاصية."],
      ["Pharmacy team members: name, email, the pharmacy you work for, and the quotes and messages you send.", "أعضاء فرق الصيدليات: الاسم والبريد الإلكتروني والصيدلية التي تعمل بها وعروض الأسعار والرسائل التي ترسلها."],
      ["B2B pilot (pharmacies and distributors): see section 3f.", "تجربة B2B (الصيدليات والمخازن): راجع القسم ٣و."],
      ["Employer job posts (MedS Hub Jobs): see section 3g.", "منشورات وظائف أصحاب العمل (وظائف MedS Hub): انظر القسم ٣ز."],
      ["Support email you send us, and security logs of the service (for example IP address and time of requests).", "رسائل الدعم التي ترسلها إلينا، وسجلات أمان الخدمة (مثل عنوان IP ووقت الطلبات)."],
      ["Text reading: the app reads text from a prescription photo on your phone (Google ML Kit) or in your browser (Tesseract.js) before the photo is uploaded.", "قراءة النص: يقرأ التطبيق نص الروشتة من الصورة على هاتفك (Google ML Kit) أو في متصفحك (Tesseract.js) قبل رفع الصورة."],
    ] }],
  },
  {
    id: "use",
    title: ["2. How We Use Data and Why We May", "٢. كيف نستخدم البيانات وعلى أي أساس"],
    blocks: [
      p(
        "Catalog and account data is used to show verified medicine information, calculate price accuracy figures, let companies update their products, and meet regulatory standards.",
        "تُستخدم بيانات الدليل والحسابات لعرض معلومات الأدوية الموثقة، وحساب مؤشرات دقة الأسعار، وتمكين الشركات من تحديث منتجاتها، والالتزام بالمعايير التنظيمية.",
      ),
      p(
        "Prescription and order data is used only to: send your order to the pharmacy you choose; let that pharmacy team prepare a quote and talk with you about the order; show you your own prescriptions and order history; and keep the service secure. We do not use it for advertising, profiling or marketing, and we do not sell it.",
        "تُستخدم بيانات الروشتات والطلبات فقط من أجل: إرسال طلبك إلى الصيدلية التي تختارها؛ وتمكين فريق هذه الصيدلية من إعداد عرض سعر والتواصل معك بشأن الطلب؛ وعرض روشتاتك وسجل طلباتك لك؛ والحفاظ على أمان الخدمة. لا نستخدمها في الإعلانات أو التنميط أو التسويق، ولا نبيعها.",
      ),
      p(
        "Our legal bases. Under Egypt's Personal Data Protection Law No. 151 of 2020 we rely on your consent for prescription processing and for transfers outside Egypt. If you are in the European Union or the United Kingdom, GDPR or UK GDPR also applies, and we rely on: your explicit consent for health data and for transfers outside your region (GDPR Art. 6(1)(a) and 9(2)(a)); performing the service you ask for, such as an account or an order (Art. 6(1)(b)); our legitimate interest in keeping the service secure and preventing abuse (Art. 6(1)(f)); and a legal duty where the law requires us to keep records, such as accounting (Art. 6(1)(c)).",
        "أسسنا القانونية. بموجب قانون حماية البيانات الشخصية المصري رقم ١٥١ لسنة ٢٠٢٠ نعتمد على موافقتك لمعالجة الروشتات وللنقل خارج مصر. وإذا كنت في الاتحاد الأوروبي أو المملكة المتحدة فينطبق أيضاً اللائحة العامة لحماية البيانات (GDPR) أو نظيرتها البريطانية، ونعتمد على: موافقتك الصريحة للبيانات الصحية وللنقل خارج منطقتك (المادتان ٦(١)(أ) و٩(٢)(أ))؛ وتنفيذ الخدمة التي تطلبها مثل الحساب أو الطلب (المادة ٦(١)(ب))؛ ومصلحتنا المشروعة في تأمين الخدمة ومنع إساءة استخدامها (المادة ٦(١)(و))؛ والالتزام القانوني حين يوجب القانون الاحتفاظ بسجلات مثل المحاسبة (المادة ٦(١)(ج)).",
      ),
      p(
        "Prescription reading is software-assisted. Software reads the text and proposes the medicines and doses. You check and can edit them, and the pharmacy team checks them, before any order is acted on. No decision about you is made by software alone.",
        "قراءة الروشتة بمساعدة البرمجيات. تقرأ البرمجيات النص وتقترح الأدوية والجرعات، وتراجعها أنت ويمكنك تعديلها، ويراجعها فريق الصيدلية، قبل العمل بأي طلب. ولا يُتَّخذ أي قرار بشأنك بواسطة البرمجيات وحدها.",
      ),
      p(
        "Pharmacist review is optional and off by default. Only if you tick the box \"verified pharmacists may review\" on the upload screen (it starts unticked on every visit) may a small group of verified pharmacists see the medicines the software read from that prescription, to correct reading mistakes. If you leave it unticked, no reviewer is assigned.",
        "مراجعة الصيادلة اختيارية وغير مفعّلة افتراضياً. فقط إذا حددت مربع «مراجعة الصيادلة المعتمدين» في شاشة الرفع (يبدأ غير محدد في كل مرة) قد يطّلع عدد محدود من الصيادلة المعتمدين على الأدوية التي قرأتها البرمجيات من تلك الروشتة لتصحيح أخطاء القراءة. وإذا تركته دون تحديد فلا يُكلَّف أي مراجع.",
      ),
    ],
  },
  {
    id: "see",
    title: ["2a. Who Can See Your Prescription", "٢أ. من يمكنه رؤية الروشتة"],
    blocks: [
      p(
        "Your prescription records are visible to you. When you send an order to a pharmacy, the members of that pharmacy's team can see it: the medicines and doses, quotes, and the messages and attachments in that order. The service providers in section 3 handle the data for us only to store and carry it. Other pharmacies, other users and advertisers cannot see it. In the B2B pilot, MedS Hub administrators and the company you send a request to also receive your request (section 3f). These rules are enforced by per-record permissions in our database, and only MedS Hub administrators can reach data beyond a user's own, and only as needed to run the service.",
        "سجلات الروشتة مرئية لك. وعند إرسال طلب إلى صيدلية يستطيع أعضاء فريق تلك الصيدلية رؤيته: الأدوية والجرعات وعروض الأسعار والرسائل والمرفقات في ذلك الطلب. ويتعامل مقدّمو الخدمة الواردون في القسم ٣ مع البيانات لحسابنا فقط لتخزينها ونقلها. ولا تستطيع الصيدليات الأخرى ولا المستخدمون الآخرون ولا المعلنون رؤيتها. وفي تجربة B2B يستلم مشرفو MedS Hub والشركة التي ترسل إليها طلباً طلبك أيضاً (القسم ٣و). وتُطبَّق هذه القواعد عبر صلاحيات لكل سجل في قاعدة البيانات، ولا يصل إلى أكثر من ذلك إلا مشرفو MedS Hub، وبقدر ما يلزم لتشغيل الخدمة فقط.",
      ),
    ],
  },
  {
    id: "processors",
    title: ["3. Service Providers (Processors) and Where Data Goes", "٣. مقدّمو الخدمة (المعالجون) ووجهة البيانات"],
    blocks: [
      p(
        "These providers handle data on our behalf. The table says what each one receives and in which country.",
        "يتعامل هؤلاء المقدّمون مع البيانات نيابةً عنا. ويوضح الجدول ما يستلمه كل منهم وفي أي دولة.",
      ),
      { kind: "table",
        head: [["Provider", "الجهة"], ["Purpose", "الغرض"], ["Data", "البيانات"], ["Country", "الدولة"]],
        rows: [
          [["Amazon Web Services (accounts, database, prescription photos)", "Amazon Web Services (الحسابات وقاعدة البيانات وصور الروشتات)"], ["Accounts, database, prescription photos, orders, quotes, order messages and B2B registrations and requests", "الحسابات وقاعدة البيانات وصور الروشتات والطلبات وعروض الأسعار ورسائل الطلبات وتسجيلات وطلبات B2B"], ["Account data, prescriptions and images, orders, quotes, order messages, B2B registrations and requests", "بيانات الحساب والروشتات وصورها والطلبات وعروض الأسعار ورسائل الطلبات وتسجيلات وطلبات B2B"], ["United States (us-east-1)", "الولايات المتحدة (us-east-1)"]],
          [["Amazon SES", "Amazon SES"], ["Sending emails (sign-up and reset codes; B2B request emails to administrators and companies; company workspace notices)", "إرسال رسائل البريد (رموز إنشاء الحساب وإعادة التعيين؛ ورسائل طلبات B2B للمشرفين والشركات؛ وإشعارات مساحات الشركات)"], ["Recipient email address and the email content, which for a B2B request includes the business details in section 3f", "عنوان البريد الإلكتروني للمستلم ومحتوى الرسالة، وهو في طلب B2B يشمل بيانات النشاط الواردة في القسم ٣و"], ["United States (us-east-1)", "الولايات المتحدة (us-east-1)"]],
          [["Google (Sign-In, Firebase push)", "Google (تسجيل الدخول، إشعارات Firebase)"], ["Optional Google Sign-In; push notifications on Android", "تسجيل الدخول بـ Google اختيارياً؛ إشعارات الدفع على أندرويد"], ["Your Google account identity (name, email) if you sign in with Google; push token", "هوية حساب Google (الاسم والبريد) إذا سجّلت الدخول به؛ ورمز الإشعارات"], ["Global, including the United States", "عالمي بما في ذلك الولايات المتحدة"]],
          [["Google Cloud Vertex AI (switched off today)", "Google Cloud Vertex AI (غير مفعّل حالياً)"], ["Optional server-side prescription reading assistant. The code supports it, but no Google credentials are set on our server, so it is off and nothing from a prescription is sent to Google by our server. If we ever switch it on, this table and the consent text change first", "مساعد قراءة الروشتات الاختياري على الخادم. يدعمه الكود، لكن لا توجد بيانات اعتماد Google مضبوطة على خادمنا، لذلك هو متوقف ولا يرسل خادمنا أي شيء من الروشتات إلى Google. وإذا فعّلناه يوماً فسيتغير هذا الجدول ونص الموافقة أولاً"], ["None today. If it were switched on: the text read from a prescription, not the photo", "لا شيء حالياً. وإذا فُعِّل: النص المقروء من الروشتة وليس الصورة"], ["United States (us-central1), only if switched on", "الولايات المتحدة (us-central1)، فقط إذا فُعِّل"]],
          [["Amazon Web Services (website hosting, catalog and search APIs)", "Amazon Web Services (استضافة الموقع وواجهات الكتالوج والبحث)"], ["Hosting and delivery of the website; medicine catalog and search", "استضافة الموقع وتقديمه؛ وكتالوج الأدوية والبحث"], ["Technical request data such as IP address and browser details when you load the site, and the medicine search text you type", "بيانات الطلب التقنية مثل عنوان IP وبيانات المتصفح عند تحميل الموقع، ونص البحث عن الأدوية الذي تكتبه"], ["United States (us-east-1). Website requests can be answered from AWS edge servers in other countries", "الولايات المتحدة (us-east-1). وقد تُجاب طلبات الموقع من خوادم AWS الطرفية في دول أخرى"]],
          [["Google Tag Manager and Google measurement tags (web only)", "Google Tag Manager ووسوم قياس Google (للموقع فقط)"], ["Website analytics, only after you press Accept on the analytics notice (section 3d)", "تحليلات الموقع، فقط بعد قبولك ملفات تعريف الارتباط التحليلية (القسم ٣د)"], ["Page addresses, IP address, browser and device details, on-site interactions", "عناوين الصفحات وعنوان IP وبيانات المتصفح والجهاز والتفاعلات داخل الموقع"], ["Global, including the United States", "عالمي بما في ذلك الولايات المتحدة"]],
          [["Google AdMob and RevenueCat (Android app, where ads are on)", "Google AdMob وRevenueCat (تطبيق أندرويد حيث تكون الإعلانات مفعّلة)"], ["Non-personalized ads on public pages; ad measurement", "إعلانات غير مخصصة في الصفحات العامة؛ وقياس الإعلانات"], ["Device and advertising identifiers, approximate location from IP, ad interactions. No prescription, order or health data", "معرّفات الجهاز والإعلانات والموقع التقريبي من IP والتفاعل مع الإعلانات. دون بيانات روشتات أو طلبات أو بيانات صحية"], ["United States", "الولايات المتحدة"]],
        ] },
      p(
        "We do not use Sentry. The site does not take payments today, so no payment provider receives your data. Text reading on your own phone (Google ML Kit) or in your browser (Tesseract.js) happens on your device and sends nothing to us by itself.",
        "لا نستخدم Sentry. ولا يتلقى الموقع مدفوعات اليوم، لذلك لا يستلم أي مزوّد دفع بياناتك. وقراءة النص على هاتفك (Google ML Kit) أو في متصفحك (Tesseract.js) تتم على جهازك ولا ترسل إلينا شيئاً بذاتها.",
      ),
    ],
  },
  {
    id: "transfer",
    title: ["3a. Transfer Outside Egypt", "٣أ. نقل البيانات خارج مصر"],
    blocks: [
      p(
        "Our providers are outside Egypt. When you use the app, your data goes to: Amazon Web Services in us-east-1, United States (the website, your account, the database, prescription photos, orders, quotes, order messages, and the medicine search text you type); Amazon SES in the United States (email only; it does not receive prescription photos); and Google if you sign in with Google, receive push notifications, or accept the analytics notice. Our server-side prescription reader is off, so nothing from a prescription goes to Google from our server.",
        "مقدّمو خدماتنا خارج مصر. وعند استخدامك للتطبيق تذهب بياناتك إلى: Amazon Web Services في منطقة us-east-1 بالولايات المتحدة (الموقع، وحسابك، وقاعدة البيانات، وصور الروشتات، والطلبات، وعروض الأسعار، ورسائل الطلبات، ونص البحث عن الأدوية الذي تكتبه)؛ وAmazon SES في الولايات المتحدة (البريد الإلكتروني فقط؛ ولا يستلم صور الروشتات)؛ وGoogle إذا سجّلت الدخول بحساب Google أو استلمت إشعارات الدفع أو قبلت إشعار التحليلات. وقارئ الروشتات على خادمنا متوقف، لذلك لا يذهب أي شيء من الروشتات إلى Google من خادمنا.",
      ),
      p(
        "This transfer happens only if you give a separate, explicit consent for it. The box is unticked by default and you cannot upload a prescription without ticking it. Using the app or accepting this policy is not that consent. You can withdraw it at any time with Withdraw consent on your Account page, or by email. When you withdraw, we stop transferring new data and the features that need it, such as uploading prescriptions and sending orders, stop working until you consent again. Withdrawing does not delete data already uploaded (use account deletion for that) and does not undo work a pharmacy already did.",
        "لا يتم هذا النقل إلا إذا منحتنا موافقة مستقلة وصريحة عليه. والمربع غير محدد افتراضياً ولا يمكنك رفع روشتة دون تحديده. واستخدام التطبيق أو قبول هذه السياسة ليس هذه الموافقة. ويمكنك سحبها في أي وقت عبر «سحب الموافقة» في صفحة حسابك أو بالبريد الإلكتروني. وعند السحب نتوقف عن نقل البيانات الجديدة وتتوقف الخصائص التي تحتاجها، مثل رفع الروشتات وإرسال الطلبات، حتى توافق من جديد. والسحب لا يحذف البيانات المرفوعة بالفعل (استخدم حذف الحساب لذلك) ولا يلغي ما قامت به الصيدلية بالفعل.",
      ),
      p(
        "We protect transferred data with encryption in transit and access controls. We do not currently hold a permit or licence from Egypt's PDPC for transfers outside Egypt. We rely on your separate, explicit consent for the transfer.",
        "نحمي البيانات المنقولة بالتشفير أثناء النقل وبضوابط الوصول. ولا نحمل حالياً تصريحاً أو ترخيصاً من مركز حماية البيانات الشخصية المصري لنقل البيانات خارج مصر. ونعتمد على موافقتك المستقلة والصريحة على النقل.",
      ),
    ],
  },
  {
    id: "rights",
    title: ["3b. Your Rights, Withdrawing Consent and Complaints", "٣ب. حقوقك وسحب الموافقة والشكاوى"],
    blocks: [
      p(
        "Under Egypt's Law No. 151 of 2020 you can: know what personal data we hold about you and get a copy; withdraw your consent; have your data corrected, updated or deleted; limit processing to a specific scope; be told about a breach affecting your data; and object to processing.",
        "يحق لك بموجب القانون المصري رقم ١٥١ لسنة ٢٠٢٠: معرفة البيانات الشخصية التي نحتفظ بها عنك والحصول على نسخة؛ وسحب موافقتك؛ وتصحيح بياناتك أو تحديثها أو حذفها؛ وقصر المعالجة على نطاق محدد؛ والعلم بأي اختراق يمس بياناتك؛ والاعتراض على المعالجة.",
      ),
      p(
        "If you are in the EU or UK you also have the right to receive your data in a portable format and to ask us to restrict processing, and you can complain to your local data protection authority (for example, your national authority in the EU, or the Information Commissioner's Office in the UK).",
        "وإذا كنت في الاتحاد الأوروبي أو المملكة المتحدة فلك أيضاً الحق في تسلّم بياناتك بصيغة قابلة للنقل وفي طلب تقييد المعالجة، ويمكنك تقديم شكوى إلى سلطة حماية البيانات المحلية لديك (مثل السلطة الوطنية في دولتك بالاتحاد الأوروبي، أو مكتب مفوض المعلومات (ICO) في المملكة المتحدة).",
      ),
      p(
        "To exercise a right or withdraw consent, use Withdraw consent on your Account page, or email " + PRIVACY_EMAIL_LIVE + ". We answer within 30 days. To delete your account with your prescriptions and orders, use Delete my account in the app or the Account & data deletion page. Pharmacist review applies only to uploads where you ticked the box.",
        "لممارسة أي حق أو سحب الموافقة استخدم «سحب الموافقة» في صفحة حسابك أو راسلنا على " + PRIVACY_EMAIL_LIVE + ". ونردّ خلال ٣٠ يوماً. ولحذف حسابك مع الروشتات والطلبات استخدم «حذف حسابي» داخل التطبيق أو صفحة حذف الحساب والبيانات. ولا تنطبق مراجعة الصيادلة إلا على الروشتات التي حددت فيها المربع.",
      ),
      p(
        "You can file a complaint with Egypt's Personal Data Protection Center (PDPC). We would appreciate the chance to address your concern first.",
        "يحق لك تقديم شكوى إلى مركز حماية البيانات الشخصية في مصر. ونرحب بأن تتيح لنا فرصة معالجة الأمر أولاً.",
      ),
    ],
  },
  {
    id: "retention",
    title: ["3c. How Long We Keep Data", "٣ج. مدة الاحتفاظ بالبيانات"],
    blocks: [
      p(
        "We keep data only as long as its purpose needs. We do not delete old data automatically yet, so most of it stays until you delete it or ask us to. This is what applies:",
        "نحتفظ بالبيانات فقط للمدة التي يتطلبها غرضها. ولا نحذف البيانات القديمة تلقائياً بعد، لذلك يبقى معظمها حتى تحذفه أنت أو تطلب منا ذلك. وهذا ما ينطبق:",
      ),
      { kind: "table",
        head: [["Data", "البيانات"], ["How long", "المدة"]],
        rows: [
          [["Your account and your prescriptions", "حسابك وروشتاتك"], ["Until you delete your account. Deleting it removes them from our live systems immediately", "حتى تحذف حسابك. وحذفه يزيلها من أنظمتنا الحية فوراً"]],
          [["Prescription images", "صور الروشتات"], ["Until you delete your account", "حتى تحذف حسابك"]],
          [["Orders and order chats", "الطلبات ومحادثات الطلبات"], ["Until you delete your account. The pharmacy that received the order keeps its own copy under the pharmacy row below", "حتى تحذف حسابك. وتحتفظ الصيدلية التي استلمت الطلب بنسختها الخاصة وفق بند الصيدلية أدناه"]],
          [["Support emails", "رسائل الدعم"], ["As long as needed to answer you. Ask us to delete them any time", "للمدة اللازمة للرد عليك. ويمكنك أن تطلب حذفها في أي وقت"]],
          [["Security logs and backups", "سجلات الأمان والنسخ الاحتياطية"], ["Kept by Amazon Web Services on the schedule we set. Employer job posts (section 3g) are kept by Appwrite Cloud", "تحتفظ بها Amazon Web Services وفق الجدول الذي نحدده. أما وظائف أصحاب العمل (القسم ٣ز) فتحتفظ بها Appwrite Cloud"]],
          [["B2B records (registration and requests)", "سجلات B2B (التسجيل والطلبات)"], ["12 months after your last request, or 12 months after you registered if you never sent a request. We remove them by hand, not automatically", "١٢ شهراً بعد آخر طلب لك، أو ١٢ شهراً بعد تسجيلك إذا لم ترسل أي طلب. ونحذفها يدوياً وليس تلقائياً"]],
          [["Commission ledger (company, product, quantity, status, agreed value, commission)", "سجل العمولة (الشركة والمنتج والكمية والحالة والقيمة المتفق عليها والعمولة)"], ["5 years, with your identity removed", "٥ سنوات، بعد إزالة هويتك"]],
          [["Records kept by a pharmacy about a prescription it filled", "سجلات تحتفظ بها الصيدلية عن روشتة صرفتها"], ["Set by the pharmacy under Egyptian pharmacy rules. We do not set this period", "تحددها الصيدلية وفق قواعد الصيدلة المصرية. ولا نحدد نحن هذه المدة"]],
        ] },
      p(
        "Deleting your account removes your data from our live systems immediately. Copies in backups and logs expire on our hosting provider's own schedule. Copies we already sent to a company, to a pharmacy, or that our email provider holds are outside our control, and deleting your account does not erase them.",
        "حذف حسابك يزيل بياناتك من أنظمتنا الحية فوراً. وتنتهي النسخ الموجودة في النسخ الاحتياطية والسجلات وفق جدول مزوّد الاستضافة لدينا. أما النسخ التي أرسلناها بالفعل إلى شركة أو صيدلية، أو التي يحتفظ بها مزوّد البريد لدينا، فهي خارج سيطرتنا ولا يمحوها حذف حسابك.",
      ),
    ],
  },
  {
    id: "analytics",
    title: ["3d. Website Analytics and Cookies", "٣د. تحليلات الموقع وملفات تعريف الارتباط"],
    blocks: [
      p(
        "The website can use Google Tag Manager (container GTM-WLV5JX7C) and Google measurement tags that set cookies and collect page addresses, IP address, browser and device details and on-site interactions, which Google processes, including in the United States. These are non-essential analytics cookies. On your first visit a small notice asks you to accept or decline them. Until you press Accept, nothing from Google Tag Manager or Google analytics loads and no analytics cookie is set. If you decline, none ever loads. Your choice is remembered on your device (in your browser's local storage) and you can change it at any time with Cookie choices at the bottom of every page; if you switch to Decline after accepting, analytics stop loading and we delete the Google cookies we can reach. It is not loaded in our Android app. We do not deliberately send prescription, order, account or medicine-search data to Google tags.",
        "قد يستخدم الموقع Google Tag Manager (الحاوية GTM-WLV5JX7C) ووسوم قياس من Google تضع ملفات تعريف ارتباط وتجمع عناوين الصفحات وعنوان IP وبيانات المتصفح والجهاز والتفاعلات داخل الموقع، وتعالجها Google بما في ذلك في الولايات المتحدة. وهذه ملفات تعريف ارتباط تحليلية غير ضرورية. وفي زيارتك الأولى يطلب منك إشعار صغير قبولها أو رفضها. وإلى أن تضغط «قبول» لا يُحمَّل أي شيء من Google Tag Manager أو تحليلات Google ولا تُوضع أي ملفات تعريف ارتباط تحليلية. وإذا رفضت فلن يُحمَّل شيء منها أبداً. ويُحفظ اختيارك على جهازك (في التخزين المحلي للمتصفح) ويمكنك تغييره في أي وقت من «خيارات ملفات تعريف الارتباط» أسفل كل صفحة؛ وإذا تحولت إلى الرفض بعد القبول فتتوقف التحليلات عن التحميل ونحذف ملفات تعريف ارتباط Google التي نستطيع الوصول إليها. ولا تُحمَّل داخل تطبيق أندرويد. ولا نرسل عمداً بيانات الروشتات أو الطلبات أو الحسابات أو عمليات البحث عن الأدوية إلى وسوم Google.",
      ),
    ],
  },
  {
    id: "children",
    title: ["3e. Children", "٣هـ. الأطفال"],
    blocks: [
      p(
        "MedS Hub is for people aged 18 or over. Accounts, prescription uploads and all B2B features are for adults only. If a person under 18 is ever allowed to use the service, a parent or legal guardian must manage the account and any prescription. If you believe a child under 18 has given us personal data, email us and we will delete it.",
        "منصة MedS Hub مخصصة لمن بلغ ١٨ عاماً فأكثر. والحسابات ورفع الروشتات وجميع خصائص B2B للبالغين فقط. وإذا سُمح يوماً لمن هم دون ١٨ عاماً باستخدام الخدمة فيجب أن يدير أحد الوالدين أو الولي القانوني الحساب وأي روشتة. وإذا كنت تعتقد أن طفلاً دون ١٨ عاماً قدّم لنا بيانات شخصية فراسلنا وسنحذفها.",
      ),
    ],
  },
  {
    id: "jobs",
    title: ["3g. MedS Hub Jobs: Employers", "٣ز. وظائف MedS Hub: أصحاب العمل"],
    blocks: [
      p(
        "This section applies only if you post a job through MedS Hub Jobs (employer posting, when it is open). Browsing /jobs needs no account and shows only approved posts.",
        "ينطبق هذا القسم فقط إذا نشرت وظيفة عبر وظائف MedS Hub (نشر الوظائف لأصحاب العمل، عندما يكون متاحاً). تصفح /jobs لا يحتاج حساباً ولا يعرض إلا الوظائف المعتمدة.",
      ),
      p(
        "What we collect when you post a job: company name, your contact name and contact email, job title, city, up to 8 requirements, employment type and workplace type, and your signed-in account (including its email). We also record that you ticked the consent box, with the time and the version of the notice, and the hiring terms you accepted (15% of the hired person's first month's salary, only after a confirmed hire).",
        "ما نجمعه عند نشرك وظيفة: اسم الشركة، واسم المسؤول وبريده الإلكتروني، والمسمى الوظيفي، والمدينة، وحتى ٨ متطلبات، ونوع التوظيف ونوع مكان العمل، وحسابك المسجَّل دخوله (بما فيه بريده الإلكتروني). ونسجّل أيضاً أنك علّمت مربع الموافقة، مع الوقت ونسخة الإشعار، وشروط التوظيف التي قبلتها (١٥٪ من راتب الشهر الأول للشخص الذي يتم توظيفه، وبعد تأكيد التوظيف فقط).",
      ),
      p(
        "Who sees it: your contact name and email are visible only to MedS Hub administrators, who use them to review the post and follow up about it. They are not shown on /jobs, and you cannot read them back in the app. Nothing is published until an administrator approves it, one post at a time.",
        "من يراها: اسم المسؤول وبريده لا يراهما إلا مديرو MedS Hub، ويستخدمونهما لمراجعة الوظيفة والتواصل بشأنها. ولا يظهران في /jobs، ولا يمكنك قراءتهما مرة أخرى داخل التطبيق. ولا يُنشر أي شيء حتى يوافق عليه أحد المديرين، وظيفة بوظيفة.",
      ),
      p(
        "What becomes public if a post is approved: company name, job title, city, requirements, employment type and workplace type. It shows on /jobs for 60 days, then it stops showing. We keep the record after that. We do not delete it automatically.",
        "ما يصبح عاماً إذا اعتُمدت الوظيفة: اسم الشركة والمسمى الوظيفي والمدينة والمتطلبات ونوع التوظيف ونوع مكان العمل. وتظهر في /jobs لمدة ٦٠ يوماً ثم تتوقف عن الظهور. ونحتفظ بالسجل بعد ذلك. ولا نحذفه تلقائياً.",
      ),
      p(
        "If a post is rejected, it is not published. We keep your contact details for up to 12 months, then remove them on request or in our next manual cleanup. There is no automatic deletion yet.",
        "إذا رُفضت الوظيفة فلا تُنشر. ونحتفظ ببيانات التواصل حتى ١٢ شهراً، ثم نزيلها عند الطلب أو في أول تنظيف يدوي. ولا يوجد حذف تلقائي حتى الآن.",
      ),
      p(
        "Candidates: applying through MedS Hub is not open. We do not collect applications or candidate data for these posts. We take no payment for posting, and no invoice or charge is created; the hiring terms are stored as text on your post.",
        "المرشحون: التقديم عبر MedS Hub غير متاح. ولا نجمع طلبات تقديم أو بيانات مرشحين لهذه الوظائف. ولا نأخذ أي مقابل على نشر الوظيفة، ولا تُنشأ أي فاتورة أو خصم؛ وتُحفظ شروط التوظيف كنص على وظيفتك.",
      ),
      p(
        "Our provider for this data is Appwrite Cloud in Frankfurt, Germany. We rely on your consent (the box on the form). To withdraw consent, ask us to remove your details, or have a post taken off /jobs, email minasamitawfiksaad@gmail.com. We answer within 30 days.",
        "مقدّم الخدمة لهذه البيانات هو Appwrite Cloud في فرانكفورت بألمانيا. ونعتمد على موافقتك (المربع في النموذج). ولسحب الموافقة أو طلب إزالة بياناتك أو إزالة وظيفة من /jobs راسلنا على minasamitawfiksaad@gmail.com. ونرد خلال ٣٠ يوماً.",
      ),
    ],
  },
  {
    id: "security",
    title: ["3h. Security and Breaches", "٣ح. الأمان والاختراقات"],
    blocks: [
      p(
        "Data is encrypted in transit (HTTPS/TLS). Each user can reach only their own records, pharmacy teams can reach only their own orders, and only MedS Hub administrators can reach more, and only as needed to run the service. No method of storage or transfer is completely safe, so we cannot promise absolute security.",
        "تُشفَّر البيانات أثناء النقل (HTTPS/TLS). ولا يصل كل مستخدم إلا إلى سجلاته، ولا تصل فرق الصيدليات إلا إلى طلباتها، ولا يصل إلى أكثر من ذلك إلا مشرفو MedS Hub، وبقدر ما يلزم لتشغيل الخدمة فقط. ولا توجد وسيلة تخزين أو نقل آمنة تماماً، لذلك لا نستطيع وعد بأمان مطلق.",
      ),
      p(
        "If a breach affects your data, we will tell Egypt's Personal Data Protection Center within 72 hours and tell each affected user within 3 days.",
        "إذا مسّ اختراق بياناتك فسنُبلغ مركز حماية البيانات الشخصية في مصر خلال ٧٢ ساعة، ونُبلغ كل مستخدم متضرر خلال ٣ أيام.",
      ),
    ],
  },
];

export const VERSIONING: Bi = [
  "Policy version " + POLICY_VERSION + ", last updated " + POLICY_UPDATED[0] + ". If we make a material change, signed-in users are told in the app before the change takes effect.",
  "إصدار السياسة " + POLICY_VERSION + "، وآخر تحديث " + POLICY_UPDATED[1] + ". وإذا أجرينا تغييراً جوهرياً فسيُبلَّغ المستخدمون المسجّلون داخل التطبيق قبل سريان التغيير.",
];

