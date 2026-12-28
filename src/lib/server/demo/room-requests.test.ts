// Rooms that need the owner's approval (D49–D52): requests, decisions, who-is-in schedule.
import { describe, expect, it } from "vitest";
import { DomainError } from "@/lib/domain/store";
import type { Session } from "@/lib/domain/types";
import { DEMO_IDS, createSeedState } from "./seed";
import { createDemoStore } from "./store";
import { addDays, localToUtcIso, mondayOf, localDateOf } from "./time";

const T0 = Date.parse("2026-11-02T07:30:00Z"); // a Monday morning in Amsterdam
const DAY = 86_400_000;
const LIVING = DEMO_IDS.rooms[7];
const T = DEMO_IDS.therapists;

function setup(start = T0) {
  const clock = { now: start };
  const state = createSeedState(new Date(start));
  const store = createDemoStore(state, { now: () => clock.now });
  return { clock, state, store };
}

const admin = { role: "admin", userId: DEMO_IDS.admin, displayName: "Admin" } satisfies Session;
const as = (therapistId: string): Session => ({ role: "therapist", userId: `user-${therapistId}`, therapistId, displayName: therapistId });

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return "ok";
}

/** A free weekday two weeks out (the seed's living-room bookings are on other days). */
const day = addDays(mondayOf(localDateOf(T0)), 14 + 1); // Tuesday in two weeks

