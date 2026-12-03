/**
 * Privacy policy text (English + Arabic), rendered by pages/privacy-policy.tsx.
 * Written 2026-12-03 for review by a licensed Egyptian lawyer. It is NOT legally reviewed.
 * Items in [square brackets] are placeholders or facts that still need a human to confirm.
 * Keep the Arabic faithful to the English: change both together.
 */
export type Bi = readonly [string, string];

export const POLICY_VERSION = "2026-12-03";
export const POLICY_UPDATED: Bi = ["3 December 2026", "٣ ديسمبر ٢٠٢٦"];

/** Placeholders: replace before publishing. Do not claim any registration or permit exists until it does. */
export const PLACEHOLDER_ADDRESS: Bi = [
  "[postal address of the controller: to be added]",
  "[العنوان البريدي للمتحكم: يُضاف لاحقاً]",
];
export const PLACEHOLDER_PDPC_REGISTRATION: Bi = [
  "[PDPC registration number: to be added if registration applies]",
  "[رقم القيد لدى مركز حماية البيانات الشخصية: يُضاف إن كان القيد مطلوباً]",
];
export const PLACEHOLDER_PDPC_TRANSFER_LICENCE: Bi = [
  "[PDPC licence or permit number for transfers outside Egypt: to be added if one is required; none is claimed today]",
  "[رقم ترخيص أو تصريح المركز لنقل البيانات خارج مصر: يُضاف إن كان مطلوباً؛ ولا ندّعي وجود واحد حالياً]",
];
export const PRIVACY_EMAIL_LIVE = "minasamitawfiksaad@gmail.com";
export const PRIVACY_EMAIL_PLACEHOLDER: Bi = [
  "[dedicated address privacy@medicinesupport.app: not active yet, to be switched on before it is published here]",
  "[العنوان المخصص privacy@medicinesupport.app: غير مفعّل بعد، ويُفعَّل قبل نشره هنا]",
];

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
        "The controller of your personal data is Mena Samy Tawfik Saad (also written Mina Sami Tawfik), an individual, who runs MedS Hub. MedS Hub is not a registered company yet.",
        "المتحكم في بياناتك الشخصية هو مينا سامي توفيق سعد (ويُكتب أيضاً Mina Sami Tawfik)، وهو شخص طبيعي يدير MedS Hub. وMedS Hub ليست شركة مسجّلة حتى الآن.",
      ),
      { kind: "ul", items: [
        ["Address: " + PLACEHOLDER_ADDRESS[0], "العنوان: " + PLACEHOLDER_ADDRESS[1]],
        ["Privacy contact (works today): " + PRIVACY_EMAIL_LIVE + ". " + PRIVACY_EMAIL_PLACEHOLDER[0], "جهة الاتصال للخصوصية (تعمل حالياً): " + PRIVACY_EMAIL_LIVE + ". " + PRIVACY_EMAIL_PLACEHOLDER[1]],
        ["Registration with Egypt's Personal Data Protection Center (PDPC): " + PLACEHOLDER_PDPC_REGISTRATION[0], "القيد لدى مركز حماية البيانات الشخصية في مصر: " + PLACEHOLDER_PDPC_REGISTRATION[1]],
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
      ["Patient accounts: name, email and sign-in details (including Google Sign-In if you use it), handled by Appwrite.", "حسابات المرضى: الاسم والبريد الإلكتروني وبيانات تسجيل الدخول (بما فيها تسجيل الدخول بحساب Google إن استخدمته)، وتتولاها Appwrite."],
      ["Prescriptions and orders (health data, which is sensitive): only if you use the optional prescription feature. Prescription photos; the medicines, doses, frequency and duration read from them; your edits; the pharmacy you choose; quotes, prices and order status; and chat messages and attachments in an order. The medicine catalog works without this feature.", "الروشتات والطلبات (بيانات صحية، وهي حساسة): فقط إذا استخدمت خاصية الروشتة الاختيارية. صور الروشتات، والأدوية والجرعات وعدد المرات والمدة المستخرجة منها، وتعديلاتك، والصيدلية التي تختارها، وعروض الأسعار والأسعار وحالة الطلب، ورسائل المحادثة والمرفقات داخل الطلب. يعمل دليل الأدوية بدون هذه الخاصية."],
      ["Pharmacy team members: name, email, the pharmacy you work for, and the quotes and messages you send.", "أعضاء فرق الصيدليات: الاسم والبريد الإلكتروني والصيدلية التي تعمل بها وعروض الأسعار والرسائل التي ترسلها."],
      ["B2B pilot (pharmacies and distributors): see section 3f.", "تجربة B2B (الصيدليات والمخازن): راجع القسم ٣و."],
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
        "Your prescription records are visible to you. When you send an order to a pharmacy, the members of that pharmacy's team can see it: the medicines and doses, quotes, and the messages and attachments in that order. The service providers in section 3 handle the data for us only to store and carry it. Other pharmacies, other users and advertisers cannot see it. In the B2B pilot, MedS Hub administrators and the company you send a request to also receive your request (section 3f). These rules are enforced by per-record permissions in our database, and our own staff access is limited to what each person needs (least privilege).",
        "سجلات الروشتة مرئية لك. وعند إرسال طلب إلى صيدلية يستطيع أعضاء فريق تلك الصيدلية رؤيته: الأدوية والجرعات وعروض الأسعار والرسائل والمرفقات في ذلك الطلب. ويتعامل مقدّمو الخدمة الواردون في القسم ٣ مع البيانات لحسابنا فقط لتخزينها ونقلها. ولا تستطيع الصيدليات الأخرى ولا المستخدمون الآخرون ولا المعلنون رؤيتها. وفي تجربة B2B يستلم مشرفو MedS Hub والشركة التي ترسل إليها طلباً طلبك أيضاً (القسم ٣و). وتُطبَّق هذه القواعد عبر صلاحيات لكل سجل في قاعدة البيانات، ويقتصر وصول فريقنا على ما يحتاجه كل شخص (أقل صلاحية لازمة).",
      ),
    ],
  },
  {
    id: "processors",
    title: ["3. Service Providers (Processors) and Where Data Goes", "٣. مقدّمو الخدمة (المعالجون) ووجهة البيانات"],
    blocks: [
      p(
        "These providers handle data on our behalf. The table says what each one receives and in which country. Items marked [to confirm] have not been verified yet.",
        "يتعامل هؤلاء المقدّمون مع البيانات نيابةً عنا. ويوضح الجدول ما يستلمه كل منهم وفي أي دولة. والبنود المعلّمة [للتأكيد] لم يتم التحقق منها بعد.",
      ),
      { kind: "table",
        head: [["Provider", "الجهة"], ["Purpose", "الغرض"], ["Data", "البيانات"], ["Country", "الدولة"]],
        rows: [
          [["Appwrite Cloud", "Appwrite Cloud"], ["Accounts, database, file storage, server functions", "الحسابات وقاعدة البيانات وتخزين الملفات والدوال الخادمية"], ["Account data, prescriptions and images, orders, quotes, order messages, B2B registrations and requests", "بيانات الحساب والروشتات وصورها والطلبات وعروض الأسعار ورسائل الطلبات وتسجيلات وطلبات B2B"], ["Germany (Frankfurt, EU)", "ألمانيا (فرانكفورت، الاتحاد الأوروبي)"]],
          [["Resend", "Resend"], ["Sending emails (B2B request emails to administrators and companies; company workspace notices)", "إرسال رسائل البريد (رسائل طلبات B2B للمشرفين والشركات وإشعارات مساحات الشركات)"], ["Recipient email address and the email content, which for a B2B request includes the business details in section 3f", "عنوان البريد الإلكتروني للمستلم ومحتوى الرسالة، وهو في طلب B2B يشمل بيانات النشاط الواردة في القسم ٣و"], ["United States [to confirm region]", "الولايات المتحدة [تأكيد المنطقة]"]],
          [["Google (Sign-In, Firebase push)", "Google (تسجيل الدخول، إشعارات Firebase)"], ["Optional Google Sign-In; push notifications on Android", "تسجيل الدخول بـ Google اختيارياً؛ إشعارات الدفع على أندرويد"], ["Your Google account identity (name, email) if you sign in with Google; push token", "هوية حساب Google (الاسم والبريد) إذا سجّلت الدخول به؛ ورمز الإشعارات"], ["Global, including the United States [to confirm]", "عالمي بما في ذلك الولايات المتحدة [للتأكيد]"]],
          [["Google Cloud Vertex AI (only where switched on)", "Google Cloud Vertex AI (فقط حيث يكون مفعّلاً)"], ["Optional server-side prescription reading assistant. The code supports it when Google credentials are set; [whether it is on in production: to confirm]", "مساعد قراءة الروشتات الاختياري على الخادم. يدعمه الكود عند ضبط بيانات اعتماد Google؛ [هل هو مفعّل في الإنتاج: للتأكيد]"], ["The text read from a prescription, not the photo", "النص المقروء من الروشتة وليس الصورة"], ["United States (us-central1)", "الولايات المتحدة (us-central1)"]],
          [["Amazon Web Services (AWS)", "Amazon Web Services (AWS)"], ["Serves the public medicine catalog to the website", "تقديم دليل الأدوية العام للموقع"], ["Technical request data such as IP address and browser details. No account, prescription or order data", "بيانات الطلب التقنية مثل عنوان IP وبيانات المتصفح. دون بيانات حسابات أو روشتات أو طلبات"], ["United States (us-east-1)", "الولايات المتحدة (us-east-1)"]],
          [["Vercel", "Vercel"], ["Website hosting [role to confirm]", "استضافة الموقع [الدور للتأكيد]"], ["Technical request data such as IP address and browser details", "بيانات الطلب التقنية مثل عنوان IP وبيانات المتصفح"], ["[to confirm]", "[للتأكيد]"]],
          [["Google Tag Manager and Google measurement tags (web only)", "Google Tag Manager ووسوم قياس Google (للموقع فقط)"], ["Website analytics, only after you press Accept on the analytics notice (section 3d)", "تحليلات الموقع، فقط بعد قبولك ملفات تعريف الارتباط التحليلية (القسم ٣د)"], ["Page addresses, IP address, browser and device details, on-site interactions", "عناوين الصفحات وعنوان IP وبيانات المتصفح والجهاز والتفاعلات داخل الموقع"], ["Global, including the United States", "عالمي بما في ذلك الولايات المتحدة"]],
          [["Google AdMob and RevenueCat (Android app, where ads are on)", "Google AdMob وRevenueCat (تطبيق أندرويد حيث تكون الإعلانات مفعّلة)"], ["Non-personalized ads on public pages; ad measurement", "إعلانات غير مخصصة في الصفحات العامة؛ وقياس الإعلانات"], ["Device and advertising identifiers, approximate location from IP, ad interactions. No prescription, order or health data", "معرّفات الجهاز والإعلانات والموقع التقريبي من IP والتفاعل مع الإعلانات. دون بيانات روشتات أو طلبات أو بيانات صحية"], ["United States [to confirm for RevenueCat]", "الولايات المتحدة [للتأكيد بالنسبة لـ RevenueCat]"]],
          [["Payment provider (Stripe)", "مزوّد الدفع (Stripe)"], ["Used only for paid company listings and recruiter plans, not for patients or prescriptions [to confirm whether live]", "يُستخدم فقط لقوائم الشركات المدفوعة وخطط جهات التوظيف، وليس للمرضى أو الروشتات [للتأكيد هل هو مفعّل]"], ["Billing details of the paying company", "بيانات الفوترة للشركة الدافعة"], ["United States [to confirm]", "الولايات المتحدة [للتأكيد]"]],
        ] },
      p(
        "We do not use Sentry and we have not confirmed that Cloudflare sits in front of the site; if either is added this table will be updated first. Text reading on your own phone (Google ML Kit) or in your browser (Tesseract.js) happens on your device and sends nothing to us by itself.",
        "لا نستخدم Sentry ولم نتأكد من وجود Cloudflare أمام الموقع؛ وإذا أُضيف أي منهما فسيُحدَّث هذا الجدول أولاً. وقراءة النص على هاتفك (Google ML Kit) أو في متصفحك (Tesseract.js) تتم على جهازك ولا ترسل إلينا شيئاً بذاتها.",
      ),
    ],
  },
  {
    id: "transfer",
    title: ["3a. Transfer Outside Egypt", "٣أ. نقل البيانات خارج مصر"],
    blocks: [
      p(
        "Our providers are outside Egypt. When you use the app, your data goes to: Appwrite Cloud in Frankfurt, Germany (EU); Resend in the United States (email notices for company and B2B requests only; Resend does not receive prescriptions); and, only where the optional reading assistant is on, Google Cloud Vertex AI in the United States (text read from the prescription, not the photo). Catalog requests, including your IP address, go to AWS in the United States.",
        "مقدّمو خدماتنا خارج مصر. وعند استخدامك للتطبيق تذهب بياناتك إلى: Appwrite Cloud في فرانكفورت بألمانيا (الاتحاد الأوروبي)؛ وResend في الولايات المتحدة (رسائل إشعارات طلبات الشركات وB2B فقط؛ وResend لا تستلم الروشتات)؛ وفقط حيث يكون مساعد القراءة الاختياري مفعّلاً، Google Cloud Vertex AI في الولايات المتحدة (النص المقروء من الروشتة وليس الصورة). وتذهب طلبات الدليل، بما فيها عنوان IP، إلى AWS في الولايات المتحدة.",
      ),
      p(
        "This transfer happens only if you give a separate, explicit consent for it. The box is unticked by default and you cannot upload a prescription without ticking it. Using the app or accepting this policy is not that consent. You can withdraw it at any time with Withdraw consent on your Account page, or by email. When you withdraw, we stop transferring new data and the features that need it, such as uploading prescriptions and sending orders, stop working until you consent again. Withdrawing does not delete data already uploaded (use account deletion for that) and does not undo work a pharmacy already did.",
        "لا يتم هذا النقل إلا إذا منحتنا موافقة مستقلة وصريحة عليه. والمربع غير محدد افتراضياً ولا يمكنك رفع روشتة دون تحديده. واستخدام التطبيق أو قبول هذه السياسة ليس هذه الموافقة. ويمكنك سحبها في أي وقت عبر «سحب الموافقة» في صفحة حسابك أو بالبريد الإلكتروني. وعند السحب نتوقف عن نقل البيانات الجديدة وتتوقف الخصائص التي تحتاجها، مثل رفع الروشتات وإرسال الطلبات، حتى توافق من جديد. والسحب لا يحذف البيانات المرفوعة بالفعل (استخدم حذف الحساب لذلك) ولا يلغي ما قامت به الصيدلية بالفعل.",
      ),
      p(
        "We protect transferred data with encryption in transit and access controls. Transfer permit or licence from Egypt's PDPC: " + PLACEHOLDER_PDPC_TRANSFER_LICENCE[0],
        "نحمي البيانات المنقولة بالتشفير أثناء النقل وبضوابط الوصول. تصريح أو ترخيص مركز حماية البيانات الشخصية المصري للنقل: " + PLACEHOLDER_PDPC_TRANSFER_LICENCE[1],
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
        "We keep data only as long as its purpose needs. These are the periods we use:",
        "نحتفظ بالبيانات فقط للمدة التي يتطلبها غرضها. وهذه هي المدد التي نعتمدها:",
      ),
      { kind: "table",
        head: [["Data", "البيانات"], ["How long", "المدة"]],
        rows: [
          [["Your account and your prescriptions", "حسابك وروشتاتك"], ["Until you delete them, or 24 months after your last activity, whichever comes first", "حتى تحذفها، أو ٢٤ شهراً بعد آخر نشاط لك، أيهما أسبق"]],
          [["Prescription images", "صور الروشتات"], ["24 months after upload", "٢٤ شهراً من تاريخ الرفع"]],
          [["Orders and order chats", "الطلبات ومحادثات الطلبات"], ["Same period as the order they belong to", "نفس مدة الطلب الذي تتبعه"]],
          [["Support emails", "رسائل الدعم"], ["12 months", "١٢ شهراً"]],
          [["Security logs and backups", "سجلات الأمان والنسخ الاحتياطية"], ["30 days", "٣٠ يوماً"]],
          [["B2B records (registration and requests)", "سجلات B2B (التسجيل والطلبات)"], ["12 months after your last request, or 12 months after you registered if you never sent a request", "١٢ شهراً بعد آخر طلب لك، أو ١٢ شهراً بعد تسجيلك إذا لم ترسل أي طلب"]],
          [["Commission ledger (company, product, quantity, status, agreed value, commission)", "سجل العمولة (الشركة والمنتج والكمية والحالة والقيمة المتفق عليها والعمولة)"], ["5 years, with your identity removed [accounting period: to confirm against Egyptian tax rules]", "٥ سنوات، بعد إزالة هويتك [مدة المحاسبة: للتأكيد وفق القواعد الضريبية المصرية]"]],
          [["Records kept by a pharmacy about a prescription it filled", "سجلات تحتفظ بها الصيدلية عن روشتة صرفتها"], ["Set by the pharmacy under Egyptian pharmacy rules [period: to confirm]", "تحددها الصيدلية وفق قواعد الصيدلة المصرية [المدة: للتأكيد]"]],
        ] },
      p(
        "Deleting your account removes your data from our live systems immediately. Copies in backups and logs are removed within 30 days. Copies we already sent to a company, to a pharmacy, or that our email provider holds are outside our control, and deleting your account does not erase them.",
        "حذف حسابك يزيل بياناتك من أنظمتنا الحية فوراً. وتُزال النسخ الموجودة في النسخ الاحتياطية والسجلات خلال ٣٠ يوماً. أما النسخ التي أرسلناها بالفعل إلى شركة أو صيدلية، أو التي يحتفظ بها مزوّد البريد لدينا، فهي خارج سيطرتنا ولا يمحوها حذف حسابك.",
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
        "Medicine Support Hub is for people aged 18 or over. Accounts, prescription uploads and all B2B features are for adults only. If a person under 18 is ever allowed to use the service, a parent or legal guardian must manage the account and any prescription. If you believe a child under 18 has given us personal data, email us and we will delete it.",
        "منصة Medicine Support Hub مخصصة لمن بلغ ١٨ عاماً فأكثر. والحسابات ورفع الروشتات وجميع خصائص B2B للبالغين فقط. وإذا سُمح يوماً لمن هم دون ١٨ عاماً باستخدام الخدمة فيجب أن يدير أحد الوالدين أو الولي القانوني الحساب وأي روشتة. وإذا كنت تعتقد أن طفلاً دون ١٨ عاماً قدّم لنا بيانات شخصية فراسلنا وسنحذفها.",
      ),
    ],
  },
  {
    id: "security",
    title: ["3g. Security and Breaches", "٣ز. الأمان والاختراقات"],
    blocks: [
      p(
        "Data is encrypted in transit (HTTPS/TLS). Each user can reach only their own records, pharmacy teams can reach only their own orders, and our staff access is limited to what each person needs. No method of storage or transfer is completely safe, so we cannot promise absolute security.",
        "تُشفَّر البيانات أثناء النقل (HTTPS/TLS). ولا يصل كل مستخدم إلا إلى سجلاته، ولا تصل فرق الصيدليات إلا إلى طلباتها، ويقتصر وصول فريقنا على ما يحتاجه كل شخص. ولا توجد وسيلة تخزين أو نقل آمنة تماماً، لذلك لا نستطيع وعد بأمان مطلق.",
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
