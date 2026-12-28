import { getLocale, getTranslations, setRequestLocale } from "next-intl/server";
import { siteContact } from "@/design-system";
import type { Locale } from "@/lib/domain/types";
import { getStore } from "@/lib/server/data";
import { requireRole } from "@/lib/server/session";
import { SetupNext } from "@/features/onboarding/SetupNext";
import { DashboardPage } from "@/features/dashboard/components/Page";
import { SettingsHeader } from "@/features/dashboard/therapist/SettingsHeader";
import { TherapiesPicker } from "@/features/onboarding/TherapiesPicker";

/** The therapist chooses their own therapies (D53), first thing in setup. */
export default async function TherapistTherapiesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("therapist", locale);
  const [t, loc] = await Promise.all([
    getTranslations("onboarding.therapies"),
    getLocale(),
  ]);
  const store = getStore();
  const [me, services, active] = await Promise.all([
    store.therapist.getMe(session),
    store.therapist.listMyServices(session),
    store.public.listTherapies(),
  ]);
  // Active therapies only. One the centre has hidden since stays in `chosen` and is kept on save.
  const therapies = [...active].sort((a, b) =>
    a.name[loc as Locale].localeCompare(b.name[loc as Locale], loc),
  );
  const inUse: Record<string, string> = {};
  for (const s of services)
    if (!s.archived && !inUse[s.therapyId])
      inUse[s.therapyId] = s.name[loc as Locale];

  return (
    <DashboardPage narrow>
      <SettingsHeader title={t("title")} description={t("lead")} />
      <TherapiesPicker
        therapies={therapies}
        chosen={me.therapyIds}
        inUse={inUse}
      />
      <p className="mt-6 text-lg">
        {t.rich("missing", {
          phone: () => (
            <a
              href={siteContact.phoneHref}
              className="font-bold text-accent underline underline-offset-4"
            >
              {siteContact.phone}
            </a>
          ),
          email: () => (
            <a
              href={`mailto:${siteContact.email}`}
              className="font-bold text-accent underline underline-offset-4"
            >
              {siteContact.email}
            </a>
          ),
        })}
      </p>
      <SetupNext session={session} current="therapies" />
    </DashboardPage>
  );
}
