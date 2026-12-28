import { describe, expect, it } from "vitest";
import type { Session } from "@/lib/domain/types";
import { createMemoryFeedbackStore } from "@/lib/server/feedback/store";
import { checkFeedback, cleanPage, describeDevice } from "./feedback";

const admin: Session = { role: "admin", userId: "a", displayName: "Admin" };
const therapist: Session = { role: "therapist", userId: "t", therapistId: "t1", displayName: "T" };

describe("checkFeedback", () => {
  it("accepts a plain message and drops contact name without e-mail", () => {
    const r = checkFeedback({ kind: "problem", message: "  Button does nothing  ", page: "/nl/therapist/blocks?x=1", locale: "nl", contactName: "Ann", contactEmail: "" });
    expect(r).toEqual({
      ok: true,
      value: { kind: "problem", message: "Button does nothing", page: "/therapist/blocks", locale: "nl", contactName: null, contactEmail: null },
    });
  });

  it("names the fields that need fixing", () => {
    const r = checkFeedback({ kind: "spam", message: "x", locale: "en", contactEmail: "not-an-email" });
    expect(r).toEqual({ ok: false, fields: ["kind", "message", "contactEmail"] });
    expect(checkFeedback({ kind: "idea", message: "a".repeat(2001), locale: "en" }).ok).toBe(false);
  });
});

describe("cleanPage", () => {
  it("keeps only internal paths, without locale, query or hash", () => {
    expect(cleanPage("/en")).toBe("/");
    expect(cleanPage("/en/book/time?therapist=x#top")).toBe("/book/time");
    expect(cleanPage("https://evil.example/")).toBeNull();
    expect(cleanPage("//evil.example")).toBeNull();
    expect(cleanPage("/<script>")).toBeNull();
    expect(cleanPage(42)).toBeNull();
  });
});

describe("describeDevice", () => {
  it("gives a coarse description, never the full user agent", () => {
    expect(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Phone · iOS · Safari");
    expect(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0")).toBe("Computer · Windows · Edge");
    expect(describeDevice(null)).toBeNull();
  });
});

describe("memory feedback store", () => {
  const input = { kind: "idea" as const, message: "Nice", page: null, locale: "en" as const, contactName: null, contactEmail: null, sender: "visitor" as const, device: null };

  it("lets anyone add, only the admin read and update", async () => {
    const store = createMemoryFeedbackStore([]);
    const row = await store.add(input);
    expect(row.status).toBe("new");
    await expect(store.list(therapist)).rejects.toMatchObject({ code: "forbidden" });
    await expect(store.update(therapist, row.id, { status: "fixed" })).rejects.toMatchObject({ code: "forbidden" });
    const updated = await store.update(admin, row.id, { status: "to_fix", note: " Look at this " });
    expect(updated).toMatchObject({ status: "to_fix", note: "Look at this" });
    await expect(store.update(admin, row.id, { status: "bogus" as never })).rejects.toMatchObject({ code: "invalid" });
    expect(await store.list(admin)).toHaveLength(1);
  });

  it("forgets feedback after one year", async () => {
    let now = Date.parse("2027-01-01T10:00:00Z");
    const store = createMemoryFeedbackStore([], () => now);
    await store.add(input);
    now += 364 * 86_400_000;
    expect(await store.list(admin)).toHaveLength(1);
    now += 2 * 86_400_000;
    expect(await store.list(admin)).toHaveLength(0);
  });
});
