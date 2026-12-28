import { getTranslations } from "next-intl/server";
import { Button, ButtonLink, Card, DemoBanner, DisplayHeading, Icons, Logo, Notice, SiteSection, TextField, siteContact } from "@/design-system";
import { pilotAdminSignInAction, signOutAction } from "@/lib/server/auth-actions";
import type { Session } from "@/lib/domain/types";
import { homeFor } from "@/lib/server/session";

/** Pilot sign-in page (D60): therapists use their personal link; the owner a password. */
export async function PilotLogin({ locale, session, error }: { locale: "nl" | "en"; session: Session | null; error?: string }) {
  const t = await getTranslations("auth.pilot");
  const tl = await getTranslations("auth.login");
  return (
    <>
      <DemoBanner pilot />
      <SiteSection width="content" aria-labelledby="page-title" innerClassName="py-12 sm:py-16">
        <div className="flex flex-col items-center text-center">
          <Logo variant="mark" height={64} decorative />
          <DisplayHeading as="h1" id="page-title" className="mt-6">
            {t("title")}
          </DisplayHeading>
          <p className="mt-3 font-heading text-lg font-light text-accent-strong">{t("lead")}</p>
        </div>

        {error && (
          <Notice tone="warning" role="alert" className="mx-auto mt-8 max-w-reading" title={error === "password" ? t("wrongPassword") : t("linkInvalid")} />
        )}

        {session && (
          <Card className="mx-auto mt-8 max-w-reading text-center">
            <p className="text-lg">{tl("signedInAs", { name: session.displayName })}</p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-center">
              <ButtonLink href={homeFor(session.role)}>{tl("toDashboard")}</ButtonLink>
              <form action={signOutAction}>
                <input type="hidden" name="locale" value={locale} />
                <Button type="submit" variant="secondary" fullWidth leadingIcon={<Icons.LogOut aria-hidden="true" />}>
                  {tl("signOut")}
                </Button>
              </form>
            </div>
          </Card>
        )}

        <Card className="mx-auto mt-8 max-w-reading">
          <h2 className="text-xl">{t("therapistTitle")}</h2>
          <p className="mt-2 text-lg">{t("therapistText")}</p>
          <p className="mt-4 text-base text-fg-muted">
            {t("help")} {siteContact.phone} · {siteContact.email}
          </p>
        </Card>

        <Card className="mx-auto mt-6 max-w-reading">
          <h2 className="text-xl">{t("adminTitle")}</h2>
          <form action={pilotAdminSignInAction} className="mt-4 flex flex-col gap-4">
            <input type="hidden" name="locale" value={locale} />
            <TextField label={t("password")} name="password" type="password" autoComplete="current-password" required />
            <Button type="submit">{t("signIn")}</Button>
          </form>
        </Card>
      </SiteSection>
    </>
  );
}
