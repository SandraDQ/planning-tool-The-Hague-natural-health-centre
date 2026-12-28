import "server-only";
import { assertSafeMode, hasRealBackend, isDemoMode, isPilotMode } from "../mode";
import { changePilotState } from "../pilot/runtime";
import { createMemoryFeedbackStore, demoFeedbackSeed, type FeedbackStore } from "./store";

export type { FeedbackStore } from "./store";

// Open demo: one in-memory list per server process, on globalThis so dev hot reloads keep
// it. It is NOT lasting: a redeploy or a new serverless instance starts empty (D49).
const KEY = Symbol.for("thnhc.feedback.runtime");
type WithRuntime = typeof globalThis & { [KEY]?: FeedbackStore };

/**
 * Pilot (D60): the rows live in DemoState.feedback and are saved to Postgres with the rest
 * of the pilot snapshot. Every call (also list, which purges old rows) goes through
 * changePilotState, so it runs under the pilot lock and saves only when something changed.
 */
function pilotFeedbackStore(): FeedbackStore {
  const over = <T>(fn: (store: FeedbackStore) => Promise<T>) =>
    changePilotState((state) => fn(createMemoryFeedbackStore((state.feedback ??= []))));
  return {
    add: (input) => over((s) => s.add(input)),
    list: (session) => over((s) => s.list(session)),
    update: (session, id, patch) => over((s) => s.update(session, id, patch)),
  };
}

/** The feedback store. Kept apart from getStore() so a demo reset keeps what people sent. */
export function getFeedbackStore(): FeedbackStore {
  assertSafeMode();
  if (isPilotMode()) return pilotFeedbackStore();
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

/** Feedback is lasting in the pilot (Postgres snapshot) and, later, with Supabase. */
export function feedbackIsKept(): boolean {
  return isPilotMode() || (!isDemoMode() && hasRealBackend());
}
