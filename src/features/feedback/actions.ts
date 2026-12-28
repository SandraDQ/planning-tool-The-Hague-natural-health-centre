"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { checkFeedback, describeDevice, type FeedbackField, type FeedbackStatus } from "@/lib/feedback/feedback";
import { logSafeError } from "@/lib/server/errors";
import { getFeedbackStore } from "@/lib/server/feedback";
import { getSession, requireRole } from "@/lib/server/session";
import { run } from "@/features/dashboard/actions/run";
import { allowFeedback } from "./rate-limit";

export type SendFeedbackState =
  | { status: "idle" }
  | { status: "sent" }
  | { status: "invalid"; fields: FeedbackField[] }
  | { status: "busy" }
  | { status: "error" };

const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

/** Public: anyone may send feedback, signed in or not (D56). */
export async function sendFeedback(_prev: SendFeedbackState, form: FormData): Promise<SendFeedbackState> {
  // Hidden "website" field: people never fill it in, simple spam bots do. Pretend it worked.
  if (text(form, "website")) return { status: "sent" };

  const checked = checkFeedback({
    kind: text(form, "kind"),
    message: text(form, "message"),
    page: text(form, "page"),
    locale: text(form, "locale"),
    contactName: text(form, "contactName"),
    contactEmail: text(form, "contactEmail"),
  });
  if (!checked.ok) return { status: "invalid", fields: checked.fields };

  try {
    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "unknown";
    if (!allowFeedback(ip)) return { status: "busy" };
    const session = await getSession();
    await getFeedbackStore().add({
      ...checked.value,
      sender: session?.role ?? "visitor",
      device: describeDevice(h.get("user-agent")),
    });
    // No revalidatePath here: the admin page renders per request anyway, and a refresh
    // of this page would drop its <title> after sending (Next 15 metadata streaming).
    return { status: "sent" };
  } catch (e) {
    logSafeError("[feedback] send", e);
    return { status: "error" };
  }
}

/** Admin: set the status (new, to fix, fixed, no change needed) and/or a note. */
export async function updateFeedback(id: string, patch: { status?: FeedbackStatus; note?: string }) {
  const session = await requireRole("admin", await getLocale());
  const result = await run(() => getFeedbackStore().update(session, id, patch));
  revalidatePath("/[locale]/admin/feedback", "page");
  return result;
}
