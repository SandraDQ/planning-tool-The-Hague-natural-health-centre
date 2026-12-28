import "server-only";

// The supported providers. Brevo (EU, default) and Resend over HTTPS with fetch (no SDKs);
// SMTP (D64, e.g. Google Workspace with an app password) with nodemailer. Only this file
// reads EMAIL_API_KEY and SMTP_PASSWORD; they are never logged or returned.

import nodemailer from "nodemailer";
import { parseAddress, type EmailConfig, type EmailProvider } from "./config";
import type { EmailMessage } from "./types";

export class EmailSendError extends Error {
  /** Safe to log (see logSafeError): the HTTP status only. */
  code: string;
  constructor(
    public provider: EmailProvider,
    public status: number,
  ) {
    super(`E-mail provider ${provider} answered ${status}`);
    this.name = "EmailSendError";
    this.code = provider === "smtp" ? `smtp_${status}` : `${provider}_http_${status}`;
  }
}

async function brevo(key: string, from: string, msg: EmailMessage): Promise<string> {
  const sender = parseAddress(from);
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { email: sender.email, ...(sender.name ? { name: sender.name } : {}) },
      to: [{ email: msg.to }],
      ...(msg.replyTo ? { replyTo: { email: msg.replyTo } } : {}),
      subject: msg.subject,
      htmlContent: msg.html,
      textContent: msg.text,
      ...(msg.attachments?.length ? { attachment: msg.attachments.map((a) => ({ name: a.filename, content: a.contentBase64 })) } : {}),
      tags: [msg.kind],
    }),
  });
  if (!res.ok) throw new EmailSendError("brevo", res.status);
  const body = (await res.json().catch(() => ({}))) as { messageId?: string };
  return body.messageId ?? "brevo";
}

async function resend(key: string, from: string, msg: EmailMessage): Promise<string> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [msg.to],
      ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      ...(msg.attachments?.length
        ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.contentBase64, content_type: a.contentType })) }
        : {}),
      tags: [{ name: "kind", value: msg.kind.replace(/[^A-Za-z0-9_-]/g, "_") }],
    }),
  });
  if (!res.ok) throw new EmailSendError("resend", res.status);
  const body = (await res.json().catch(() => ({}))) as { id?: string };
  return body.id ?? "resend";
}

async function smtp(server: NonNullable<EmailConfig["smtp"]>, from: string, msg: EmailMessage): Promise<string> {
  const pass = process.env.SMTP_PASSWORD?.replace(/\s+/g, ""); // Google shows app passwords in groups of four
  if (!pass) throw new Error("SMTP_PASSWORD is not set");
  const transport = nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.port === 465, // 587 upgrades with STARTTLS
    requireTLS: server.port !== 465,
    auth: { user: server.user, pass },
    // A slow mail server must not hold up a booking for long.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  try {
    const info = await transport.sendMail({
      from,
      to: msg.to,
      ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      ...(msg.attachments?.length
        ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.contentBase64, encoding: "base64", contentType: a.contentType })) }
        : {}),
    });
    return info.messageId || "smtp";
  } catch (e) {
    // Only the SMTP reply code leaves here (535 = wrong user or app password); never the server's text.
    const code = (e as { responseCode?: unknown }).responseCode;
    throw new EmailSendError("smtp", typeof code === "number" ? code : 0);
  } finally {
    transport.close();
  }
}

export function sendWithProvider(provider: EmailProvider, from: string, msg: EmailMessage, server: EmailConfig["smtp"] = null): Promise<string> {
  if (provider === "smtp") {
    if (!server) throw new Error("SMTP_USER and SMTP_PASSWORD are not set");
    return smtp(server, from, msg);
  }
  const key = process.env.EMAIL_API_KEY?.trim();
  if (!key) throw new Error("EMAIL_API_KEY is not set");
  return provider === "resend" ? resend(key, from, msg) : brevo(key, from, msg);
}
