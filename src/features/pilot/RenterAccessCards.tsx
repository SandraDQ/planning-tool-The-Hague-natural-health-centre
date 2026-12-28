import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { Button, Card } from "@/design-system";
import { CopyLink } from "@/features/calendar-feed/CopyLink";
import { getStore, isPilotMode } from "@/lib/server/data";
import { formatIban } from "@/lib/iban";
import type { Id, Session } from "@/lib/domain/types";
import { readPilotState } from "@/lib/server/pilot/runtime";
import { loginLinkPath, newLoginLinkAction } from "./actions";
import { EmailLinkButton } from "./EmailLinkButton";

/** Pilot (D60/D61), admin renter page: the therapist's sign-in link and bank account. */
export async function RenterAccessCards({ session, therapistId, locale }: { session: Session; therapistId: Id; locale: "nl" | "en" }) {
  if (!isPilotMode()) return null;
  const t = await getTranslations("admin.renter.pilot");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const path = await loginLinkPath(therapistId, locale);
  const payout = await getStore().admin.getTherapistPayout(session, therapistId);
  const makeNew = newLoginLinkAction.bind(null, therapistId);
  const email = await readPilotState((s) => s.therapistLoginEmails[therapistId] ?? null);

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card as="section" aria-labelledby="login-link-title">
        <h2 id="login-link-title" className="text-xl">
          {t("title")}
        </h2>
        <p className="mt-2 text-lg">{t("text")}</p>
        <div className="mt-4">
          <CopyLink url={`${proto}://${host}${path}`} label={t("label")} copyLabel={t("copy")} copiedLabel={t("copied")} />
        </div>
        {email && (
          <div className="mt-4">
            <EmailLinkButton
              therapistId={therapistId}
              label={t("emailButton", { email })}
              results={{ sent: t("emailSent", { email }), not_sent: t("emailNotSent"), failed: t("emailFailed"), no_address: t("emailFailed") }}
            />
          </div>
        )}
        <h3 className="mt-6 text-base font-bold">{t("newTitle")}</h3>
        <p className="mt-1 text-base text-fg-muted">{t("newText")}</p>
        <form action={makeNew} className="mt-3">
          <Button type="submit" variant="secondary">
            {t("newButton")}
          </Button>
        </form>
      </Card>
      <Card as="section" aria-labelledby="bank-title">
        <h2 id="bank-title" className="text-xl">
          {t("bankTitle")}
        </h2>
        {payout ? (
          <dl className="mt-3 text-lg">
            <dt className="text-base text-fg-muted">IBAN</dt>
            <dd className="font-mono">{formatIban(payout.iban)}</dd>
            <dt className="mt-2 text-base text-fg-muted">{t("bankHolder")}</dt>
            <dd>{payout.accountHolder}</dd>
          </dl>
        ) : (
          <p className="mt-2 text-lg text-fg-muted">{t("bankNone")}</p>
        )}
      </Card>
    </div>
  );
}
