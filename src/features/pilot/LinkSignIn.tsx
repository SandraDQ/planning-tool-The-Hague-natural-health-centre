"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ButtonLink, Notice } from "@/design-system";
import { pilotLinkSignInAction } from "./actions";

/** Reads the token from the address after "#" and signs in with it. */
export function LinkSignIn({ locale }: { locale: "nl" | "en" }) {
  const t = useTranslations("auth.pilot");
  const [state, setState] = useState<"busy" | "invalid" | "missing">("busy");

  useEffect(() => {
    const token = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    // Take the token out of the address bar and history right away.
    window.history.replaceState(null, "", window.location.pathname);
    if (!token) {
      setState("missing");
      return;
    }
    pilotLinkSignInAction(token, locale).then((to) => {
      if (to) window.location.assign(to);
      else setState("invalid");
    }, () => setState("invalid"));
  }, [locale]);

  if (state === "busy") return <p role="status" className="text-center text-lg">{t("linkBusy")}</p>;
  return (
    <div className="mx-auto max-w-reading">
      <Notice tone="warning" role="alert" title={state === "missing" ? t("linkMissing") : t("linkInvalid")} />
      <ButtonLink href="/login" variant="secondary" className="mt-6">
        {t("title")}
      </ButtonLink>
    </div>
  );
}
