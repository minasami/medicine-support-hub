import { useLanguage } from "@/lib/i18n";
import { Plug, ShieldCheck, Ban, Database, Server, MessageSquare, Info, Mail } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

// Privacy notice for the MedS Hub catalogue connector (mcp.medshub.tech), the read-only interface an AI
// assistant uses to search the public catalogue. Kept in step with apps/mcp-catalog/lib/privacy.mjs: same
// facts, same date. Changing what the connector collects means changing both.

const UPDATED_EN = "Last updated: 20 December 2026";
const UPDATED_AR = "آخر تحديث: ٢٠ ديسمبر ٢٠٢٦";

export default function McpPrivacyPage() {
  const { t } = useLanguage();

  return (
    <div className="container mx-auto max-w-4xl px-4 py-12 space-y-8">
      <div className="border-b pb-6 space-y-2">
        <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold text-sm">
          <Plug className="h-4 w-4" />
          <span>{t("AI connectors", "موصلات الذكاء الاصطناعي")}</span>
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          {t("Catalogue connector - privacy notice", "موصل الكتالوج - إشعار الخصوصية")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "mcp.medshub.tech • read-only catalogue access for AI assistants • " + UPDATED_EN,
            "mcp.medshub.tech • وصول للقراءة فقط إلى الكتالوج للمساعدين الذكيين • " + UPDATED_AR,
          )}
        </p>
      </div>

      <div className="space-y-6 text-sm leading-relaxed text-muted-foreground">
        <Card className="border-emerald-500/20 bg-emerald-50/50 dark:bg-emerald-950/20">
          <CardContent className="p-6 space-y-3">
            <h2 className="text-base font-bold text-foreground flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              {t("In one paragraph", "في فقرة واحدة")}
            </h2>
            <p>
              {t(
                "The MedS Hub catalogue connector lets an AI assistant search a public catalogue of medicines sold in Egypt. It is read-only. It has no accounts, no sign-in, no cookies, no advertising, no ordering, and no way to reach a pharmacy, a pharmacy account or any MedS Hub account. It does not collect patient data or prescriptions.",
                "يتيح موصل كتالوج MedS Hub للمساعد الذكي البحث في كتالوج عام للأدوية المتاحة في مصر. وهو للقراءة فقط: لا حسابات، ولا تسجيل دخول، ولا ملفات تعريف ارتباط، ولا إعلانات، ولا طلبات شراء، ولا أي وصول إلى صيدلية أو حساب على المنصة. ولا يجمع بيانات مرضى ولا روشتات.",
              )}
            </p>
          </CardContent>
        </Card>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-emerald-600" />
            {t("What the connector receives", "ما يستقبله الموصل")}
          </h2>
          <p>
            {t(
              "When an assistant calls the connector it sends one search request: the words you asked about (a brand name, an Arabic name, an active ingredient or a barcode), a result limit, and the standard request headers. That is the whole input. The connector returns catalogue matches with indicative prices, active ingredients and the companies behind the products.",
              "عندما يستدعي المساعد الموصل فإنه يرسل طلب بحث واحد: النص الذي سألت عنه (اسم تجاري أو اسم عربي أو مادة فعالة أو باركود)، وحد النتائج، وترويسات الطلب القياسية. هذا هو كل ما يُرسل، ويعيد الموصل نتائج من الكتالوج بالأسعار الإرشادية والمواد الفعالة والشركات المنتجة.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Ban className="h-4 w-4 text-emerald-600" />
            {t("What it does not collect", "ما لا يجمعه")}
          </h2>
          <ul className="list-disc ps-5 space-y-2">
            <li>{t("No name, email address, phone number or other contact detail.", "لا اسم ولا بريد إلكتروني ولا رقم هاتف ولا أي بيانات تواصل.")}</li>
            <li>{t("No account, no login, no API key from you, no cookies set on your device.", "لا حساب ولا تسجيل دخول ولا مفتاح وصول منك ولا ملفات تعريف ارتباط على جهازك.")}</li>
            <li>{t("No prescriptions, no patient records, no health information about you.", "لا روشتات ولا سجلات مرضى ولا أي معلومات صحية عنك.")}</li>
            <li>{t("No location, device identifiers or advertising identifiers.", "لا موقع ولا معرّفات جهاز ولا معرّفات إعلانية.")}</li>
            <li>{t("No payment details: the connector cannot order, reserve or pay for anything.", "لا بيانات دفع: لا يمكن للموصل الطلب أو الحجز أو الدفع.")}</li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Database className="h-4 w-4 text-emerald-600" />
            {t("What is stored, and for how long", "ما يتم تخزينه ولأي مدة")}
          </h2>
          <ul className="list-disc ps-5 space-y-2">
            <li>
              <strong>{t("Rate-limit counters, in memory.", "عدّادات تحديد المعدل في الذاكرة.")}</strong>{" "}
              {t(
                "Your IP address and a count of requests per minute and per day are kept in the memory of the serverless instance handling the request, so one client cannot exhaust the service. They are discarded when that instance is recycled and are not written to a database.",
                "يُحفظ عنوان IP الخاص بك وعدد الطلبات في الدقيقة واليوم في ذاكرة الخادم الذي يعالج الطلب، حتى لا يستنزف عميل واحد الخدمة. وتُفقد هذه البيانات عند إعادة تشغيل الخادم ولا تُكتب في قاعدة بيانات.",
              )}
            </li>
            <li>
              <strong>{t("Response cache, in memory.", "ذاكرة مؤقتة للنتائج.")}</strong>{" "}
              {t(
                "An identical search repeated within five minutes is answered from memory instead of querying the catalogue again.",
                "البحث المتطابق خلال خمس دقائق يُجاب من الذاكرة دون استعلام الكتالوج مرة أخرى.",
              )}
            </li>
            <li>
              <strong>{t("AWS invocation logs.", "سجلات AWS القياسية.")}</strong>{" "}
              {t(
                "AWS Lambda writes the standard record for each request: request ID, timestamp, duration and status. Search text is not written to those logs.",
                "تكتب AWS Lambda سجلاً قياسياً لكل طلب: المعرّف والوقت والمدة والحالة. ولا يُكتب نص البحث في هذه السجلات.",
              )}
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Server className="h-4 w-4 text-emerald-600" />
            {t("Where it runs", "أين يعمل")}
          </h2>
          <p>
            {t(
              "The connector runs on AWS Lambda in the United States (us-east-1), in MedS Hub's own AWS account, and reads the catalogue from MedS Hub's catalogue API. Amazon Web Services is the only processor involved. MedS Hub does not sell, rent or share connector data with anyone.",
              "يعمل الموصل على AWS Lambda في الولايات المتحدة (us-east-1) داخل حساب MedS Hub، ويقرأ الكتالوج من واجهة الكتالوج الخاصة بالمنصة. وAWS هي الجهة الوحيدة التي تعالج البيانات. ولا تبيع المنصة بيانات الموصل أو تؤجرها أو تشاركها مع أي طرف.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">
            {t("Your assistant is not MedS Hub", "المساعد ليس MedS Hub")}
          </h2>
          <p>
            {t(
              "Your conversation with an AI assistant is governed by that provider's own privacy policy and terms. MedS Hub sees only the tool call described above, never the surrounding conversation, your account with that provider, or anything else the assistant knows about you.",
              "محادثتك مع المساعد الذكي يحكمها سياسة الخصوصية وشروط مزوّد المساعد. ولا ترى MedS Hub سوى استدعاء الأداة الموضح أعلاه، ولا ترى المحادثة المحيطة ولا حسابك لدى المزود ولا أي شيء آخر يعرفه المساعد عنك.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Info className="h-4 w-4 text-emerald-600" />
            {t("Prices and medical advice", "الأسعار والاستشارة الطبية")}
          </h2>
          <p>
            {t(
              "Prices in the catalogue are indicative Egyptian pound prices recorded by MedS Hub, not a pharmacy's shelf price and not a quote. The connector is a product-information tool: it does not give medical advice, does not check interactions for you, and is not a substitute for a pharmacist or a doctor.",
              "الأسعار في الكتالوج إرشادية بالجنيه المصري كما سجلتها MedS Hub، وليست سعر رف صيدلية ولا عرض سعر. والموصل أداة معلومات عن المنتجات: لا يقدم استشارة طبية ولا يفحص التفاعلات الدوائية نيابة عنك ولا يغني عن الصيدلي أو الطبيب.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">{t("Children", "الأطفال")}</h2>
          <p>
            {t(
              "The connector is not directed at children and collects nothing from anyone, including children.",
              "الموصل غير موجّه للأطفال ولا يجمع أي بيانات من أي شخص، بمن فيهم الأطفال.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">{t("Changes", "التغييرات")}</h2>
          <p>
            {t(
              "This page describes how the connector behaves today. If that changes in a way that affects the points above, this page is updated and the date at the top changes.",
              "توضح هذه الصفحة سلوك الموصل اليوم. وإذا تغيّر ذلك بما يؤثر على ما ورد أعلاه فسيتم تحديث الصفحة وتغيير التاريخ في الأعلى.",
            )}
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Mail className="h-4 w-4 text-emerald-600" />
            {t("Contact", "التواصل")}
          </h2>
          <p>
            {t("Support: ", "الدعم: ")}
            <a className="text-emerald-700 dark:text-emerald-400 underline" href="mailto:ms@medicinesupport.app">
              ms@medicinesupport.app
            </a>
            <br />
            {t("Privacy contact: ", "جهة الاتصال للخصوصية: ")}
            <a className="text-emerald-700 dark:text-emerald-400 underline" href="mailto:minasamitawfiksaad@gmail.com">
              minasamitawfiksaad@gmail.com
            </a>
          </p>
          <p>
            {t("The main privacy policy, covering the website and the app, is at ", "سياسة الخصوصية الرئيسية التي تغطي الموقع والتطبيق على ")}
            <a className="text-emerald-700 dark:text-emerald-400 underline" href="/privacy-policy">
              /privacy-policy
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  );
}
