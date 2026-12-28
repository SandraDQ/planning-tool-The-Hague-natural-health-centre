// Pure demo-mode checks (no "server-only", so src/instrumentation.ts can import them).
// App code imports ./mode instead.
// Demo mode (D21/D22/D28). It is OFF unless DEMO_MODE=1 is set explicitly, and it refuses
// to run next to any real service key, so a deployment with real data can never fall back
// to the open demo login. `next dev` sets DEMO_MODE=1 by default (next.config.ts).

/**
 * Variables that mean real services or real data are connected.
 * EMAIL_API_KEY is not on this list (D48): the demo may send real e-mail, but only to
 * the addresses on EMAIL_DEMO_RECIPIENTS (see src/lib/email/config.ts).
 */
export const REAL_SERVICE_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "DATABASE_URL",
  "MOLLIE_API_KEY",
  "MONEYBIRD_TOKEN",
  "GOOGLE_CLIENT_SECRET",
  "MICROSOFT_CLIENT_SECRET",
] as const;

const isSet = (name: string) => Boolean(process.env[name]?.trim());

/** Names (never values) of the real service keys that are set. */
export function realKeysPresent(): string[] {
  return REAL_SERVICE_KEYS.filter(isSet);
}

/** Both Supabase server keys are set (the future real data store). */
export function hasRealBackend(): boolean {
  return isSet("SUPABASE_URL") && isSet("SUPABASE_SERVICE_ROLE_KEY");
}

/**
 * Pilot mode (D60): the same store as the demo, but it starts empty (real rooms, no fake
 * people), every change is saved to Postgres (PILOT_DATABASE_URL), and there is no open
 * account picker: therapists sign in with a personal link, the owner with a password.
 * Payments and e-mails stay simulated, exactly like the demo.
 */
export const isPilotRequested = () => process.env.PILOT_MODE === "1";
const demoRequested = () => process.env.DEMO_MODE === "1" || isPilotRequested();

/**
 * True when no real services are connected and the app runs on its own store: the demo
 * (DEMO_MODE=1) or the pilot (PILOT_MODE=1). Payments and e-mails are simulated in both.
 * Fails closed: false as soon as any real service key is set.
 */
export function isDemoMode(): boolean {
  return demoRequested() && realKeysPresent().length === 0;
}

/** Pilot mode: real therapists, data saved in Postgres, no open demo login (D60). */
export function isPilotMode(): boolean {
  return isPilotRequested() && isDemoMode();
}

/**
 * Throws when the demo configuration is unsafe: DEMO_MODE=1 next to a real key, or a
 * production demo without a DEMO_SESSION_SECRET of 32+ characters. Called at startup
 * (src/instrumentation.ts) and again by getStore()/getSession().
 */
export function assertSafeMode(): void {
  if (!demoRequested()) return;
  const keys = realKeysPresent();
  if (keys.length > 0) {
    throw new Error(`DEMO_MODE=1 is not allowed while real service keys are set (${keys.join(", ")}). Remove DEMO_MODE or the keys.`);
  }
  if (process.env.NODE_ENV === "production" && (process.env.DEMO_SESSION_SECRET ?? "").length < 32) {
    throw new Error("DEMO_MODE=1 in production needs DEMO_SESSION_SECRET with at least 32 characters.");
  }
  if (isPilotRequested()) {
    // Never fall back to the open, forgetful demo when the pilot is asked for.
    if (!isSet("PILOT_DATABASE_URL")) throw new Error("PILOT_MODE=1 needs PILOT_DATABASE_URL.");
    if ((process.env.PILOT_ADMIN_PASSWORD ?? "").length < 12) throw new Error("PILOT_MODE=1 needs PILOT_ADMIN_PASSWORD with at least 12 characters.");
    if ((process.env.DEMO_SESSION_SECRET ?? "").length < 32) throw new Error("PILOT_MODE=1 needs DEMO_SESSION_SECRET with at least 32 characters.");
  }
}
