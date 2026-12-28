// Feedback storage (D49). Its own small store, apart from the main DataStore, so that the
// demo "reset" button never throws away what people sent in. Demo: in memory, lost on
// redeploy. Supabase: table public.feedback (migration 20261228000001_feedback.sql).

import { randomUUID } from "node:crypto";
import { DomainError } from "@/lib/domain/store";
import type { Session } from "@/lib/domain/types";
import {
  FEEDBACK_NOTE_MAX,
  FEEDBACK_RETENTION_DAYS,
  FEEDBACK_STATUSES,
  type CleanFeedback,
  type Feedback,
  type FeedbackSender,
  type FeedbackStatus,
} from "@/lib/feedback/feedback";

export interface FeedbackStore {
  /** Anyone may send. The server fills in sender and device. */
  add(input: CleanFeedback & { sender: FeedbackSender; device: string | null }): Promise<Feedback>;
  /** Admin only. Newest first. Entries past their delete date are left out (and removed). */
  list(session: Session): Promise<Feedback[]>;
  /** Admin only. */
  update(session: Session, id: string, patch: { status?: FeedbackStatus; note?: string }): Promise<Feedback>;
}

const DAY = 86_400_000;
const clone = <T>(x: T): T => structuredClone(x);

function requireAdmin(session: Session | null | undefined) {
  if (!session || session.role !== "admin") throw new DomainError("forbidden");
}

export function createMemoryFeedbackStore(rows: Feedback[] = [], now: () => number = () => Date.now()): FeedbackStore {
  const purge = () => {
    const t = now();
    for (let i = rows.length - 1; i >= 0; i--) if (Date.parse(rows[i].deleteAfter) <= t) rows.splice(i, 1);
  };
  return {
    async add(input) {
      const t = now();
      const row: Feedback = {
        id: randomUUID(),
        createdAt: new Date(t).toISOString(),
        kind: input.kind,
        message: input.message,
        page: input.page,
        sender: input.sender,
        locale: input.locale,
        device: input.device,
        contactName: input.contactName,
        contactEmail: input.contactEmail,
        status: "new",
        note: "",
        updatedAt: new Date(t).toISOString(),
        deleteAfter: new Date(t + FEEDBACK_RETENTION_DAYS * DAY).toISOString(),
      };
      rows.push(row);
      return clone(row);
    },
    async list(session) {
      requireAdmin(session);
      purge();
      return clone(rows).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async update(session, id, patch) {
      requireAdmin(session);
      const row = rows.find((r) => r.id === id);
      if (!row) throw new DomainError("not_found");
      if (patch.status !== undefined) {
        if (!(FEEDBACK_STATUSES as readonly string[]).includes(patch.status)) throw new DomainError("invalid", "Unknown status");
        row.status = patch.status;
      }
      if (patch.note !== undefined) {
        if (typeof patch.note !== "string" || patch.note.length > FEEDBACK_NOTE_MAX) throw new DomainError("invalid", "Note too long");
        row.note = patch.note.trim();
      }
      row.updatedAt = new Date(now()).toISOString();
      return clone(row);
    },
  };
}

/** A few example messages so the admin page is not empty in the demo. */
export function demoFeedbackSeed(at: Date): Feedback[] {
  const t = at.getTime();
  const row = (daysAgo: number, f: Partial<Feedback> & Pick<Feedback, "kind" | "message" | "sender">): Feedback => {
    const created = new Date(t - daysAgo * DAY).toISOString();
    return {
      id: randomUUID(),
      createdAt: created,
      page: null,
      locale: "nl",
      device: null,
      contactName: null,
      contactEmail: null,
      status: "new",
      note: "",
      updatedAt: created,
      deleteAfter: new Date(t - daysAgo * DAY + FEEDBACK_RETENTION_DAYS * DAY).toISOString(),
      ...f,
    };
  };
  return [
    row(1, {
      kind: "problem",
      sender: "therapist",
      page: "/therapist/blocks",
      device: "Phone · iOS · Safari",
      message: "Demo: op mijn telefoon zie ik de knop 'Reserveren' pas als ik helemaal naar beneden scroll.",
    }),
    row(3, {
      kind: "unclear",
      sender: "visitor",
      page: "/book/time",
      device: "Computer · Windows · Edge",
      locale: "en",
      message: "Demo: I wasn't sure whether the times shown are for one session or include a break.",
      contactName: "Demo visitor",
      contactEmail: "visitor@example.com",
    }),
    row(6, {
      kind: "idea",
      sender: "client",
      page: "/account",
      device: "Tablet · Android · Chrome",
      message: "Demo: het zou fijn zijn om een herinnering in mijn eigen agenda te kunnen zetten.",
      status: "to_fix",
      note: "Demo: kalender-link toevoegen aan de bevestiging.",
    }),
  ];
}
