/**
 * One vacancy that an employer published on its own careers page.
 *
 * The board's cards and the sitemap point here: `/jobs/opening/<slug>`. The page reads the same static
 * feed the board reads, so a shared link opens the vacancy with the employer named, a short excerpt, a
 * link to the employer's own page, and the claim line. It sets the title, the description and a
 * JobPosting block for crawlers and for link previews.
 *
 * The host rewrites extension-less paths to the app shell, so this has to be an app route: a static
 * page at a pretty URL cannot be served from here without a hosting rule change.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { jobSlug, type ExternalJob } from "@/components/pharmalink-external-jobs";

type Feed = { jobs?: ExternalJob[] };

export default function JobsOpeningPage() {
  const { t } = useLanguage();
  const params = useParams<{ slug?: string }>();
  const slug = params.slug ?? "";
  const [feed, setFeed] = useState<Feed | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/data/jobs-external.json", { credentials: "omit" })
      .then(response => (response.ok ? response.json() : null))
      .then((data: Feed | null) => { if (live) setFeed(data); })
      .catch(() => { if (live) setFeed(null); });
    return () => { live = false; };
  }, []);

  const job = (feed?.jobs ?? []).find(candidate => jobSlug(candidate) === slug) ?? null;

  useEffect(() => {
    if (!job) return;
    const previousTitle = document.title;
    document.title = `${job.title} — ${job.employer} | MedS Hub Jobs`;

    const firstLine = job.excerpt.split(/\r?\n/, 1)[0]?.trim() || job.title;
    const description = firstLine.slice(0, 300);
    const existingMeta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const previousDescription = existingMeta?.getAttribute("content") ?? null;
    const meta = existingMeta ?? document.createElement("meta");
    if (!existingMeta) {
      meta.setAttribute("name", "description");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", description);

    const existingCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousCanonical = existingCanonical?.getAttribute("href") ?? null;
    const canonical = existingCanonical ?? document.createElement("link");
    if (!existingCanonical) {
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    canonical.setAttribute("href", `${window.location.origin}${window.location.pathname}`);
    const structured = document.createElement("script");
    structured.type = "application/ld+json";
    structured.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: job.title,
      ...(job.posted_at ? { datePosted: job.posted_at } : {}),
      ...(job.employment_type ? { employmentType: job.employment_type } : {}),
      hiringOrganization: { "@type": "Organization", name: job.employer },
      description: job.excerpt,
      url: job.url,
      directApply: false,
    });
    document.head.appendChild(structured);
    return () => {
      document.title = previousTitle;
      if (existingMeta) {
        if (previousDescription === null) meta.removeAttribute("content");
        else meta.setAttribute("content", previousDescription);
      } else meta.remove();
      if (existingCanonical) {
        if (previousCanonical === null) canonical.removeAttribute("href");
        else canonical.setAttribute("href", previousCanonical);
      } else canonical.remove();
      structured.remove();
    };
  }, [job]);

  if (!feed) {
    return <div className="mx-auto w-full max-w-3xl px-4 py-10 text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</div>;
  }

  if (!job) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-10">
        <Card>
          <CardHeader><CardTitle className="text-base">{t("This vacancy is no longer listed", "الوظيفة دي مش موجودة")}</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>{t("It may have been filled or taken down by the employer.", "ممكن تكون اتشغلت أو الشركة شالتها.")}</p>
            <Button asChild size="sm" variant="outline"><Link href="/jobs">{t("See every open vacancy", "شوف كل الوظائف")}</Link></Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-10">
      <p className="text-xs text-muted-foreground">
        {t("Vacancy from", "وظيفة من")} <span className="font-medium">{job.employer}</span>
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{job.title}</h1>
        <Badge variant="secondary">{job.employer}</Badge>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
        {job.location ? <span>{job.location}</span> : null}
        {job.employment_type ? <span>{job.employment_type}</span> : null}
        {job.posted_at ? <span>{t(`Posted ${job.posted_at}`, `نُشرت ${job.posted_at}`)}</span> : null}
      </div>
      <p className="whitespace-pre-wrap text-sm">{job.excerpt}</p>
      <p className="text-sm text-muted-foreground">
        {t("This is a short excerpt. The full posting and the application are on the employer's own page.",
           "ده مختصر من الإعلان. النص الكامل والتقديم على صفحة الشركة نفسها.")}
      </p>
      <Button asChild>
        <a href={job.url} target="_blank" rel="noopener noreferrer nofollow">
          {t("Open it on the employer's site", "افتحها على موقع الشركة")}
        </a>
      </Button>

      <Card className="border-dashed">
        <CardContent className="space-y-2 pt-6">
          <p className="text-sm font-medium">
            {t("Is this your vacancy?", "هل دي وظيفتك؟")}
          </p>
          <p className="text-sm text-muted-foreground">
            {t(
              "Run it here as well: create a company account, post the same vacancy, and applicants arrive with a name and a way to reply. Posting costs nothing.",
              "اعرضها هنا كمان: اعمل حساب شركة وانشر نفس الوظيفة، والمتقدم بيوصلك باسمه وطريقة ترد عليه. النشر مجاني.",
            )}
          </p>
          <Button asChild size="sm"><Link href="/jobs/employer">{t("Create a company account", "اعمل حساب شركة")}</Link></Button>
        </CardContent>
      </Card>

      <p className="text-sm">
        <Link href="/jobs" className="underline underline-offset-4">{t("Every open vacancy on MedS Hub", "كل الوظائف على ميدس هب")}</Link>
      </p>
    </div>
  );
}
