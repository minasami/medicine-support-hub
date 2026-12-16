/**
 * /jobs/employers — the page an employer lands on cold, from a WhatsApp message or an email.
 *
 * It has one job: in the first screen, say what this is, what it costs, what the employer gets, and give
 * one button. No sign-in to read it. No photography, no testimonials, no numbers we cannot back.
 *
 * The button goes to the employer desk (/jobs/employer), which is where a company account is created.
 */
import { Link } from "wouter";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { EMPLOYER_PAGE_AR, EMPLOYER_PAGE_EN } from "@/lib/jobs/employer-page-content";

export default function JobsEmployersPublicPage() {
  const { language } = useLanguage();
  // The copy lives in one module, shared with the static page the SEO step writes for link previews.
  const copy = language === "ar" ? EMPLOYER_PAGE_AR : EMPLOYER_PAGE_EN;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:py-12">
      {/* What it is, what it costs, what to do: all of it above the fold on a phone. */}
      <header className="space-y-4">
        <Badge variant="secondary">{copy.badge}</Badge>
        <h1 className="text-2xl font-semibold leading-snug sm:text-3xl">
          {copy.h1}
        </h1>
        <p className="text-base text-muted-foreground">
          {copy.intro}
        </p>
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href="/jobs/employer">{copy.ctaLabel}</Link>
        </Button>
      </header>

      {/* 1. What it costs */}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{copy.costHeading}</h2>
        <p className="text-sm text-muted-foreground">
          {copy.costBody}
        </p>
      </section>

      {/* 2. What you get */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{copy.getHeading}</h2>
        <ul className="space-y-2 text-sm">
          {[
            t(
              "You post the role yourself, in a couple of minutes, and it appears on the board.",
              "تنشر الوظيفة بنفسك في دقيقتين، وتظهر على اللوحة.",
            ),
            t(
              "Every applicant arrives with a name and a way to reply: a phone number or an email you can answer.",
              "كل متقدم بيوصلك باسمه وطريقة ترد عليه: رقم تليفون أو إيميل تقدر تجاوبه.",
            ),
            t(
              "All of them in one place, instead of scattered across WhatsApp messages and CVs in your inbox.",
              "كلهم في مكان واحد، بدل ما يكونوا متفرقين بين رسايل واتساب وسير ذاتية في الإيميل.",
            ),
          ].map(line => (
            <li key={line} className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* 3. What an applicant looks like. Clearly labelled as a sample. */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{copy.sampleHeading}</h2>
        <Card className="border-dashed">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">{copy.sampleTitle}</CardTitle>
              <Badge variant="outline">{copy.sampleLabel}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {copy.sampleLines.map(line => (
              <p key={line} className="text-muted-foreground">{line}</p>
            ))}
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">
          {copy.sampleNote}
        </p>
      </section>

      {/* 4. What to do now */}
      <section className="space-y-3 rounded-lg border bg-muted/40 p-4 sm:p-6">
        <h2 className="text-lg font-semibold">{copy.ctaLabel}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Create a company account, post the role, and the applications come to you. If your company is new here, the first posting is checked before it goes public.",
            "اعمل حساب شركة، انشر الوظيفة، والطلبات توصلك. ولو الشركة جديدة هنا، أول وظيفة بتتراجع قبل ما تنشر.",
          )}
        </p>
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href="/jobs/employer">{copy.ctaLabel}</Link>
        </Button>
        <p className="text-xs text-muted-foreground">
          <Link href="/jobs" className="underline underline-offset-4">
            {copy.boardLinkLabel}
          </Link>
        </p>
      </section>
    </div>
  );
}
