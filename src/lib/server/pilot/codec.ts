// Pilot snapshot codec (D60). Pure, so it can be unit tested.
// Receipt files are kept out of the JSON snapshot and stored as separate rows.

import type { DemoState } from "../demo/state";
import { livingRoom } from "../demo/seed";
import { STATE_UPGRADES, applyUpgrades } from "../demo/upgrades";

/** The state as stored: every "table" except the receipt bytes. */
export function encodeState(state: DemoState): string {
  return JSON.stringify(state, (key, value) => (key === "receiptData" ? undefined : value));
}

/**
 * Rebuilds a state from a stored snapshot. Keys added to DemoState after the snapshot was
 * written are taken from `fresh` (a clean pilot state), so a deploy that adds a "table"
 * never breaks saved data. Rows a deploy adds inside a table come from ../demo/upgrades.
 */
export function decodeState(json: string, fresh: DemoState, files: Record<string, Uint8Array>): DemoState {
  const stored = JSON.parse(json) as Partial<DemoState>;
  // One-time changes inside existing tables (e.g. the living room, D52), judged by what was stored.
  return applyUpgrades({ ...fresh, ...stored, receiptData: files }, stored.upgrades, livingRoom);
}

/** Puts `next` into `target` in place, so code that holds `target` sees the new data. */
export function replaceInPlace(target: DemoState, next: DemoState): void {
  const t = target as unknown as Record<string, unknown>;
  for (const key of Object.keys(t)) delete t[key];
  Object.assign(t, next);
}

/** True when a stored snapshot still misses an upgrade, so the next store call should save it. */
export function missesUpgrades(json: string): boolean {
  const done = new Set((JSON.parse(json) as Partial<DemoState>).upgrades ?? []);
  return STATE_UPGRADES.some((u) => !done.has(u));
}
