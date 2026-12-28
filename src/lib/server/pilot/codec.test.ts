// Saved pilot data from before the living room (D52) gets it once, and keeps the owner's edits.
import { describe, expect, it } from "vitest";
import { createPilotState } from "../demo/seed";
import { decodeState, encodeState, missesUpgrades } from "./codec";

const fresh = () => createPilotState(new Date("2026-12-28T12:00:00Z"));

/** A snapshot as PR 7 saved it: rooms 1–6, no room switches, no `upgrades` key. */
function oldSnapshot(edit?: (s: Record<string, unknown>) => void): string {
  const s = JSON.parse(encodeState(fresh())) as Record<string, unknown> & { rooms: Array<Record<string, unknown>> };
  s.rooms = s.rooms.filter((r) => r.number !== 7).map(({ requiresApproval: _a, showBookings: _b, ...r }) => r);
  delete s.upgrades;
  edit?.(s);
  return JSON.stringify(s);
}

describe("pilot snapshot upgrades", () => {
  it("a fresh pilot has the living room, with approval on and visible to all", () => {
    const room = fresh().rooms.find((r) => r.number === 7);
    expect(room).toMatchObject({ name: "Living room", kind: "shared", requiresApproval: true, showBookings: true });
    expect(missesUpgrades(encodeState(fresh()))).toBe(false);
  });

  it("adds the living room once to an old snapshot; old rooms read as no approval", () => {
    const json = oldSnapshot();
    expect(missesUpgrades(json)).toBe(true);
    const state = decodeState(json, fresh(), {});
    expect(state.rooms.map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(state.rooms.filter((r) => r.requiresApproval)).toHaveLength(1);
    expect(state.upgrades).toContain("living-room");
    // Saved and loaded again: not added twice, and the owner's edits stay.
    state.rooms.find((r) => r.number === 7)!.name = "Woonkamer";
    state.rooms.find((r) => r.number === 7)!.requiresApproval = false;
    const again = decodeState(encodeState(state), fresh(), {});
    expect(again.rooms.filter((r) => r.number === 7)).toEqual([expect.objectContaining({ name: "Woonkamer", requiresApproval: false })]);
    expect(missesUpgrades(encodeState(again))).toBe(false);
  });

  it("makes a saved living room events-only once, unless the owner already chose (D62)", () => {
    // Saved after the living room upgrade, before D62: the room has no eventsOnly yet.
    const s = JSON.parse(encodeState(fresh())) as Record<string, unknown> & { rooms: Array<Record<string, unknown>> };
    s.rooms = s.rooms.map(({ eventsOnly: _e, ...r }) => r);
    s.upgrades = ["living-room"];
    expect(missesUpgrades(JSON.stringify(s))).toBe(true);
    const state = decodeState(JSON.stringify(s), fresh(), {});
    expect(state.rooms.find((r) => r.number === 7)?.eventsOnly).toBe(true);
    expect(state.rooms.find((r) => r.number === 1)?.eventsOnly).toBeUndefined();
    // The owner opens it for client sessions again: that stays.
    state.rooms.find((r) => r.number === 7)!.eventsOnly = false;
    expect(decodeState(encodeState(state), fresh(), {}).rooms.find((r) => r.number === 7)?.eventsOnly).toBe(false);
  });

  it("uses the next free number when the owner already made a room 7, and skips an own living room", () => {
    const taken = decodeState(
      oldSnapshot((s) => (s.rooms as unknown[]).push({ id: "own-7", number: 7, name: "Garden room", kind: "shared", active: true, privateTherapistId: null })),
      fresh(),
      {},
    );
    expect(taken.rooms.find((r) => r.name === "Living room")?.number).toBe(8);
    const own = decodeState(
      oldSnapshot((s) => (s.rooms as unknown[]).push({ id: "own-7", number: 7, name: "Woonkamer", kind: "shared", active: true, privateTherapistId: null })),
      fresh(),
      {},
    );
    expect(own.rooms.filter((r) => /living|woonkamer/i.test(r.name))).toHaveLength(1);
  });
});
