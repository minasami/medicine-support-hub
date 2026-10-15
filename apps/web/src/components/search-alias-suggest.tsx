import { useState } from "react";
import { Lightbulb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { searchAliasesEnabled } from "@/lib/search-aliases/flags";
import { suggestAlias, type SuggestResult } from "@/lib/search-aliases/api";

type Item = { canonical_id: number; name_en?: string | null; name_ar?: string | null };

/**
 * "Didn't find it? Tell us which product you meant" — shown under poor results when the flag is on.
 * The suggestion goes to the pharmacist moderation queue; it never changes search directly.
 */
export function SearchAliasSuggest({ query, items }: { query: string; items: Item[] }) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SuggestResult | null>(null);
  if (!searchAliasesEnabled() || !query.trim()) return null;
  const choices = items.slice(0, 6);
  const send = async (id: number) => setResult(await suggestAlias(query, id));
  return (
    <div className="mt-2 rounded-xl border border-dashed border-border/70 p-2 text-xs">
      {result === "sent" ? (
        <p>{t("Thanks! A pharmacist will review your suggestion.", "شكرًا! سيراجع صيدلي اقتراحك.")}</p>
      ) : result === "rate_limited" ? (
        <p>{t("You've sent enough suggestions for today.", "لقد أرسلت ما يكفي من الاقتراحات اليوم.")}</p>
      ) : !open ? (
        <button type="button" className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400" onClick={() => setOpen(true)}>
          <Lightbulb className="h-3.5 w-3.5" />
          {t("Not what you meant? Suggest the right product", "ليس ما تقصده؟ اقترح المنتج الصحيح")}
        </button>
      ) : (
        <div className="space-y-1">
          <p className="text-muted-foreground">
            {t("Which product should", "أي منتج يجب أن يظهر عند البحث عن")} <bdi className="font-semibold">“{query}”</bdi> {t("find?", "؟")}
          </p>
          <div className="flex flex-wrap gap-1">
            {choices.map(c => (
              <Button key={c.canonical_id} size="sm" variant="outline" onClick={() => void send(c.canonical_id)}>
                <bdi>{(language === "ar" ? c.name_ar : c.name_en) || c.name_en || c.name_ar}</bdi>
              </Button>
            ))}
          </div>
          {result === "invalid" ? <p className="text-destructive">{t("This search can't be suggested.", "لا يمكن اقتراح هذا البحث.")}</p> : null}
          <p className="text-muted-foreground">{t("No personal data is sent.", "لا يتم إرسال أي بيانات شخصية.")}</p>
        </div>
      )}
    </div>
  );
}
