import "server-only";

// The one way the platform sends e-mail. Used by booking confirmations and invoices.
//
//   import { sendEmail } from "@/lib/email/send";
//   await sendEmail({ to, subject, html, text, replyTo, attachments, kind: "invoice", locale });
//
// - No provider (EMAIL_API_KEY, or SMTP_USER + SMTP_PASSWORD): nothing leaves the server;
//   the message goes to the outbox.
// - Demo mode with a provider: only addresses on EMAIL_DEMO_RECIPIENTS get real mail (D48).
// - Pilot mode (test period): also the therapists' own addresses, and only booking and
//   sign-in e-mails; test invoices stay in the outbox (D64).
// - Errors from the provider are thrown (EmailSendError, status only, never the key).

import { randomUUID } from "node:crypto";
import { isDemoMode, isPilotMode } from "@/lib/server/mode";
import { readPilotState } from "@/lib/server/pilot/runtime";
import { deliveryDecision, readEmailConfig } from "./config";
import { recordEmail } from "./outbox";
import { sendWithProvider } from "./providers";
import type { EmailMessage, EmailResult } from "./types";

/** Kinds whose subject and content the admin may not see in the e-mail log. */
const PRIVATE_KINDS = new Set(["client_invoice"]);
/** Test period (D64): the only kinds that may really go out. Invoices made while testing are pretend. */
const PILOT_KINDS = new Set(["booking_confirmation", "therapist_new_booking", "login_link", "example_confirmation"]);
/** Kinds whose content is never kept in the log: it holds a sign-in link (D64). */
const NO_CONTENT_KINDS = new Set(["login_link"]);

const isAddress = (s: string) => s.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(s);

export async function sendEmail(msg: EmailMessage): Promise<EmailResult> {
  if (!isAddress(msg.to)) throw new Error("Invalid recipient address");
  if (msg.replyTo && !isAddress(msg.replyTo)) throw new Error("Invalid reply-to address");
  const cfg = readEmailConfig();
  const demo = isDemoMode();
  const pilot = isPilotMode();
  let decision: ReturnType<typeof deliveryDecision> | "test_period" = deliveryDecision(cfg, msg.to, demo);
  if (decision === "demo_recipient" && pilot) decision = deliveryDecision(cfg, msg.to, demo, await pilotRecipients());
  if (decision === "send" && pilot && !PILOT_KINDS.has(msg.kind)) decision = "test_period";
  // The log is shown to the admin (Admin → E-mails). A therapist's invoice to a client is
  // logged without its subject, content or attachment names (D31).
  const hidden = PRIVATE_KINDS.has(msg.kind);
  const base = {
    at: new Date().toISOString(),
    kind: msg.kind,
    to: msg.to,
    subject: hidden ? "" : msg.subject,
    // Content is kept only for the demo outbox; real client e-mails are not stored in memory.
    html: demo && !hidden && !NO_CONTENT_KINDS.has(msg.kind) ? msg.html : null,
    attachmentNames: hidden ? [] : (msg.attachments ?? []).map((a) => a.filename),
  };

  if (decision !== "send") {
    const id = `outbox_${randomUUID()}`;
    recordEmail({ ...base, id, via: "outbox", heldBack: decision });
    return { id, via: "outbox" };
  }

  const id = await sendWithProvider(cfg.provider!, cfg.from, msg, cfg.smtp);
  recordEmail({ ...base, id, via: cfg.provider!, heldBack: null });
  return { id, via: cfg.provider! };
}

/** Test period (D64): the therapists' login and public addresses may get real e-mail. */
async function pilotRecipients(): Promise<string[]> {
  return readPilotState((state) =>
    [...Object.values(state.therapistLoginEmails), ...state.therapists.map((t) => t.publicEmail ?? "")].map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")),
  );
}

/** Status line for the admin e-mail page. Never includes the key. */
export function emailStatus() {
  const cfg = readEmailConfig();
  return { provider: cfg.provider, from: cfg.from, demo: isDemoMode(), pilot: isPilotMode(), demoRecipients: cfg.demoRecipients };
}
