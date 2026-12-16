/**
 * The words on /jobs/employers, in one place.
 *
 * Two things render this page: the React route (apps/web/src/pages/jobs-employers-public.tsx) and the
 * static HTML the SEO step writes (scripts/generate-seo-artifacts.mjs), which is what a chat app reads
 * when someone shares the link. If each carried its own copy, the preview and the page would drift the
 * first time anyone edited one of them. They both read from here, so they cannot.
 *
 * Plain data only: this module is imported by the browser bundle and by a Node build script.
 */

export type EmployerPageCopy = {
  /** Document title and og:title. */
  title: string;
  /** Meta description and og:description. */
  description: string;
  keywords: string;
  badge: string;
  h1: string;
  intro: string;
  costHeading: string;
  costBody: string;
  getHeading: string;
  getBullets: string[];
  sampleHeading: string;
  sampleTitle: string;
  sampleLabel: string;
  sampleLines: string[];
  sampleNote: string;
  ctaHeading: string;
  ctaBody: string;
  ctaLabel: string;
  boardLinkLabel: string;
};

export const EMPLOYER_PAGE_EN: EmployerPageCopy = {
  title: "Post a pharmacy vacancy in Egypt. Free. | MedS Hub Jobs",
  description:
    "MedS Hub Jobs is a jobs page for pharmacy and healthcare vacancies in Egypt, run by a pharmacist. Posting is free, and every applicant arrives with a name and a way to reply.",
  keywords:
    "post a pharmacy job Egypt, pharmacy vacancies Egypt, hire pharmacists, free job posting Egypt",
  badge: "For employers",
  h1: "Post a pharmacy vacancy in Egypt. Free.",
  intro:
    "MedS Hub Jobs is a jobs page for pharmacy and healthcare vacancies in Egypt. It is run by a pharmacist, and it costs nothing to post.",
  costHeading: "What it costs",
  costBody:
    "Nothing. Posting a vacancy is free, and reading the applications is free. There is no card, no trial and no invoice.",
  getHeading: "What you get",
  getBullets: [
    "You post the role yourself, in a couple of minutes, and it appears on the board.",
    "Every applicant arrives with a name and a way to reply: a phone number or an email you can answer.",
    "All of them in one place, instead of scattered across WhatsApp messages and CVs in your inbox.",
  ],
  sampleHeading: "What an applicant looks like to you",
  sampleTitle: "Pharmacist — Cairo",
  sampleLabel: "Example, not a real person",
  sampleLines: [
    "Name: Sara M. · Phone: 0100 000 0000 · Email: sara@example.com",
    "Note: three years in a community pharmacy in Nasr City, available from next month.",
  ],
  sampleNote:
    "That is the whole record. The applicant's contact details are theirs, shown to you because they applied to your vacancy.",
  ctaHeading: "Post your first vacancy",
  ctaBody:
    "Create a company account, post the role, and the applications come to you. If your company is new here, the first posting is checked before it goes public.",
  ctaLabel: "Post your first vacancy",
  boardLinkLabel: "See the board first",
};

export const EMPLOYER_PAGE_AR: EmployerPageCopy = {
  title: "انشر وظيفة صيدلة في مصر. مجانًا. | MedS Hub Jobs",
  description:
    "ميدس هب جوبز صفحة وظائف للصيدلة والقطاع الصحي في مصر، بيديرها صيدلي. النشر مجاني، وكل متقدم بيوصلك باسمه وطريقة ترد عليه.",
  keywords: "وظائف صيدلة مصر, نشر وظيفة صيدلي, توظيف صيادلة, وظائف شركات الأدوية",
  badge: "لأصحاب العمل",
  h1: "انشر وظيفة صيدلة في مصر. مجانًا.",
  intro:
    "ميدس هب جوبز صفحة وظائف للصيدلة والقطاع الصحي في مصر، بيديرها صيدلي، والنشر عليها مجاني.",
  costHeading: "التكلفة",
  costBody:
    "ولا حاجة. نشر الوظيفة مجاني، وقراءة المتقدمين مجانية. مفيش كارت ولا فترة تجريبية ولا فاتورة.",
  getHeading: "بتاخد إيه",
  getBullets: [
    "تنشر الوظيفة بنفسك في دقيقتين، وتظهر على اللوحة.",
    "كل متقدم بيوصلك باسمه وطريقة ترد عليه: رقم تليفون أو إيميل تقدر تجاوبه.",
    "كلهم في مكان واحد، بدل ما يكونوا متفرقين بين رسايل واتساب وسير ذاتية في الإيميل.",
  ],
  sampleHeading: "المتقدم بيظهرلك إزاي",
  sampleTitle: "صيدلي — القاهرة",
  sampleLabel: "مثال، مش شخص حقيقي",
  sampleLines: [
    "الاسم: سارة م. · تليفون: 0100 000 0000 · إيميل: sara@example.com",
    "ملاحظة: ثلاث سنين في صيدلية مجتمعية في مدينة نصر، ومتاحة من الشهر الجاي.",
  ],
  sampleNote:
    "ده كل اللي بيظهر. بيانات تواصل المتقدم ملكه، وبتظهرلك لأنه قدّم على وظيفتك.",
  ctaHeading: "انشر أول وظيفة",
  ctaBody:
    "اعمل حساب شركة، انشر الوظيفة، والطلبات توصلك. ولو الشركة جديدة هنا، أول وظيفة بتتراجع قبل ما تنشر.",
  ctaLabel: "انشر أول وظيفة",
  boardLinkLabel: "شوف اللوحة الأول",
};
