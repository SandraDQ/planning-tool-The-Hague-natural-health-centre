import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// SMTP (D64) without a network: nodemailer's transport is replaced.
const sendMail = vi.fn();
const createTransport = vi.fn((options: unknown) => {
  void options;
  return { sendMail, close: vi.fn() };
});
vi.mock("nodemailer", () => ({ default: { createTransport: (o: unknown) => createTransport(o) } }));

// Pilot state without a database: two therapists, one with a public address.
vi.mock("@/lib/server/pilot/runtime", () => ({
  readPilotState: async <T>(read: (s: unknown) => T) =>
    read({
      therapistLoginEmails: { a: "Anna@Example.invalid", b: "ben@example.invalid" },
      therapists: [
        { id: "a", publicEmail: "praktijk@example.invalid" },
        { id: "b", publicEmail: null },
      ],
    }),
}));

import { deliveryDecision, readEmailConfig } from "./config";
import { clearOutbox, listOutbox } from "./outbox";
import { sendEmail } from "./send";

const msg = { subject: "Hi", html: "<p>Hi</p>", text: "Hi", kind: "booking_confirmation" };

describe("SMTP settings (D64)", () => {
  it("uses SMTP when only the mailbox is filled in, with Gmail defaults and the mailbox as sender", () => {
    const cfg = readEmailConfig({ SMTP_USER: "info@centre.invalid", SMTP_PASSWORD: "abcd efgh ijkl mnop" });
    expect(cfg.provider).toBe("smtp");
    expect(cfg.smtp).toEqual({ host: "smtp.gmail.com", port: 465, user: "info@centre.invalid" });
    expect(cfg.from).toBe("The Hague Natural Health Centre <info@centre.invalid>");
    expect(readEmailConfig({ SMTP_USER: "i@c.invalid", SMTP_PASSWORD: "p", EMAIL_FROM: "THNHC <i@c.invalid>", SMTP_PORT: "587" })).toMatchObject({
      from: "THNHC <i@c.invalid>",
      smtp: { port: 587 },
    });
  });

  it("is off without a password, and an API key wins unless EMAIL_PROVIDER says smtp", () => {
    expect(readEmailConfig({ EMAIL_PROVIDER: "smtp", SMTP_USER: "i@c.invalid" }).provider).toBeNull();
    const both = { EMAIL_API_KEY: "k", SMTP_USER: "i@c.invalid", SMTP_PASSWORD: "p" };
    expect(readEmailConfig(both).provider).toBe("brevo");
    expect(readEmailConfig({ ...both, EMAIL_PROVIDER: "smtp" }).provider).toBe("smtp");
  });

  it("lets extra addresses through in the demo, case-insensitive", () => {
    const cfg = readEmailConfig({ SMTP_USER: "i@c.invalid", SMTP_PASSWORD: "p" });
    expect(deliveryDecision(cfg, "Anna@x.invalid", true, ["anna@x.invalid"])).toBe("send");
    expect(deliveryDecision(cfg, "other@x.invalid", true, ["anna@x.invalid"])).toBe("demo_recipient");
  });
});

describe("sendEmail over SMTP in the test period (pilot)", () => {
  beforeEach(() => {
    clearOutbox();
    sendMail.mockReset();
    createTransport.mockClear();
    vi.stubEnv("PILOT_MODE", "1");
    vi.stubEnv("SMTP_USER", "info@centre.invalid");
    vi.stubEnv("SMTP_PASSWORD", "abcd efgh ijkl mnop");
    vi.stubEnv("EMAIL_DEMO_RECIPIENTS", "sandra@example.invalid");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends to therapists and the allowed list, keeps everyone else in the outbox", async () => {
    sendMail.mockResolvedValue({ messageId: "<m1@gmail>" });
    expect(await sendEmail({ ...msg, to: "anna@example.invalid" })).toEqual({ id: "<m1@gmail>", via: "smtp" });
    expect(await sendEmail({ ...msg, to: "praktijk@example.invalid" })).toMatchObject({ via: "smtp" });
    expect(await sendEmail({ ...msg, to: "sandra@example.invalid" })).toMatchObject({ via: "smtp" });
    expect(await sendEmail({ ...msg, to: "stranger@example.invalid" })).toMatchObject({ via: "outbox" });
    expect(sendMail).toHaveBeenCalledTimes(3);
    expect(sendMail.mock.calls[0][0]).toMatchObject({
      from: "The Hague Natural Health Centre <info@centre.invalid>",
      to: "anna@example.invalid",
      subject: "Hi",
    });
    // Google shows app passwords with spaces; they are taken out.
    expect(createTransport.mock.calls[0][0]).toMatchObject({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: "info@centre.invalid", pass: "abcdefghijklmnop" },
    });
    expect(listOutbox()[0]).toMatchObject({ to: "stranger@example.invalid", heldBack: "demo_recipient" });
  });

  it("keeps test-period invoices in the outbox, even for a therapist", async () => {
    sendMail.mockResolvedValue({ messageId: "x" });
    expect(await sendEmail({ ...msg, kind: "invoice", to: "anna@example.invalid" })).toMatchObject({ via: "outbox" });
    expect(await sendEmail({ ...msg, kind: "client_invoice", to: "anna@example.invalid" })).toMatchObject({ via: "outbox" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(listOutbox().map((e) => e.heldBack)).toEqual(["test_period", "test_period"]);
  });

  it("never keeps the content of a sign-in link e-mail", async () => {
    sendMail.mockResolvedValue({ messageId: "x" });
    await sendEmail({ ...msg, kind: "login_link", html: "<a href='https://x/#token'>", to: "ben@example.invalid" });
    expect(listOutbox()[0]).toMatchObject({ kind: "login_link", html: null, via: "smtp" });
  });

  it("reports an SMTP error by its code only, never the password or the server's text", async () => {
    sendMail.mockRejectedValue(Object.assign(new Error("535 bad credentials for abcd efgh ijkl mnop"), { responseCode: 535 }));
    const err = await sendEmail({ ...msg, to: "anna@example.invalid" }).catch((e) => e);
    expect(err.code).toBe("smtp_535");
    expect(String(err.message)).not.toContain("abcd");
  });
});
