"use server";

import { getStore, isPilotMode } from "@/lib/server/data";
import { loginLinkToken } from "@/lib/server/pilot/accounts";
import { homeFor, requireRole, signInPilotLink } from "@/lib/server/session";
import { getLocale } from "next-intl/server";
import type { Id } from "@/lib/domain/types";
import { revalidatePath } from "next/cache";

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
