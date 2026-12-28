// E-mail settings from the environment (names in .env.example). Pure: no secrets are
// returned except to the provider call in ./providers.ts.

export type EmailProvider = "brevo" | "resend" | "smtp";

export interface EmailConfig {
  /** null = no provider connected: every e-mail goes to the outbox only. */
  provider: EmailProvider | null;
  /** "Name <address>" or a bare address. */
  from: string;
  /** Demo mode: the only addresses that get real e-mail. Lower case. */
  demoRecipients: string[];
  /** SMTP server (e.g. Google Workspace) when provider is "smtp". The password is read in ./providers.ts only. */
  smtp: { host: string; port: number; user: string } | null;
}

export const DEFAULT_FROM = "The Hague Natural Health Centre <bookings@thehague-naturalhealthcentre.com>";

const set = (v: string | undefined) => Boolean(v?.trim());

/**
 * SMTP (D64): sending through an existing mailbox, such as the centre's Google Workspace
 * account with an app password. Chosen with EMAIL_PROVIDER=smtp, or when only the SMTP
 * settings are filled in. Needs SMTP_USER and SMTP_PASSWORD; host and port default to Gmail.
 */
function readSmtp(env: Record<string, string | undefined>): EmailConfig["smtp"] {
  const user = env.SMTP_USER?.trim();
  if (!user || !set(env.SMTP_PASSWORD)) return null;
  const port = Number(env.SMTP_PORT?.trim() || 465);
  return { host: env.SMTP_HOST?.trim() || "smtp.gmail.com", port: Number.isInteger(port) && port > 0 ? port : 465, user };
}

export function readEmailConfig(env: Record<string, string | undefined> = process.env): EmailConfig {
  const name = env.EMAIL_PROVIDER?.trim().toLowerCase();
  const smtp = readSmtp(env);
  const useSmtp = name === "smtp" || (!set(env.EMAIL_API_KEY) && smtp !== null);
  const provider: EmailProvider | null = useSmtp ? (smtp ? "smtp" : null) : set(env.EMAIL_API_KEY) ? (name === "resend" ? "resend" : "brevo") : null;
  const demoRecipients = (env.EMAIL_DEMO_RECIPIENTS ?? "")
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@"));
  // A mailbox can only send as itself (Gmail rewrites any other sender), so SMTP defaults to its own address.
  const from = env.EMAIL_FROM?.trim() || (provider === "smtp" && smtp ? `The Hague Natural Health Centre <${smtp.user}>` : DEFAULT_FROM);
  return { provider, from, demoRecipients, smtp: provider === "smtp" ? smtp : null };
}

/** Splits "Name <a@b.c>" into its parts. */
export function parseAddress(value: string): { name: string | null; email: string } {
  const m = /^\s*(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(value);
  if (m) return { name: m[1].replace(/^"|"$/g, "") || null, email: m[2] };
  return { name: null, email: value.trim() };
}

/**
 * Decides whether a message may really be sent (D48, D64). In demo and pilot mode only
 * addresses on EMAIL_DEMO_RECIPIENTS get real e-mail, plus `alsoAllowed` (in pilot mode:
 * the therapists' own addresses), so the demo can never be used to send mail from the
 * centre to strangers.
 */
export function deliveryDecision(cfg: EmailConfig, to: string, demo: boolean, alsoAllowed: readonly string[] = []): "send" | "no_provider" | "demo_recipient" {
  if (!cfg.provider) return "no_provider";
  const address = to.trim().toLowerCase();
  if (demo && !cfg.demoRecipients.includes(address) && !alsoAllowed.includes(address)) return "demo_recipient";
  return "send";
}
