// One-time changes to saved pilot data (D60): things a deploy adds inside an existing
// "table", which decodeState's "missing top-level keys" rule can't fill in. Each runs once
// per saved state and is then remembered in `state.upgrades`, so a later edit by the owner
// (renaming or switching off the room) is never undone.

import type { Room } from "@/lib/domain/types";
import type { DemoState } from "./state";

/** Every upgrade by name. A fresh state already has them all. */
export const STATE_UPGRADES = ["living-room"] as const;

/**
 * Applies the upgrades a saved state has not had yet. `done` is the list as stored (undefined
 * for snapshots from before upgrades existed). `livingRoom` builds the room (kept in seed.ts).
 */
export function applyUpgrades(state: DemoState, done: string[] | undefined, livingRoom: (number: number) => Room): DemoState {
  const applied = new Set(done ?? []);
  if (!applied.has("living-room")) {
    const room = livingRoom(7);
    // Skip when it is there already (another instance saved it first) or the owner made one.
    const has = state.rooms.some((r) => r.id === room.id || /^(living ?room|woonkamer)$/i.test(r.name.trim()));
    if (!has) {
      const number = state.rooms.some((r) => r.number === 7) ? Math.max(...state.rooms.map((r) => r.number)) + 1 : 7;
      state.rooms.push(livingRoom(number));
    }
    applied.add("living-room");
  }
  state.upgrades = [...applied];
  return state;
}
