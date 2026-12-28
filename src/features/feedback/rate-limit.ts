import "server-only";

// At most 20 messages per 10 minutes from one address, per server instance. Generous, because
// therapists testing together at the centre share one Wi-Fi address; still stops a script.
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 20;
const seen = new Map<string, number[]>();

export function allowFeedback(key: string, now = Date.now()): boolean {
  const recent = (seen.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    seen.set(key, recent);
    return false;
  }
  recent.push(now);
  seen.set(key, recent);
  if (seen.size > 5000) for (const [k, v] of seen) if (v.every((t) => now - t >= WINDOW_MS)) seen.delete(k);
  return true;
}
