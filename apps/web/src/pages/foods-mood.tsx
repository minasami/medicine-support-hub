import { useState } from "react";
import { Link, useRoute } from "wouter";
import { ArrowLeft, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { MoodIndicatorPanel } from "@/components/mood-indicator-panel";
import { foodByKey, searchFoods } from "@/lib/mood-indicator/foods";

/** /foods (search) and /foods/:key (minimal detail with the same 3-layer mood indicator). */
export default function FoodsMoodPage() {
  const { t, language } = useLanguage();
  const [, params] = useRoute("/foods/:key");
  const [query, setQuery] = useState("");
  const food = params?.key ? foodByKey(params.key) : null;

  if (params?.key) {
    if (!food) return <div className="p-6"><Link href="/foods" className="underline">{t("Food not found. Back to foods", "الطعام غير موجود. العودة")}</Link></div>;
    const name = language === "ar" ? food.ar : food.en;
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4">
        <Link href="/foods" className="inline-flex items-center gap-1 text-sm underline"><ArrowLeft className="h-4 w-4" />{t("All foods", "كل الأطعمة")}</Link>
        <h1 className="text-2xl font-semibold">{name}</h1>
        <p className="text-sm text-muted-foreground">{food.type === "food_ingredient" ? t("Food ingredient", "مكوّن غذائي") : t("Food", "طعام")}</p>
        <MoodIndicatorPanel subjectType={food.type} subjectKeys={[food.key]} subjectLabel={name} />
      </div>
    );
  }

  const results = searchFoods(query);
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-2xl font-semibold">{t("Foods & mood", "الأطعمة والمزاج")}</h1>
      <p className="text-sm text-muted-foreground">{t("What reviewed research (PubMed/Cochrane reviews, EFSA, NIH ODS, FDA) says about foods and mood, plus reviewed reports from people. Many foods have no verified research data yet.", "ما تقوله الأبحاث المراجَعة (مراجعات PubMed/Cochrane وEFSA وNIH ODS وFDA) عن الأطعمة والمزاج، مع تقارير مراجَعة من المستخدمين. كثير من الأطعمة ليس لها بيانات بحثية موثقة بعد.")}</p>
      <div className="relative"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-8" placeholder={t("Search foods (e.g. coffee, grapefruit)", "ابحث عن طعام (مثلاً قهوة، جريب فروت)")} value={query} onChange={(e) => setQuery(e.target.value)} /></div>
      <div className="grid gap-2 sm:grid-cols-2">
        {results.map((f) => (
          <Link key={f.key} href={`/foods/${f.key}`}>
            <Card className="cursor-pointer hover:bg-muted/50"><CardContent className="p-3"><p className="font-medium">{language === "ar" ? f.ar : f.en}</p><p className="text-xs text-muted-foreground">{f.type === "food_ingredient" ? t("Food ingredient", "مكوّن غذائي") : t("Food", "طعام")}</p></CardContent></Card>
          </Link>
        ))}
        {!results.length ? <p className="text-sm text-muted-foreground">{t("No matching food.", "لا يوجد طعام مطابق.")}</p> : null}
      </div>
    </div>
  );
}
