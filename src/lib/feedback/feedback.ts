// Feedback about the web app (D56): anyone can send a short message from the Help card or
// /feedback; the admin reads it on /admin/feedback and goes through it in the review a
// month after launch (PLAN.md, "Launch + 1 month"). Pure types and checks, no storage.

import type { Iso, Locale, Role } from "@/lib/domain/types";

export const FEEDBACK_KINDS = ["problem", "unclear", "idea", "other"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** new → to_fix → fixed, or no_change when nothing needs doing. */
export const FEEDBACK_STATUSES = ["new", "to_fix", "fixed", "no_change"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/** Who sent it: the signed-in role, or a visitor who is not signed in. */
export type FeedbackSender = Role | "visitor";

export const FEEDBACK_MESSAGE_MAX = 2000;
export const FEEDBACK_NOTE_MAX = 1000;
/** Kept for one year, then deleted (data minimisation). */
export const FEEDBACK_RETENTION_DAYS = 365;

export interface Feedback {
  id: string;
  createdAt: Iso;
  kind: FeedbackKind;
  message: string;
  /** Path of the screen they came from, e.g. "/therapist/blocks" (no query string). */
  page: string | null;
  sender: FeedbackSender;
  locale: Locale;
  /** Short device description, e.g. "Phone · Safari". Never the full user agent. */
  device: string | null;
  /** Only when they ask for an answer. */
  contactName: string | null;
  contactEmail: string | null;
  status: FeedbackStatus;
  /** Admin's own note, e.g. what was fixed. */
  note: string;
  updatedAt: Iso;
  deleteAfter: Iso;
}

export interface FeedbackInput {
  kind: string;
  message: string;
  page?: string | null;
  locale: string;
  contactName?: string | null;
  contactEmail?: string | null;
}

export type FeedbackField = "kind" | "message" | "contactEmail" | "contactName";

export interface CleanFeedback {
  kind: FeedbackKind;
  message: string;
  page: string | null;
  locale: Locale;
  contactName: string | null;
  contactEmail: string | null;
}

const isEmail = (s: string) => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/**
 * Only an internal path from this site is kept as "page": starts with one "/", no
 * query or hash, at most 200 characters. The locale prefix is dropped.
 */
export function cleanPage(page: unknown): string | null {
  if (typeof page !== "string") return null;
  const path = page.split(/[?#]/)[0].trim();
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/[\]]*$/.test(path) || path.length > 200) return null;
  const withoutLocale = path.replace(/^\/(nl|en)(?=\/|$)/, "") || "/";
  return withoutLocale;
}

/** Checks the form; returns the clean values or the fields that need fixing. */
export function checkFeedback(input: FeedbackInput): { ok: true; value: CleanFeedback } | { ok: false; fields: FeedbackField[] } {
  const fields: FeedbackField[] = [];
  const kind = (FEEDBACK_KINDS as readonly string[]).includes(input.kind) ? (input.kind as FeedbackKind) : null;
  if (!kind) fields.push("kind");
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message.length < 3 || message.length > FEEDBACK_MESSAGE_MAX) fields.push("message");
  const name = typeof input.contactName === "string" ? input.contactName.trim() : "";
  if (name.length > 100) fields.push("contactName");
  const email = typeof input.contactEmail === "string" ? input.contactEmail.trim() : "";
  if (email && !isEmail(email)) fields.push("contactEmail");
  if (fields.length > 0 || !kind) return { ok: false, fields };
  return {
    ok: true,
    value: {
      kind,
      message,
      page: cleanPage(input.page),
      locale: input.locale === "en" ? "en" : "nl",
      contactName: email && name ? name : null,
      contactEmail: email || null,
    },
  };
}

/** "Phone · Safari" from a user-agent string. Coarse on purpose: enough to reproduce a bug. */
export function describeDevice(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent.slice(0, 500);
  const device = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))
    ? "Tablet"
    : /Mobi|iPhone|Android/i.test(ua)
      ? "Phone"
      : "Computer";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /SamsungBrowser/.test(ua)
      ? "Samsung Internet"
      : /Firefox|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome|CriOS/.test(ua)
          ? "Chrome"
          : /Safari/.test(ua)
            ? "Safari"
            : "Other browser";
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  return [device, os, browser].filter(Boolean).join(" · ");
}
