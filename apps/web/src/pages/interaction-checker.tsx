import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, CircleCheck, LoaderCircle, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { searchLocalCatalog } from "@/lib/catalog-client";
import { buildIndex, checkInteractions, medicineItem, type CheckerItem } from "@/lib/interactions/core";
import { loadInteractions, type LoadedInteractions } from "@/lib/interactions/dataset";
import { NON_DRUG_VOCAB, type VocabEntry } from "@/lib/interactions/vocabulary";
import { SEVERITY_ORDER } from "@/lib/interactions/types";
import {
  InteractionRecordCard,
  InteractionsDisclaimer,
  NotPublishedNotice,
  severityLabel,
  SEVERITY_CLASS,
} from "@/components/interactions/interaction-ui";

const MAX_ITEMS = 20;

type Suggestion = { id: string; label: string; sub: string; scientific: string | null };

const GROUPS: { id: string; en: string; ar: string; types: VocabEntry["type"][] }[] = [
  { id: "food", en: "Foods & drinks", ar: "أطعمة ومشروبات", types: ["food", "food_ingredient", "alcohol"] },
  { id: "supplement", en: "Supplements & herbs", ar: "مكملات وأعشاب", types: ["supplement"] },
  { id: "condition", en: "Health conditions, pregnancy & breastfeeding", ar: "حالات صحية والحمل والرضاعة", types: ["condition"] },
  { id: "lab", en: "Lab tests", ar: "تحاليل معملية", types: ["lab_test"] },
];

function initialItemsFromUrl(): CheckerItem[] {
  if (typeof window === "undefined") return [];
  const p = new URLSearchParams(window.location.search);
  const name = (p.get("name") || "").slice(0, 120);
  const sci = (p.get("sci") || "").slice(0, 200);
  const id = (p.get("med") || "").slice(0, 64);
  if (!name && !sci) return [];
  return [medicineItem(`med:${id || name || sci}`, name || sci, sci || name)];
}

