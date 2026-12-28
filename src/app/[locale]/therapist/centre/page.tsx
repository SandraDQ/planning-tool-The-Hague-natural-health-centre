import { getTranslations, setRequestLocale } from "next-intl/server";
import { getStore } from "@/lib/server/data";
import { requireRole } from "@/lib/server/session";
import {
  DashboardPage,
  PageHeading,
} from "@/features/dashboard/components/Page";
import { WhoIsWhere } from "@/features/onboarding/WhoIsWhere";
import {
  mondayOf,
  parseDayParam,
  todayLocal,
  weekDays,
  weekRange,
} from "@/features/dashboard/time";

/** "Who is where" (D50): which colleague uses which room on a day. Names and times only. */
export default async function TherapistCentrePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ day?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("therapist", locale);
  const t = await getTranslations("onboarding.centre");
  const today = todayLocal();
  const day = parseDayParam((await searchParams).day) ?? today;
  const monday = mondayOf(day);
  const store = getStore();
  const [view, templates, therapies] = await Promise.all([
    store.therapist.whoIsWhere(session, weekRange(monday)),
    store.therapist.listBlockTemplates(session),
    store.public.listTherapies(),
  ]);
  return (
    <DashboardPage>
      <PageHeading title={t("title")} description={t("lead")} />
      <WhoIsWhere
        view={view}
        templates={templates
          .filter((x) => x.active)
          .sort((a, b) => a.startTime.localeCompare(b.startTime))}
        therapies={therapies}
        day={day}
        today={today}
        days={weekDays(monday)}
      />
    </DashboardPage>
  );
}
