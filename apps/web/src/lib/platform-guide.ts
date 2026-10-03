export type GuideCopy = readonly [string, string];
export type GuideStep = {
  title: GuideCopy;
  body: GuideCopy;
  href: string;
  action: GuideCopy;
};
export type PlatformGuide = {
  id: string;
  title: GuideCopy;
  summary: GuideCopy;
  steps: GuideStep[];
};
export const PLATFORM_GUIDES: PlatformGuide[] = [
  {
    id: "medicine",
    title: ["Find a medicine", "ابحث عن دواء"],
    summary: [
      "Search, open a product and review its details.",
      "ابحث وافتح صفحة المنتج وراجع بياناته.",
    ],
    steps: [
      {
        title: ["Search by name", "ابحث بالاسم"],
        body: [
          "Enter a medicine name, active ingredient or company in the search box. You can browse without an account.",
          "اكتب اسم الدواء أو المادة الفعالة أو الشركة في مربع البحث. يمكنك التصفح دون حساب.",
        ],
        href: "/medicines",
        action: ["Open medicine search", "افتح البحث عن الأدوية"],
      },
      {
        title: ["Open the matching product", "افتح المنتج المطابق"],
        body: [
          "Select a result and check its name, strength, dosage form and pack size. If you have the pack, you can also try the barcode scanner.",
          "اختر نتيجة وراجع الاسم والتركيز والشكل الدوائي وحجم العبوة. إذا كانت العبوة معك، يمكنك أيضًا تجربة ماسح الباركود.",
        ],
        href: "/medicines",
        action: ["Return to results", "ارجع إلى النتائج"],
      },
      {
        title: ["Review the product information", "راجع معلومات المنتج"],
        body: [
          "On the product page, review the available price and source information. A catalog listing does not confirm stock. Keep the product name for your next enquiry.",
          "راجع السعر ومعلومات المصدر المتاحة في صفحة المنتج. ظهور الدواء في الدليل لا يؤكد توافره بالمخزون. احتفظ باسم المنتج للاستفسار عنه.",
        ],
        href: "/medicines",
        action: ["Open the catalog", "افتح الدليل"],
      },
    ],
  },
  {
    id: "support",
    title: ["Find medicine support", "ابحث عن دعم للدواء"],
    summary: [
      "Explore support options and learn how to submit and track a request.",
      "تعرّف على خيارات الدعم وطريقة تقديم الطلب ومتابعته.",
    ],
    steps: [
      {
        title: ["Explore support options", "تعرّف على خيارات الدعم"],
        body: [
          "Read the patient support program listings and their available contact or eligibility information. The menu also links to the NGO directory.",
          "راجع برامج دعم المرضى ومعلومات التواصل أو الأهلية المتاحة. ستجد دليل الجمعيات أيضًا في القائمة.",
        ],
        href: "/psps",
        action: ["Explore support programs", "تصفح برامج الدعم"],
      },
      {
        title: ["Prepare your request", "جهّز طلبك"],
        body: [
          "Open the support form and provide the requested contact and medicine details. Review them before submitting. If the page reports an error, your request is not confirmed.",
          "افتح نموذج الدعم وأدخل بيانات التواصل والدواء المطلوبة، ثم راجعها قبل الإرسال. إذا ظهرت رسالة خطأ، فلا تعتبر الطلب مؤكدًا.",
        ],
        href: "/request",
        action: ["Open support request", "افتح طلب الدعم"],
      },
      {
        title: ["Keep your confirmation", "احتفظ بتأكيد الطلب"],
        body: [
          "After a successful submission, keep the request reference or tracking code shown. Open tracking to check available updates; submitting a request does not guarantee approval.",
          "بعد نجاح الإرسال، احتفظ بمرجع الطلب أو كود المتابعة الظاهر. افتح المتابعة للاطلاع على التحديثات المتاحة؛ تقديم الطلب لا يضمن الموافقة.",
        ],
        href: "/track",
        action: ["Open request tracking", "افتح متابعة الطلب"],
      },
    ],
  },
  {
    id: "company",
    title: ["Manage a company", "أدِر حساب شركة"],
    summary: [
      "Find your company, follow the claim process and access its workspace.",
      "اعثر على شركتك واتبع إجراءات إثبات التمثيل وافتح مساحة العمل.",
    ],
    steps: [
      {
        title: ["Find your company", "اعثر على شركتك"],
        body: [
          "Search the company directory and check whether your company already has a profile.",
          "ابحث في دليل الشركات وتحقق مما إذا كان لشركتك ملف بالفعل.",
        ],
        href: "/companies",
        action: ["Open company directory", "افتح دليل الشركات"],
      },
      {
        title: ["Request company access", "اطلب صلاحية تمثيل الشركة"],
        body: [
          "Read the company claim instructions and sign in when prompted. Submitting a claim does not grant company permissions until it is approved.",
          "اقرأ تعليمات إثبات تمثيل الشركة وسجل الدخول عندما يُطلب منك. إرسال الطلب لا يمنح صلاحيات الشركة حتى تتم الموافقة عليه.",
        ],
        href: "/industry",
        action: ["Open company onboarding", "افتح تسجيل الشركات"],
      },
      {
        title: ["Open your workspace", "افتح مساحة عملك"],
        body: [
          "Once access is approved, use the company workspace for the tools available to your account. If access is missing, check your membership or claim status.",
          "بعد اعتماد صلاحيتك، استخدم مساحة عمل الشركة للوصول للأدوات المتاحة لحسابك. إذا لم تظهر الصلاحيات، راجع حالة العضوية أو طلب التمثيل.",
        ],
        href: "/industry/workspace",
        action: ["Open company workspace", "افتح مساحة عمل الشركة"],
      },
    ],
  },
  {
    id: "eptts",
    title: ["Prepare an EPTTS CSV", "جهّز ملف EPTTS"],
    summary: [
      "Download, fill and validate a CSV in the existing workshop.",
      "نزّل ملف CSV واملأه وافحصه في الورشة الحالية.",
    ],
    steps: [
      {
        title: ["Download the template", "نزّل القالب"],
        body: [
          "Use Download empty template in the workshop. The worked example helps explain the structure; replace all example values with your own data.",
          "اضغط «تنزيل القالب الفارغ» في الورشة. المثال التشغيلي يوضح البنية؛ استبدل كل بيانات المثال ببياناتك.",
        ],
        href: "/industry/eptts",
        action: ["Open EPTTS workshop", "افتح ورشة EPTTS"],
      },
      {
        title: ["Fill the CSV", "املأ ملف CSV"],
        body: [
          "Keep the 11 column names and their order. Enter your commissioning or packing data, then select the CSV using the workshop file input.",
          "احتفظ بأسماء الأعمدة الأحد عشر وترتيبها. أدخل بيانات التشغيل أو التعبئة، ثم اختر ملف CSV من حقل الملف في الورشة.",
        ],
        href: "/industry/eptts",
        action: ["Open file validation", "افتح فحص الملف"],
      },
      {
        title: ["Resolve reported issues", "عالج الأخطاء المعروضة"],
        body: [
          "Review the row and field for each reported issue. Correct the source CSV and select it again to repeat validation.",
          "راجع رقم الصف والحقل لكل خطأ معروض. صحح ملف CSV الأصلي واختره مرة أخرى لإعادة الفحص.",
        ],
        href: "/industry/eptts",
        action: ["Return to validation", "ارجع إلى الفحص"],
      },
      {
        title: [
          "Review before external submission",
          "راجع الملف قبل الرفع الخارجي",
        ],
        body: [
          "This workshop performs local checks only. It does not submit to EDA, and passing validation does not guarantee acceptance. Follow your organization's authorized EPTTS submission process.",
          "تجري الورشة فحوصًا محلية فقط، ولا ترسل الملف لهيئة الدواء. اجتياز الفحص لا يضمن القبول. اتبع إجراءات الرفع المعتمدة لدى مؤسستك في EPTTS.",
        ],
        href: "/industry/eptts",
        action: ["Review workshop results", "راجع نتائج الورشة"],
      },
    ],
  },
  {
    id: "staff",
    title: ["Access my work tools", "افتح أدوات عملي"],
    summary: [
      "Sign in with your assigned role and find your workspace.",
      "سجل الدخول بالصلاحية المخصصة لك واعثر على مساحة عملك.",
    ],
    steps: [
      {
        title: ["Sign in to the staff portal", "سجل الدخول لبوابة العاملين"],
        body: [
          "Use your assigned staff account. The guide does not assign roles or grant access to protected pages.",
          "استخدم حساب العمل المخصص لك. الدليل لا يمنح أدوارًا أو صلاحيات للصفحات المحمية.",
        ],
        href: "/portal",
        action: ["Open staff portal", "افتح بوابة العاملين"],
      },
      {
        title: ["Use your assigned workspace", "استخدم مساحة عملك المخصصة"],
        body: [
          "After sign-in, use the workspace provided for your role. If you cannot access it, ask your organization administrator to check your membership.",
          "بعد تسجيل الدخول، استخدم مساحة العمل المتاحة لدورك. إذا تعذر الوصول، اطلب من مسؤول مؤسستك مراجعة عضويتك.",
        ],
        href: "/portal",
        action: ["Return to staff portal", "ارجع إلى بوابة العاملين"],
      },
    ],
  },
];
export type GuideProgress = {
  version: 1;
  guideId: string;
  step: number;
  minimized: boolean;
};
export const GUIDE_STORAGE_KEY = "msh-platform-guide-v1";
export function readGuideProgress(raw: string | null): GuideProgress | null {
  try {
    const value = JSON.parse(raw || "null");
    const guide = PLATFORM_GUIDES.find((item) => item.id === value?.guideId);
    if (
      !guide ||
      value.version !== 1 ||
      !Number.isInteger(value.step) ||
      value.step < 0 ||
      value.step > guide.steps.length
    )
      return null;
    return {
      version: 1,
      guideId: guide.id,
      step: value.step,
      minimized: value.minimized === true,
    };
  } catch {
    return null;
  }
}
