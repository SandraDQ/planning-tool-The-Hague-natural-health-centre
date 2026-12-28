"use server";

// Server actions for the demo sign-in (D22). Dashboards can use signOutAction in a
// <form action={signOutAction}> with a hidden "locale" input.

import { redirect } from "@/i18n/navigation";
import { resetDemoStore } from "./demo";
import { isDemoMode, isPilotMode } from "./mode";
import { getSession, homeFor, signInDemo, signInPilotAdmin, signOut } from "./session";

const localeOf = (formData: FormData): "nl" | "en" => (formData.get("locale") === "en" ? "en" : "nl");

export async function signInAction(formData: FormData): Promise<void> {
  const locale = localeOf(formData);
  const accountId = String(formData.get("account") ?? "");
  const session = await signInDemo(accountId);
  if (!session) redirect({ href: { pathname: "/login", query: { error: "unknown" } }, locale });
  redirect({ href: homeFor(session!.role), locale });
}

/** Pilot (D60): owner password sign-in. A wrong password waits a moment and says so. */
export async function pilotAdminSignInAction(formData: FormData): Promise<void> {
  const locale = localeOf(formData);
  const session = await signInPilotAdmin(String(formData.get("password") ?? "").slice(0, 200));
  if (!session) {
    await new Promise((r) => setTimeout(r, 1000));
    redirect({ href: { pathname: "/login", query: { error: "password" } }, locale });
  }
  redirect({ href: homeFor(session!.role), locale });
}

export async function signOutAction(formData: FormData): Promise<void> {
  const locale = localeOf(formData);
  await signOut();
  redirect({ href: "/login", locale });
}

/** Demo only, admin only: throw away all changes and start from fresh demo data. */
export async function resetDemoAction(formData: FormData): Promise<void> {
  const locale = localeOf(formData);
  const session = await getSession();
  // Never in the pilot: that data is real (D60).
  if (isDemoMode() && !isPilotMode() && session?.role === "admin") resetDemoStore();
  redirect({ href: { pathname: "/login", query: { reset: "1" } }, locale });
}
