"use server";

import { getStore, isPilotMode } from "@/lib/server/data";
import { loginLinkToken } from "@/lib/server/pilot/accounts";
import { homeFor, requireRole, signInPilotLink } from "@/lib/server/session";
import { getLocale } from "next-intl/server";
import type { Id } from "@/lib/domain/types";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { renderLoginLink } from "@/lib/email/login-link";
import { sendEmail } from "@/lib/email/send";
import { logSafeError } from "@/lib/server/errors";
import { readPilotState } from "@/lib/server/pilot/runtime";

export type EmailLinkResult = "sent" | "not_sent" | "failed" | "no_address";

/** Signs in with a personal link token. Returns where to go next, or null for a bad link. */
export async function pilotLinkSignInAction(token: string, locale: string): Promise<string | null> {
  if (typeof token !== "string" || token.length > 512) return null;
  const session = await signInPilotLink(token);
  if (!session) {
    await new Promise((r) => setTimeout(r, 500));
    return null;
  }
  return `/${locale === "en" ? "en" : "nl"}${homeFor(session.role)}`;
}

/** Admin: the current sign-in link path of a therapist ("/nl/login/link#…"). */
export async function loginLinkPath(therapistId: Id, locale: "nl" | "en"): Promise<string | null> {
  if (!isPilotMode()) return null;
  const session = await requireRole("admin", await getLocale());
  const version = await getStore().admin.loginLinkVersion(session, therapistId);
  return `/${locale}/login/link#${encodeURIComponent(loginLinkToken(therapistId, version))}`;
}

/** Admin: makes a new link; the old link and its sessions stop working. */
export async function newLoginLinkAction(therapistId: Id): Promise<void> {
  if (!isPilotMode()) return;
  const session = await requireRole("admin", await getLocale());
  await getStore().admin.newLoginLink(session, therapistId);
  revalidatePath("/[locale]/admin", "layout");
}

/** Admin (D64): e-mails a therapist their current sign-in link, to the address they were invited with. */
export async function emailLoginLinkAction(therapistId: Id): Promise<EmailLinkResult> {
  if (!isPilotMode() || typeof therapistId !== "string") return "failed";
  const locale = await getLocale();
  await requireRole("admin", locale);
  const path = await loginLinkPath(therapistId, locale === "en" ? "en" : "nl");
  const { therapist, to } = await readPilotState((s) => ({
    therapist: s.therapists.find((t) => t.id === therapistId) ?? null,
    to: s.therapistLoginEmails[therapistId] ?? null,
  }));
  if (!path || !therapist) return "failed";
  if (!to) return "no_address";
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const mail = renderLoginLink({ therapistName: therapist.displayName, url: `${proto}://${host}${path}` });
  try {
    const result = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text, kind: "login_link", locale: "nl" });
    return result.via === "outbox" ? "not_sent" : "sent";
  } catch (e) {
    logSafeError("[pilot] login link e-mail failed", e);
    return "failed";
  }
}
