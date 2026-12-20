import { Link } from "wouter";
import { Bot, ExternalLink, ShieldExclamationPoint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";

const MCP_URL =
  "https://o3emoudzrtuz4jo5toio2mfmzq0iodao.lambda-url.us-east-1.on.aws/";
const HEALTH_URL = MCP_URL;

export default function AiMcpPage() {
  const { t, language } = useLanguage();
  const isAr = language === "ar";

  return (
    <main className="bg-white text-slate-900" dir={isAr ? "rtl" : "ltr"}>
      <section className="border-b bg-gradient-to-br from-blue-50 via-white to-emerald-50 px-4 py-20">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border bg-white px-4 py-2 text-sm font-semibold text-blue-700">
            <Bot className="h-4 w-4" />
            {t("AI connectors", "وصلات الذكاء الاصطناعي")}
          </div>
          <h1 className="mt-6 text-4xl font-bold tracking-tight md:text-5xl">
            {t("Connect MedS Hub to your AI assistant", "اربط MedS Hub بمساعدك الذكي")}
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-slate-600">
            {t(
              "Read-only MCP server for the Egyptian medicine catalog: brands in English or Arabic, active ingredients, indicative EGP prices, and same-ingredient alternatives. Not a pharmacy quote and not medical advice.",
              "خادم MCP للقراءة فقط لكتالوج الأدوية المصري: الأسماء التجارية بالعربية أو الإنجليزية، والمواد الفعالة، والأسعار الاسترشادية بالجنيه، والبدائل التي تحتوي على نفس المادة الفعالة. ليس عرض سعر من صيدلية وليس نصيحة طبية.",
            )}
          </p>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-slate-500">
            {t(
              "Works today with Grok and the Gemini CLI. ChatGPT and Claude are not connected yet.",
              "يعمل الآن مع Grok و Gemini CLI. ChatGPT و Claude غير متصلين بعد.",
            )}
          </p>
        </div>
      </section>

      <section className="px-4 py-16">
        <div className="mx-auto max-w-3xl space-y-6">
          <article className="rounded-2xl border p-6 shadow-sm">
            <h2 className="text-xl font-bold">{t("Connect URL", "رابط الاتصال")}</h2>
            <p className="mt-3 break-all rounded-lg bg-slate-50 p-3 font-mono text-sm">{MCP_URL}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button asChild>
                <a href={MCP_URL} target="_blank" rel="noreferrer">
                  {t("Open MCP", "فتح MCP")}
                  <ExternalLink className="h-4 w-4 ltr:ml-2 rtl:mr-2" />
                </a>
              </Button>
              <Button asChild variant="outline">
                <a href={HEALTH_URL} target="_blank" rel="noreferrer">
                  {t("Health check", "فحص الصحة")}
                </a>
              </Button>
            </div>
            <pre className="mt-4 overflow-x-auto rounded-lg bg-slate-950 p-4 text-left text-xs text-slate-100">
              {`grok mcp add --transport http msh ${MCP_URL}`}
            </pre>
          </article>

          <article className="rounded-2xl border p-6 shadow-sm">
            <h2 className="text-xl font-bold">{t("What the tools do", "ماذا تفعل الأدوات")}</h2>
            <ul className="mt-3 list-disc space-y-2 ps-5 text-slate-600">
              <li>{t("search_medicines — brand in English or Arabic, active ingredient, or barcode", "search_medicines — البحث بالاسم التجاري عربي أو إنجليزي أو المادة الفعالة أو الباركود")}</li>
              <li>{t("get_medicine — one product: price, company, active ingredient, catalog link", "get_medicine — منتج واحد: السعر والشركة والمادة الفعالة ورابط الكتالوج")}</li>
              <li>{t("find_alternatives — same active ingredient, cheapest first", "find_alternatives — نفس المادة الفعالة، الأرخص أولاً")}</li>
              <li>{t("search_companies / get_company — the company behind a product", "search_companies / get_company — الشركة المنتجة للمنتج")}</li>
            </ul>
          </article>

          <article className="rounded-2xl border p-6 shadow-sm">
            <h2 className="text-xl font-bold">{t("Drug interaction check (read-only)", "فحص التفاعلات الدوائية (قراءة فقط)")}</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              {t(
                "Two or more medicines in, one answer out: either the interaction with its severity, the label's own warning and the label's date, or a plain \"not covered\". It never says a combination is safe. Free, no key, CORS open to any origin.",
                "أدخل دواءين أو أكثر لتحصل على إجابة واحدة: إما التفاعل بدرجته وتحذير النشرة نفسها وتاريخها، أو \"غير مغطى\" بوضوح. ولا يقول أبدًا إن الجمع آمن. مجاني وبدون مفتاح ومفتوح لأي مصدر.",
              )}
            </p>
            <p className="mt-3 break-all rounded-lg bg-slate-50 p-3 font-mono text-xs">
              GET /interactions?medicines=linezolid,sertraline
            </p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-left text-xs text-slate-100">
              {`curl -s '${MCP_URL}interactions?medicines=linezolid,sertraline'`}
            </pre>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button asChild variant="outline">
                <Link href="/interactions">{t("Open the checker", "افتح الفاحص")}</Link>
              </Button>
              <Button asChild variant="outline">
                <a href={`${MCP_URL}interactions`} target="_blank" rel="noreferrer">
                  {t("What is covered", "ما هو المغطى")}
                </a>
              </Button>
            </div>
          </article>

          <article className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <div className="flex items-start gap-3">
              <ShieldExclamationPoint className="mt-0.5 h-5 w-5 text-amber-700" />
              <p className="text-sm leading-6 text-amber-950">
                {t(
                  "Read-only over public catalog data. No sign-in, no accounts, no patient data, no search history. The only things kept are a rate-limit counter per IP for a day and a five-minute cache of catalog answers. Prices are catalog snapshots, not pharmacy quotes.",
                  "قراءة فقط لبيانات الكتالوج العامة. بدون تسجيل دخول وبدون حسابات وبدون بيانات مرضى وبدون سجل بحث. يُحفظ فقط عدّاد لحد الطلبات لكل عنوان IP لمدة يوم، وذاكرة مؤقتة لخمس دقائق لإجابات الكتالوج. الأسعار لقطة من الكتالوج وليست عرض سعر من صيدلية.",
                )}
              </p>
            </div>
          </article>

          <div className="flex flex-wrap gap-3">
            <Button asChild variant="outline">
              <Link href="/medicines">{t("Open catalog", "فتح الكتالوج")}</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/about">{t("About the platform", "عن المنصة")}</Link>
            </Button>
          </div>
        </div>
      </section>
    </main>
  );
}
