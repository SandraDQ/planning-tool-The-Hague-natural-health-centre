import "server-only";
// Pilot sign-in (D60). The owner signs in with PILOT_ADMIN_PASSWORD; a therapist with a
// personal link that the owner copies from the renter page and sends them. The link names
// the therapist and a version; "Make a new link" bumps the version, which ends the old link
// and every session it opened.

import { createHash, timingSafeEqual } from "node:crypto";
import type { Id, Session } from "@/lib/domain/types";
import { DEMO_IDS } from "../demo/seed";
import { signValue, verifySignedValue } from "../session-token";
import { readPilotState } from "./runtime";

const LINK_PURPOSE = "pilot-login";

export function pilotAdminSession(): Session {
  return { role: "admin", userId: DEMO_IDS.admin, displayName: process.env.PILOT_ADMIN_NAME?.trim() || "Beheer" };
}

/** Constant-time password check (hashes first, so the length does not leak either). */
export function checkAdminPassword(given: string): boolean {
  const expected = process.env.PILOT_ADMIN_PASSWORD ?? "";
  if (expected.length < 12 || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The token in a therapist's sign-in link. */
export function loginLinkToken(therapistId: Id, version: number): string {
  return signValue(LINK_PURPOSE, `${therapistId}.${version}`);
}

/** Session account id for a valid, current link token; null otherwise. */
export async function accountForLinkToken(token: string): Promise<string | null> {
  const value = verifySignedValue(LINK_PURPOSE, token);
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  const therapistId = value.slice(0, dot);
  const version = Number(value.slice(dot + 1));
  if (!therapistId || !Number.isInteger(version)) return null;
  const ok = await readPilotState((s) => s.therapists.some((t) => t.id === therapistId) && (s.loginLinkVersion?.[therapistId] ?? 0) === version);
  return ok ? `therapist:${therapistId}:${version}` : null;
}

/** Session for an account id from the (signed) session cookie; null when gone or revoked. */
export async function findPilotAccount(accountId: string): Promise<Session | null> {
  if (accountId === "admin") return pilotAdminSession();
  const m = /^therapist:(.+):(\d+)$/.exec(accountId);
  if (!m) return null;
  const [, therapistId, v] = m;
  return readPilotState((s) => {
    const t = s.therapists.find((x) => x.id === therapistId);
    if (!t || (s.loginLinkVersion?.[therapistId] ?? 0) !== Number(v)) return null;
    return { role: "therapist", userId: `user-${t.id}`, therapistId: t.id, displayName: t.displayName } satisfies Session;
  });
}
