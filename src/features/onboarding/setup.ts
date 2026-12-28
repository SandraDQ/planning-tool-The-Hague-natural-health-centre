import "server-only";
import { cookies } from "next/headers";
import type { Session } from "@/lib/domain/types";
import { getStore } from "@/lib/server/data";
import { TOUR_COOKIE, tourHref } from "./tour";

export type SetupStepId = "tour" | "therapies" | "profile" | "services" | "times" | "policy" | "bank" | "payments" | "preview";

export interface SetupStep {
  id: SetupStepId;
  done: boolean;
  /** Where to do it; null when it can't be done yet. */
  href: string | null;
  /** Needed before clients can book (8B); the others help but are optional. */
  essential: boolean;
  /** Not available yet (online payments come with Mollie). */
  later?: boolean;
}

const DAY = 86_400_000;

/** The therapist's setup checklist (8B), worked out from what they have already filled in. */
export async function therapistSetup(session: Session): Promise<{ steps: SetupStep[]; done: number; total: number; slug: string }> {
  const store = getStore().therapist;
  const now = Date.now();
  const [me, services, sessionTypes, rooms, availability, blocks, policy, payout, jar] = await Promise.all([
    store.getMe(session),
    store.listMyServices(session),
    store.listMySessionTypes(session),
    store.listRooms(session),
    store.listAvailability(session),
    store.listMyBlocks(session, { start: new Date(now).toISOString(), end: new Date(now + 56 * DAY).toISOString() }),
    store.getMyPolicy(session),
    store.getMyPayout(session),
    cookies(),
  ]);
  const hasPrivateRoom = rooms.some((r) => r.privateTherapistId === me.id);
  const liveServices = new Set(services.filter((s) => !s.archived).map((s) => s.id));
  const steps: SetupStep[] = [
    // 8B step 1, "Welcome (2-min overview)": the guided tour. Remembered on this device only.
    { id: "tour", essential: false, href: tourHref, done: jar.get(TOUR_COOKIE)?.value === "1" },
    // D49: the therapist chooses their own therapies; each treatment needs one.
    { id: "therapies", essential: true, href: "/therapist/settings/therapies", done: me.therapyIds.length > 0 },
    { id: "profile", essential: false, href: "/therapist/settings/profile", done: Boolean(me.bio.nl.trim() && me.bio.en.trim()) },
    { id: "services", essential: true, href: "/therapist/settings/services", done: sessionTypes.some((st) => liveServices.has(st.serviceId)) },
    {
      id: "times",
      essential: true,
      href: hasPrivateRoom ? "/therapist/settings/availability" : "/therapist/blocks",
      done: hasPrivateRoom ? availability.length > 0 : blocks.some((b) => b.status === "reserved"),
    },
    { id: "policy", essential: true, href: "/therapist/settings/policy", done: policy !== null },
    // D61: where the centre pays out to; saved masked-only for the therapist.
    { id: "bank", essential: true, href: "/therapist/settings/bank", done: payout !== null },
    { id: "payments", essential: true, href: null, done: false, later: true },
    { id: "preview", essential: false, href: `/book/therapist/${encodeURIComponent(me.slug)}`, done: false },
  ];
  const counted = steps.filter((s) => !s.later && s.id !== "preview" && s.id !== "tour");
  return { steps, done: counted.filter((s) => s.done).length, total: counted.length, slug: me.slug };
}
