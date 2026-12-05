import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";

/**
 * A door that exists in navigation but is not built yet says so. A 404 reachable from a menu reads as a broken
 * product; a sentence reads as a schedule.
 */
export default function NotOpenYet({
  titleEn,
  titleAr,
  bodyEn,
  bodyAr,
  backHref = "/pharmacy",
  backEn = "Back to the pharmacy centre",
  backAr = "العودة إلى مركز الصيدلية",
}: {
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  backHref?: string;
  backEn?: string;
  backAr?: string;
}) {
  const { t } = useLanguage();
  return (
    <div className="container mx-auto max-w-2xl px-4 py-16 text-center">
      <h1 className="text-2xl font-extrabold tracking-tight">{t(titleEn, titleAr)}</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{t(bodyEn, bodyAr)}</p>
      <div className="mt-6 flex justify-center gap-3">
        <Link href={backHref}>
          <Button variant="outline">{t(backEn, backAr)}</Button>
        </Link>
        <Link href="/">
          <Button className="bg-emerald-600 hover:bg-emerald-700 text-white">{t("Home", "الرئيسية")}</Button>
        </Link>
      </div>
    </div>
  );
}
