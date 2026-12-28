import { getTranslations, setRequestLocale } from "next-intl/server";
import { getStore } from "@/lib/server/data";
import { requireRole } from "@/lib/server/session";
import { SetupNext } from "@/features/onboarding/SetupNext";
import { DashboardPage } from "@/features/dashboard/components/Page";
import { SettingsHeader } from "@/features/dashboard/therapist/SettingsHeader";
import { BankAccountForm } from "@/features/onboarding/BankAccountForm";

/** The therapist's bank account (D61), a setup step. Only the masked IBAN is ever sent to the page. */
export default async function TherapistBankPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("therapist", locale);
  const t = await getTranslations("onboarding.bank");
  const store = getStore().therapist;
  const [me, payout] = await Promise.all([
    store.getMe(session),
    store.getMyPayout(session),
  ]);
  return (
    <DashboardPage narrow>
      <SettingsHeader title={t("title")} description={t("lead")} />
      <BankAccountForm
        current={payout}
        defaultHolder={me.displayName.replace(/^Demo\s*[–-]\s*/, "")}
      />
      <SetupNext session={session} current="bank" />
    </DashboardPage>
  );
}