export default function InteractionCheckerPage() {
  const { t, language } = useLanguage();
  const [items, setItems] = useState<CheckerItem[]>(initialItemsFromUrl);
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [loaded, setLoaded] = useState<LoadedInteractions | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    loadInteractions().then((v) => { if (alive) setLoaded(v); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setSuggestions([]); return; }
    let alive = true;
    setSearching(true);
    const handle = window.setTimeout(async () => {
      const res = await searchLocalCatalog({ term, limit: 8 });
      if (!alive) return;
      setSearching(false);
      setSuggestions(
        (res?.items || []).map((m: any) => ({
          id: `med:${m.canonical_id ?? m.id ?? m.name_en}`,
          label: (language === "ar" ? m.name_ar || m.name_en : m.name_en || m.name_ar) || "",
          sub: m.scientific_name || "",
          scientific: m.scientific_name || null,
        })).filter((s) => s.label),
      );
    }, 250);
    return () => { alive = false; window.clearTimeout(handle); };
  }, [query, language]);

  const add = (item: CheckerItem) => {
    setItems((prev) => (prev.some((p) => p.id === item.id) || prev.length >= MAX_ITEMS ? prev : [...prev, item]));
    setQuery("");
    setSuggestions([]);
  };
  const remove = (id: string) => setItems((prev) => prev.filter((p) => p.id !== id));

  const index = useMemo(() => loaded?.index ?? buildIndex(null), [loaded]);
  const result = useMemo(() => checkInteractions(items, index), [items, index]);
  const labelOf = (id: string) => items.find((i) => i.id === id)?.label || id;
  const vocabLabel = (v: VocabEntry) => t(v.en, v.ar);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 sm:px-4">
      <Link href="/medicines" className="inline-flex items-center gap-1 text-sm text-sky-700">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("Medicines", "الأدوية")}
      </Link>
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">{t("Interaction checker", "فاحص التفاعلات")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Add medicines, foods, drinks, supplements and health conditions to see interactions listed in official sources.",
            "أضف الأدوية والأطعمة والمشروبات والمكملات والحالات الصحية لعرض التفاعلات المذكورة في المصادر الرسمية.",
          )}
        </p>
      </header>

      <InteractionsDisclaimer />

      <Card>
        <CardContent className="space-y-3 p-3 sm:p-4">
          <label className="text-sm font-medium" htmlFor="ix-search">{t("Add a medicine (brand or active ingredient)", "أضف دواء (الاسم التجاري أو المادة الفعالة)")}</label>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="ix-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("e.g. Panadol, Concor, warfarin", "مثال: بنادول، كونكور، وارفارين")}
              className="ps-9"
              autoComplete="off"
            />
          </div>
          {query.trim().length >= 2 ? (
            <ul className="divide-y rounded-md border">
              {suggestions.map((s) => (
                <li key={s.id}>
                  <button type="button" className="flex w-full items-start justify-between gap-2 p-2 text-start hover:bg-slate-50" onClick={() => add(medicineItem(s.id, s.label, s.scientific))}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{s.label}</span>
                      {s.sub ? <span className="block truncate text-xs text-muted-foreground" dir="ltr">{s.sub}</span> : null}
                    </span>
                    <Plus className="mt-1 h-4 w-4 shrink-0" />
                  </button>
                </li>
              ))}
              <li>
                <button type="button" className="flex w-full items-center justify-between gap-2 p-2 text-start text-sm hover:bg-slate-50" onClick={() => add(medicineItem(`ing:${query.trim().toLowerCase()}`, query.trim(), query.trim()))}>
                  <span>{t("Add as active ingredient: ", "أضف كمادة فعالة: ")}<b dir="ltr">{query.trim()}</b></span>
                  {searching ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                </button>
              </li>
            </ul>
          ) : null}

          {GROUPS.map((g) => (
            <div key={g.id} className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">{t(g.en, g.ar)}</p>
              <div className="flex flex-wrap gap-2">
                {NON_DRUG_VOCAB.filter((v) => g.types.includes(v.type)).map((v) => {
                  const id = `${v.type}:${v.key}`;
                  const on = items.some((i) => i.id === id);
                  return (
                    <Button
                      key={id}
                      type="button"
                      size="sm"
                      variant={on ? "default" : "outline"}
                      className="h-auto min-h-8 whitespace-normal py-1 text-start"
                      aria-pressed={on}
                      onClick={() => (on ? remove(id) : add({ id, label: vocabLabel(v), type: v.type, keys: [v.key] }))}
                    >
                      {vocabLabel(v)}
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {items.length > 0 ? (
        <section aria-label={t("Your list", "قائمتك")} className="flex flex-wrap gap-2">
          {items.map((i) => (
            <span key={i.id} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-white px-3 py-1 text-sm">
              <span className="truncate">{i.label}</span>
              <button type="button" aria-label={t(`Remove ${i.label}`, `إزالة ${i.label}`)} onClick={() => remove(i.id)} className="rounded-full p-0.5 hover:bg-slate-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </section>
      ) : null}

      {loaded === undefined ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" /> {t("Loading interaction data…", "جارٍ تحميل بيانات التفاعلات…")}</p>
      ) : loaded === null ? (
        <NotPublishedNotice />
      ) : null}

      {result.duplicates.length > 0 ? (
        <Card className="border-amber-300">
          <CardContent className="space-y-1 p-3 text-sm">
            <p className="font-semibold">{t("Same active ingredient in more than one item", "نفس المادة الفعالة في أكثر من منتج")}</p>
            {result.duplicates.map((d) => (
              <p key={d.key}>
                <b dir="ltr">{d.key.replace(/_/g, " ")}</b>: {d.itemIds.map(labelOf).join("، ")}
              </p>
            ))}
            <p className="text-muted-foreground">{t("Taking two products with the same ingredient can add up. Ask your pharmacist.", "تناول منتجين بنفس المادة الفعالة قد يضاعف الكمية. اسأل الصيدلي.")}</p>
          </CardContent>
        </Card>
      ) : null}

      {loaded ? (
        <section className="space-y-4" aria-live="polite">
          {SEVERITY_ORDER.map((sev) =>
            result.bySeverity[sev].length ? (
              <div key={sev} className="space-y-2">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <span className={`inline-block h-3 w-3 rounded-full ${SEVERITY_CLASS[sev].split(" ")[0]}`} />
                  {severityLabel(sev, t)} ({result.bySeverity[sev].length})
                </h2>
                {result.bySeverity[sev].map((h) => (
                  <InteractionRecordCard key={`${h.record.id}|${h.itemA}|${h.itemB}`} record={h.record} title={`${labelOf(h.itemA)} ↔ ${labelOf(h.itemB)}`} />
                ))}
              </div>
            ) : null,
          )}

          {result.uncovered.length > 0 && items.length >= 2 ? (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              {t("Not yet in our interaction sources: ", "غير موجود بعد في مصادر التفاعلات لدينا: ")}
              {result.uncovered.map(labelOf).join("، ")}.{" "}
              {t("We can't say anything about these — ask your pharmacist.", "لا يمكننا قول شيء عنها — اسأل الصيدلي.")}
            </p>
          ) : null}

          {result.noKnownInteraction ? (
            <Card>
              <CardContent className="space-y-1 p-3 text-sm">
                <p className="flex items-center gap-2 font-semibold"><CircleCheck className="h-4 w-4 text-slate-600" />{t("No known interaction found in our sources", "لم نجد تفاعلًا معروفًا في مصادرنا")}</p>
                <p className="text-muted-foreground">{t("This does not mean the combination is safe. Our sources do not list every interaction — confirm with your pharmacist.", "هذا لا يعني أن الجمع آمن. مصادرنا لا تذكر كل التفاعلات — تأكد من الصيدلي.")}</p>
              </CardContent>
            </Card>
          ) : null}

          {items.length < 2 ? (
            <p className="text-sm text-muted-foreground">{t("Add at least two items to check.", "أضف عنصرين على الأقل للفحص.")}</p>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
