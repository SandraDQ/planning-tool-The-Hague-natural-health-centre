import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DemoBanner, DisplayHeading, Notice, SiteSection } from "@/design-system";
import { cleanPage } from "@/lib/feedback/feedback";
import { isDemoMode, isPilotMode } from "@/lib/server/data";
import { feedbackIsKept } from "@/lib/server/feedback";
import { FeedbackForm } from "@/features/feedback/FeedbackForm";
import { SiteShell } from "../(site)/_components/SiteShell";
import { asLocale, pageMetadata } from "../(site)/_lib/metadata";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ from?: string }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = asLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "feedback.page" });
  return pageMetadata({ locale, path: "/feedback", title: t("metaTitle"), description: t("lead"), noindex: true });
}

/** Feedback about the website and portal (D56). Open to everyone, signed in or not. */
export default async function FeedbackPage({ params, searchParams }: Props) {
  const locale = asLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations("feedback.page");
  // Where they came from (the Help card passes it), so we know which screen it is about.
  const from = cleanPage((await searchParams).from);
  const backHref = from && from !== "/feedback" ? from : "/";

  return (
    <SiteShell>
      {isDemoMode() && <DemoBanner pilot={isPilotMode()} />}
      <SiteSection width="content" aria-labelledby="page-title" innerClassName="py-10 sm:py-14">
        <div className="mx-auto max-w-reading">
          <DisplayHeading as="h1" id="page-title">
            {t("title")}
          </DisplayHeading>
          <p className="mt-4 text-lg text-fg">{t("lead")}</p>
          {!feedbackIsKept() && (
            <Notice tone="warning" title={t("notKeptTitle")} className="mt-6">
              {t("notKeptText")}
            </Notice>
          )}
          <div className="mt-8">
            <FeedbackForm from={from} backHref={backHref} />
          </div>
        </div>
      </SiteSection>
    </SiteShell>
  );
}
