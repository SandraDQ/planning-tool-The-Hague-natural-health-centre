// Pilot store against a real Postgres (D60). Runs only when PILOT_TEST_DATABASE_URL is set,
// e.g. a throwaway local cluster; it drops and recreates the "pilot" schema there.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.PILOT_TEST_DATABASE_URL;
const RT = Symbol.for("thnhc.pilot.runtime");
const POOL = Symbol.for("thnhc.pilot.pool");
const g = globalThis as unknown as Record<symbol, unknown>;
const admin = { role: "admin" as const, userId: "demo-admin", displayName: "Beheer" };

describe.skipIf(!url)("pilot store (Postgres)", () => {
  beforeAll(async () => {
    process.env.PILOT_DATABASE_URL = url;
    process.env.DEMO_SESSION_SECRET = "x".repeat(40);
    const { Pool } = await import("pg");
    const p = new Pool({ connectionString: url });
    await p.query("drop schema if exists pilot cascade");
    await p.end();
  });
  afterAll(async () => {
    const pool = (g[POOL] as { pool: { end(): Promise<void> } } | undefined)?.pool;
    await pool?.end();
  });

  it("starts clean, saves changes and shares them between server instances", async () => {
    const { getPilotStore } = await import("@/lib/server/pilot/runtime");
    const a = getPilotStore();
    expect(await a.admin.listTherapists(admin)).toEqual([]);
    expect((await a.admin.listRooms(admin)).map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const anna = await a.admin.inviteTherapist(admin, { displayName: "Anna Test", email: "anna@example.com", therapyIds: ["therapy-massage"] });

    // A second server instance starts from the database.
    const instanceA = g[RT];
    delete g[RT];
    const b = getPilotStore();
    expect((await b.admin.listTherapists(admin)).map((t) => t.displayName)).toEqual(["Anna Test"]);
    await b.admin.inviteTherapist(admin, { displayName: "Bram Test", email: "bram@example.com", therapyIds: [] });

    // Instance A picks up B's change before making its own.
    g[RT] = instanceA;
    await a.admin.inviteTherapist(admin, { displayName: "Carla Test", email: "carla@example.com", therapyIds: [] });
    delete g[RT];
    const c = getPilotStore();
    expect((await c.admin.listTherapists(admin)).map((t) => t.displayName).sort()).toEqual(["Anna Test", "Bram Test", "Carla Test"]);

    // Bank account: masked for the therapist, full for the admin, refused when mistyped.
    const me = { role: "therapist" as const, userId: `user-${anna.id}`, therapistId: anna.id, displayName: "Anna Test" };
    await expect(c.therapist.setMyPayout(me, { iban: "NL91ABNA0417164301", accountHolder: "A. Test" })).rejects.toThrow();
    const saved = await c.therapist.setMyPayout(me, { iban: "nl91 abna 0417 1643 00", accountHolder: "A. Test" });
    expect(saved.ibanMasked.replace(/\s/g, "")).toBe("NL************4300");
    delete g[RT];
    const d = getPilotStore();
    expect((await d.therapist.getMyPayout(me))?.ibanMasked).toBe(saved.ibanMasked);
    expect((await d.admin.getTherapistPayout(admin, anna.id))?.iban).toBe("NL91ABNA0417164300");
  });

  it("refuses a save on a stale version", async () => {
    const db = await import("@/lib/server/pilot/db");
    const v = (await db.readVersion())!;
    const snap = (await db.readSnapshot())!;
    expect(await db.writeSnapshot(v - 1, snap.json, { add: {}, remove: [] })).toBeNull();
    expect(await db.writeSnapshot(v, snap.json, { add: { r1: new Uint8Array([1, 2, 3]) }, remove: [] })).toBe(v + 1);
    expect(Array.from((await db.readSnapshot())!.files.r1)).toEqual([1, 2, 3]);
  });

  it("drops half-done changes of a call that fails", async () => {
    const { getPilotStore } = await import("@/lib/server/pilot/runtime");
    const s = getPilotStore();
    const before = (await s.admin.listTherapists(admin)).length;
    await expect(s.admin.inviteTherapist(admin, { displayName: "", email: "nope", therapyIds: [] })).rejects.toThrow();
    expect((await s.admin.listTherapists(admin)).length).toBe(before);
  });

  it("personal sign-in links work until a new link is made", async () => {
    const { getPilotStore } = await import("@/lib/server/pilot/runtime");
    const acc = await import("@/lib/server/pilot/accounts");
    const s = getPilotStore();
    const [t] = await s.admin.listTherapists(admin);
    const token = acc.loginLinkToken(t.id, await s.admin.loginLinkVersion(admin, t.id));
    const id = await acc.accountForLinkToken(token);
    expect(id).toBe(`therapist:${t.id}:0`);
    expect((await acc.findPilotAccount(id!))?.therapistId).toBe(t.id);
    expect(await acc.accountForLinkToken(token.slice(0, -2) + "xx")).toBeNull();
    await s.admin.newLoginLink(admin, t.id);
    expect(await acc.accountForLinkToken(token)).toBeNull();
    expect(await acc.findPilotAccount(id!)).toBeNull();
    expect(await acc.findPilotAccount(`therapist:${t.id}:1`)).not.toBeNull();
  });

  it("saved data from before the living room gets it once; room switches and requests are saved", async () => {
    const db = await import("@/lib/server/pilot/db");
    // Write a snapshot as PR 7 saved it: rooms 1–6, no switches, no `upgrades`.
    const snap = (await db.readSnapshot())!;
    const old = JSON.parse(snap.json);
    old.rooms = old.rooms.filter((r: { number: number }) => r.number !== 7).map(({ requiresApproval: _a, showBookings: _b, ...r }: Record<string, unknown>) => r);
    delete old.upgrades;
    expect(await db.writeSnapshot(snap.version, JSON.stringify(old), { add: {}, remove: [] })).toBe(snap.version + 1);

    const { getPilotStore } = await import("@/lib/server/pilot/runtime");
    delete g[RT];
    const s = getPilotStore();
    const rooms = await s.admin.listRooms(admin);
    const living = rooms.find((r) => r.name === "Living room")!;
    expect(living).toMatchObject({ number: 7, requiresApproval: true, showBookings: true, eventsOnly: true });
    // The upgrade is saved with the next call, even a read.
    const stored = JSON.parse((await db.readSnapshot())!.json);
    expect(stored.upgrades).toContain("living-room");
    expect(stored.rooms.filter((r: { number: number }) => r.number === 7)).toHaveLength(1);

    // Switches on an old room are saved.
    const r1 = rooms.find((r) => r.number === 1)!;
    await s.admin.upsertRoom(admin, { ...r1, requiresApproval: true, showBookings: true });

    // A therapist's request and the owner's yes are saved.
    const [t] = await s.admin.listTherapists(admin);
    const me = { role: "therapist" as const, userId: `user-${t.id}`, therapistId: t.id, displayName: t.displayName };
    const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const [req] = await s.therapist.reserveBlock(me, { roomId: living.id, date: day, startTime: "19:00", endTime: "21:00", note: "Workshop" });
    expect(req.status).toBe("requested");
    delete g[RT];
    const s2 = getPilotStore();
    expect((await s2.admin.listRooms(admin)).find((r) => r.number === 1)).toMatchObject({ requiresApproval: true, showBookings: true });
    expect((await s2.admin.listRoomRequests(admin)).map((r) => [r.id, r.status])).toEqual([[req.id, "requested"]]);
    await s2.admin.decideRoomRequest(admin, req.id, { approve: true });
    delete g[RT];
    const s3 = getPilotStore();
    expect((await s3.therapist.listMyRequests(me)).length).toBe(0);
    expect((await s3.admin.listRoomRequests(admin)).find((r) => r.id === req.id)?.status).toBe("reserved");
    expect((await s3.admin.listRooms(admin)).filter((r) => r.name === "Living room")).toHaveLength(1);
  });
});
