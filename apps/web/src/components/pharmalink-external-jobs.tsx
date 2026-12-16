/**
 * Vacancies that employers publish on their own careers pages.
 *
 * The board reads a static feed built by `scripts/jobs-ingest` (its `sources.json` holds the source list,
 * the robots.txt verdict for each one and the rules the ingest follows). Every card here carries a short
 * excerpt and a link to the employer's own page: MedS Hub never copies a posting and never holds applicant
 * data from anyone else's system. Beside each listing is the claim line - the employer can run the same
 * vacancy here and see the people who apply to it.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";

export type ExternalJob = {
  id: string;
  source_id: string;
  employer: string;
  employer_ar?: string | null;
  title: string;
  location?: string | null;
  employment_type?: string | null;
  experience?: string | null;
  posted_at?: string | null;
  excerpt: string;
  category?: "pharmacy" | "pharmacy_adjacent" | "other";
  url: string;
  first_seen?: string;
};

type ExternalFeed = {
  generated_at?: string;
  counts?: { listings?: number; employers?: number };
  jobs?: ExternalJob[];
};

const FEED_URL = "/data/jobs-external.json";

export function ExternalJobsSection() {
  const { t } = useLanguage();
  const [feed, setFeed] = useState<ExternalFeed | null>(null);
  const [pharmacyOnly, setPharmacyOnly] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(FEED_URL, { credentials: "omit" })
      .then(response => (response.ok ? response.json() : null))
      .then((data: ExternalFeed | null) => { if (live) setFeed(data); })
      .catch(() => { if (live) setFeed(null); });
    return () => { live = false; };
  }, []);

  const jobs = feed?.jobs ?? [];
  if (!jobs.length) return null;

  const inPharmacy = (job: ExternalJob) => job.category !== "other";
  const pharmacyCount = jobs.filter(inPharmacy).length;
  const shown = pharmacyOnly ? jobs.filter(inPharmacy) : jobs;

  return (
    <section className="space-y-3 border-t pt-6">
      <div>
        <h2 className="text-lg font-semibold">{t("From employers' own careers pages", "من صفحات التوظيف الرسمية للشركات")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Vacancies these companies published on their own sites. Each one opens the employer's page, where the full posting and the application live.",
            "وظائف منشورة على مواقع الشركات نفسها. كل وظيفة بتفتح صفحة الشركة اللي فيها التفاصيل والتقديم.",
          )}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={pharmacyOnly ? "outline" : "secondary"} onClick={() => setPharmacyOnly(false)}>
          {t(`All (${jobs.length})`, `الكل (${jobs.length})`)}
        </Button>
        <Button size="sm" variant={pharmacyOnly ? "secondary" : "outline"} onClick={() => setPharmacyOnly(true)}>
          {t(`Pharmacy roles (${pharmacyCount})`, `وظائف صيدلة (${pharmacyCount})`)}
        </Button>
      </div>

      <div className="space-y-3">
        {shown.map(job => (
          <Card key={job.id}>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">
                  <Link href={`/jobs/opening/${jobSlug(job)}.html`} className="hover:underline">
                    {job.title}
                  </Link>
                </CardTitle>
                <Badge variant="secondary">{job.employer}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {job.location ? <span>{job.location}</span> : null}
                {job.employment_type ? <span>{job.employment_type}</span> : null}
                {job.posted_at ? <span>{t(`Posted ${job.posted_at}`, `نُشرت ${job.posted_at}`)}</span> : null}
              </div>
              <p className="text-sm text-muted-foreground">{job.excerpt}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button asChild size="sm" variant="outline">
                  <a href={job.url} target="_blank" rel="noopener noreferrer nofollow">
                    {t("Open it on the employer's site", "افتحها على موقع الشركة")}
                  </a>
                </Button>
                <Link href="/jobs/employer" className="text-xs text-muted-foreground underline underline-offset-4">
                  {t("Is this your vacancy? Run it here", "هل دي وظيفتك؟ اعرضها هنا")}
                </Link>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {t(`Source: ${job.employer}`, `المصدر: ${job.employer}`)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="border-dashed">
        <CardContent className="space-y-2 pt-6">
          <p className="text-sm font-medium">
            {t("These are your vacancies, on your own site.", "الوظايف دي منشورة على موقعكم انتو.")}
          </p>
          <p className="text-sm text-muted-foreground">
            {t(
              "Create a company account on MedS Hub and post the same vacancy here: applicants arrive with a name and a way to reply, and posting costs nothing.",
              "اعمل حساب شركة على ميدس هب وانشر نفس الوظيفة هنا: المتقدم بيوصلك باسمه وطريقة ترد عليه، والنشر مجاني.",
            )}
          </p>
          <Button asChild size="sm">
            <Link href="/jobs/employer">{t("Create a company account", "اعمل حساب شركة")}</Link>
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}

/** Same shape as the static page the SEO step writes, so a shared link and the in-app link agree. */
export function jobSlug(job: Pick<ExternalJob, "title" | "url">): string {
  let hash = 2166136261;
  for (const character of job.url) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36).slice(0, 6);
  const base = job.title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "vacancy"}-${suffix}`;
}

export default ExternalJobsSection;