describe("room approval", () => {
  it("seeds a living room that needs approval and shows who is in it", () => {
    const { state } = setup();
    const room = state.rooms.find((r) => r.id === LIVING)!;
    expect(room).toMatchObject({ number: 7, kind: "shared", requiresApproval: true, showBookings: true });
    expect(state.blocks.filter((b) => b.roomId === LIVING && b.status === "requested")).toHaveLength(2);
  });

  it("turns a therapist's reservation into a request, with own times and a note", async () => {
    const { store } = setup();
    const [req] = await store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:30", note: "  Sound bath  " });
    expect(req).toMatchObject({ status: "requested", note: "Sound bath", seriesId: null });
    expect(req.period).toEqual({ start: localToUtcIso(day, "19:00"), end: localToUtcIso(day, "21:30") });
    // Not a block yet: no rent, no client slots, not in the own block list.
    const range = { start: localToUtcIso(day, "00:00"), end: localToUtcIso(addDays(day, 1), "00:00") };
    expect(await store.therapist.listMyBlocks(as(T.gijs), range)).toHaveLength(0);
    expect((await store.therapist.listMyRequests(as(T.gijs))).map((b) => b.id)).toContain(req.id);
    expect((await store.admin.listRoomRequests(admin)).find((r) => r.id === req.id)?.therapistName).toBeTruthy();
  });

  it("keeps a requested time free of others (first come, first served)", async () => {
    const { store } = setup();
    await store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:00" });
    expect(await code(store.therapist.reserveBlock(as(T.daan), { roomId: LIVING, date: day, startTime: "20:00", endTime: "22:00" }))).toBe("block_taken");
    expect(await code(store.therapist.reserveBlock(as(T.daan), { roomId: LIVING, date: day, blockTemplateId: DEMO_IDS.templates.evening }))).toBe("block_taken");
    // The anonymised "taken" list marks it as pending.
    const taken = await store.therapist.listTakenBlocks(as(T.daan), { start: localToUtcIso(day, "00:00"), end: localToUtcIso(addDays(day, 1), "00:00") });
    expect(taken.find((b) => b.roomId === LIVING)).toMatchObject({ mine: false, pending: true });
  });

  it("refuses weekly requests, odd times and own times in ordinary rooms", async () => {
    const { store } = setup();
    const evening = DEMO_IDS.templates.evening;
    expect(await code(store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, blockTemplateId: evening, weekly: true }))).toBe("invalid");
    expect(await code(store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:10", endTime: "21:00" }))).toBe("invalid");
    expect(await code(store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:00", endTime: "19:15" }))).toBe("invalid");
    expect(await code(store.therapist.reserveBlock(as(T.gijs), { roomId: DEMO_IDS.rooms[1], date: day, startTime: "19:00", endTime: "21:00" }))).toBe("invalid");
  });

  it("lets only the admin approve; then it is a reserved block everyone can see", async () => {
    const { store } = setup();
    const [req] = await store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:00", note: "Sound bath" });
    expect(await code(store.admin.decideRoomRequest(as(T.gijs), req.id, { approve: true }))).toBe("forbidden");
    const approved = await store.admin.decideRoomRequest(admin, req.id, { approve: true });
    expect(approved.status).toBe("reserved");
    expect(approved.decidedAt).toBeTruthy();
    expect(await code(store.admin.decideRoomRequest(admin, req.id, { approve: false }))).toBe("invalid");

    const range = { start: localToUtcIso(day, "00:00"), end: localToUtcIso(addDays(day, 1), "00:00") };
    expect((await store.therapist.listMyBlocks(as(T.gijs), range)).map((b) => b.id)).toEqual([req.id]);
    const open = await store.therapist.listOpenRoomBookings(as(T.daan), range);
    expect(open).toEqual([expect.objectContaining({ id: req.id, note: "Sound bath", mine: false })]);
    expect(open[0].therapistName).toContain("Gijs");
  });

  it("an events-only room (the living room) gives no online client slots until the owner allows it (D62)", async () => {
    const { store } = setup();
    expect((await store.admin.listRooms(admin)).find((r) => r.id === LIVING)?.eventsOnly).toBe(true);
    const [req] = await store.therapist.reserveBlock(as(T.daan), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:00" });
    await store.admin.decideRoomRequest(admin, req.id, { approve: true });
    const range = { start: localToUtcIso(day, "00:00"), end: localToUtcIso(addDays(day, 1), "00:00") };
    const inLiving = async () => (await store.public.findSlots("st-daan-60", range)).filter((x) => x.roomId === LIVING);
    expect(await inLiving()).toEqual([]);
    const living = (await store.admin.listRooms(admin)).find((r) => r.id === LIVING)!;
    await store.admin.upsertRoom(admin, { ...living, eventsOnly: false });
    expect((await inLiving()).length).toBeGreaterThan(0);
  });

  it("declines with a reason the therapist sees, and frees the time", async () => {
    const { store } = setup();
    const [req] = await store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:00" });
    await store.admin.decideRoomRequest(admin, req.id, { approve: false, reason: "Workshop that evening" });
    const mine = await store.therapist.listMyRequests(as(T.gijs));
    expect(mine.find((b) => b.id === req.id)).toMatchObject({ status: "declined", declineReason: "Workshop that evening" });
    expect(await code(store.therapist.reserveBlock(as(T.daan), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:00" }))).toBe("ok");
  });

  it("lets the therapist withdraw a waiting request", async () => {
    const { store } = setup();
    const [req] = await store.therapist.reserveBlock(as(T.gijs), { roomId: LIVING, date: day, startTime: "19:00", endTime: "21:00" });
    expect(await code(store.therapist.releaseBlock(as(T.daan), req.id))).toBe("forbidden");
    await store.therapist.releaseBlock(as(T.gijs), req.id);
    expect((await store.therapist.listMyRequests(as(T.gijs))).some((b) => b.id === req.id)).toBe(false);
    expect((await store.admin.listRoomRequests(admin)).some((b) => b.id === req.id && b.status === "requested")).toBe(false);
  });

  it("does not show who is in rooms that are not marked visible", async () => {
    const { store } = setup();
    const range = { start: new Date(T0).toISOString(), end: new Date(T0 + 30 * DAY).toISOString() };
    const open = await store.therapist.listOpenRoomBookings(as(T.gijs), range);
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((b) => b.roomId === LIVING)).toBe(true);
  });

  it("the admin's own assignment needs no approval, and approval is only for shared rooms", async () => {
    const { store } = setup();
    const [b] = await store.admin.assignBlock(admin, { roomId: LIVING, therapistId: T.gijs, blockTemplateId: DEMO_IDS.templates.morning, date: day });
    expect(b.status).toBe("reserved");
    const rooms = await store.admin.listRooms(admin);
    const r3 = rooms.find((r) => r.number === 3)!;
    const saved = await store.admin.upsertRoom(admin, { ...r3, requiresApproval: true, showBookings: true });
    expect(saved).toMatchObject({ requiresApproval: false, showBookings: false });
  });
});
