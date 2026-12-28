import "server-only";
import { assertSafeMode, hasRealBackend, isDemoMode } from "../mode";
import { createMemoryFeedbackStore, demoFeedbackSeed, type FeedbackStore } from "./store";

export type { FeedbackStore } from "./store";

// Demo: one in-memory list per server process, on globalThis so dev hot reloads keep it.
// It is NOT lasting: a redeploy or a new serverless instance starts empty (D49).
const KEY = Symbol.for("thnhc.feedback.runtime");
type WithRuntime = typeof globalThis & { [KEY]?: FeedbackStore };

/** The feedback store. Kept apart from getStore() so a demo reset keeps what people sent. */
export function getFeedbackStore(): FeedbackStore {
  assertSafeMode();
  if (isDemoMode()) {
    const g = globalThis as WithRuntime;
    g[KEY] ??= createMemoryFeedbackStore(demoFeedbackSeed(new Date()));
    return g[KEY]!;
  }
  if (hasRealBackend()) {
    // TODO(phase 3): Supabase implementation on public.feedback (server writes with the
    // service role after the checks in src/features/feedback/actions.ts).
    throw new Error("Supabase feedback store is not implemented yet");
  }
  throw new Error("No data store configured: set DEMO_MODE=1 for the demo (see .env.example)");
}

/** Feedback is lasting only once a real database is connected. */
export function feedbackIsKept(): boolean {
  return !isDemoMode() && hasRealBackend();
}
