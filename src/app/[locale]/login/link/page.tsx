import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { SiteSection } from "@/design-system";
import { SiteShell } from "../../(site)/_components/SiteShell";
import { asLocale } from "../../(site)/_lib/metadata";
import { LinkSignIn } from "@/features/pilot/LinkSignIn";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Pilot sign-in link (D60): /nl/login/link#<token>. The token sits after "#", so it never
 * reaches the server logs or link previews; the page sends it with a POST (server action).
 */
export default async function LoginLinkPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = asLocale((await params).locale);
  setRequestLocale(locale);
  return (
    <SiteShell>
      <SiteSection width="content" innerClassName="py-16">
        <LinkSignIn locale={locale} />
      </SiteSection>
    </SiteShell>
  );
}
