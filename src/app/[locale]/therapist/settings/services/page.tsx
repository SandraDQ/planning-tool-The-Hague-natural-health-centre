import { getTranslations, setRequestLocale } from "next-intl/server";
import { ButtonLink, Notice } from "@/design-system";
import { getStore } from "@/lib/server/data";
import { requireRole } from "@/lib/server/session";
import { SetupNext } from "@/features/onboarding/SetupNext";
import { DashboardPage } from "@/features/dashboard/components/Page";
import { SettingsHeader } from "@/features/dashboard/therapist/SettingsHeader";
import { ServicesManager } from "@/features/dashboard/therapist/ServicesManager";

export default async function TherapistServicesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("therapist", locale);
  const t = await getTranslations("therapist.services");
  const tn = await getTranslations("onboarding.servicesNeedTherapies");
  const store = getStore();
  const [me, services, sessionTypes, therapies] = await Promise.all([
    store.therapist.getMe(session),
    store.therapist.listMyServices(session),
    store.therapist.listMySessionTypes(session),
    store.public.listTherapies(),
  ]);
  const mine = therapies.filter((x) => me.therapyIds.includes(x.id) || services.some((s) => s.therapyId === x.id));
  return (
    <DashboardPage narrow>
      <SettingsHeader title={t("title")} description={t("lead")} />
      {mine.length === 0 ? (
        // D53: each treatment belongs to one of the therapist's own therapies; choose those first.
        <Notice
          className="mt-6"
          title={tn("title")}
          action={
            <ButtonLink href="/therapist/settings/therapies" size="lg">
              {tn("button")}
            </ButtonLink>
          }
        >
          <span className="text-lg">{tn("text")}</span>
        </Notice>
      ) : (
        <ServicesManager services={services} sessionTypes={sessionTypes} therapies={mine} />
      )}
      <SetupNext session={session} current="services" />
    </DashboardPage>
  );
}
