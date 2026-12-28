import "server-only";
import { cookies } from "next/headers";
import { redirect } from "@/i18n/navigation";
import type { Role, Session } from "@/lib/domain/types";
import { findDemoAccount } from "./demo";
import { assertSafeMode, isDemoMode, isPilotMode } from "./mode";
import { accountForLinkToken, checkAdminPassword, findPilotAccount } from "./pilot/accounts";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, createSessionToken, verifySessionToken } from "./session-token";

// Current viewer. Demo sign-in cookie until Supabase Auth is connected (D22).

export async function getSession(): Promise<Session | null> {
  // Read the cookies first, always: it marks every page that asks for the viewer as dynamic.
  // Otherwise a build without DEMO_MODE would prerender a static "redirect to login" for
  // /admin, /therapist and /account, and serve it even after demo mode is switched on.
  const jar = await cookies();
  assertSafeMode();
  if (!isDemoMode()) return null; // TODO(phase 3): Supabase Auth (magic link + TOTP, D17)
  const accountId = verifySessionToken(jar.get(SESSION_COOKIE)?.value);
  if (!accountId) return null;
  if (isPilotMode()) return findPilotAccount(accountId);
  return findDemoAccount(accountId)?.session ?? null;
}

/** Redirects to the login page when the viewer lacks the role. */
export async function requireRole(role: Role, locale: string): Promise<Session> {
  const session = await getSession();
  if (!session || session.role !== role) {
    redirect({ href: "/login", locale });
  }
  return session!;
}

/** Where each role lands after signing in. */
export function homeFor(role: Role): "/admin" | "/therapist" | "/account" {
  return role === "admin" ? "/admin" : role === "therapist" ? "/therapist" : "/account";
}

/** Demo only: sign in as one of the demo accounts. Returns the session, or null for an unknown account. */
export async function signInDemo(accountId: string): Promise<Session | null> {
  if (!isDemoMode() || isPilotMode()) return null;
  const account = findDemoAccount(accountId);
  if (!account) return null;
  await setSessionCookie(account.id);
  return account.session;
}

async function setSessionCookie(accountId: string): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, createSessionToken(accountId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** Pilot (D60): the owner signs in with the password from PILOT_ADMIN_PASSWORD. */
export async function signInPilotAdmin(password: string): Promise<Session | null> {
  if (!isPilotMode() || !checkAdminPassword(password)) return null;
  await setSessionCookie("admin");
  return findPilotAccount("admin");
}

/** Pilot (D60): a therapist signs in with the token from their personal link. */
export async function signInPilotLink(token: string): Promise<Session | null> {
  if (!isPilotMode()) return null;
  const accountId = await accountForLinkToken(token);
  if (!accountId) return null;
  await setSessionCookie(accountId);
  return findPilotAccount(accountId);
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
