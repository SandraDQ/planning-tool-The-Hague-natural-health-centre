// In-memory DataStore for demo mode (D21). Enforces the same rules as the database:
// no overlaps, shared-room appointments inside the therapist's block, blocks with
// bookings cannot be released (D14), 15-minute holds (D5), idempotent payment
// confirmation, snapshots (D6), intake kept apart and never shown to admin.

import { randomUUID } from "node:crypto";
import { DomainError, type DomainErrorCode, type ReserveBlockInput } from "@/lib/domain/store";
import type {
  Appointment,
  BlockTemplate,
  CancellationPolicy,
  Client,
  Id,
  IntakeInput,
  Interval,
  Invoice,
  Locale,
  RentRate,
  RoomBlock,
  Session,
  Slot,
  Therapist,
  TherapistBusiness,
} from "@/lib/domain/types";
import type { AppStore, ManualClientInput } from "../extensions";
import { holdExpiresAt, holdsRoom } from "@/lib/scheduling";
import { createBooksArea } from "./books";
import { insertAppointment, makeAppointment, sessionTypeContext } from "./build";
import { cancellationTerms } from "./cancellation";
import { appointmentMoney, invoicesOf, onDepositPaid, onDepositRefunded, syncFinalInvoice } from "./invoicing";
import { issueRentInvoices, monthBounds, prepareRentRun } from "./rent-run";
import { feedEvents } from "./feeds";
import { feedKey, type FeedSubject } from "../calendar-feed/token";
import { blockConflicts, checkReleaseBlock, checkReserveBlock, findSlots, occupies, roomHasFutureBookings, validateInState } from "./rules";
import { SERIES_HORIZON_WEEKS, materializeSeries } from "./series";
import type { DemoState } from "./state";
import { isValidIban, maskIban, normalizeIban } from "@/lib/iban";
import { createDemoEmailStore } from "./email-store";
import { MINUTE, addDays, mondayOf, contains, isDate, isTime, isValidInterval, iso, isoWeekday, localDateOf, localToUtcIso, ms, overlaps } from "./time";

/** Longest range findSlots / calendars may ask for in one call. */
const MAX_RANGE_DAYS = 62;

type CancelReason = "hold_expired" | "payment_failed" | "therapist" | "client";

const clone = <T>(x: T): T => structuredClone(x);
function fail(code: DomainErrorCode, message?: string): never {
  throw new DomainError(code, message);
}

const isInt = (n: unknown, min = -Infinity, max = Infinity): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
const isText = (s: unknown, max = 2000): s is string => typeof s === "string" && s.trim().length > 0 && s.length <= max;
const isEmail = (s: unknown): s is string => typeof s === "string" && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isLocaleText = (r: unknown, required = true): r is Record<Locale, string> =>
  typeof r === "object" &&
  r !== null &&
  (["nl", "en"] as const).every((l) => {
    const v = (r as Record<string, unknown>)[l];
    return typeof v === "string" && v.length <= 5000 && (!required || v.trim().length > 0);
  });

function checkRange(range: Interval) {
  if (!range || !isValidInterval(range)) fail("invalid", "Invalid range");
  if (ms(range.end) - ms(range.start) > MAX_RANGE_DAYS * 86_400_000) fail("invalid", `Range longer than ${MAX_RANGE_DAYS} days`);
}

function checkClientInput(c: Omit<Client, "id">) {
  if (!c || !isText(c.firstName, 100) || !isText(c.lastName, 100) || !isEmail(c.email) || !isText(c.phone, 40)) {
    fail("invalid", "Name, e-mail and phone are required");
  }
  if (c.locale !== "nl" && c.locale !== "en") fail("invalid", "Unknown locale");
}

export interface DemoStoreOptions {
  /** Clock, injectable for tests. */
  now?: () => number;
}

export function createDemoStore(state: DemoState, options: DemoStoreOptions = {}): AppStore {
  const now = options.now ?? (() => Date.now());
  const cancelReasons: Record<Id, CancelReason> = {};

  // ---------- housekeeping (expire_stale_holds, series horizon) ----------

  function tick() {
    const t = now();
    for (const a of state.appointments) {
      if (a.status === "held" && a.holdExpiresAt && ms(a.holdExpiresAt) <= t) cancel(a, "hold_expired");
    }
    // Week-based, like the seed, so instances started on different days of a week agree.
    const until = addDays(mondayOf(localDateOf(t)), SERIES_HORIZON_WEEKS * 7);
    if (until > state.materializedUntil) {
      for (const s of state.blockSeries) materializeSeries(state, s, until);
      state.materializedUntil = until;
    }
  }

  function cancel(a: Appointment, reason: CancelReason) {
    a.status = "cancelled";
    cancelReasons[a.id] = reason;
    // D18: intake of a booking cancelled before its session starts is purged.
    if (ms(a.session.start) > now()) state.intakes = state.intakes.filter((i) => i.appointmentId !== a.id);
    syncPaperWindow(a.paperWindowId);
  }

  /** A paper window closes once booked and reopens when freed (a "closed" window stays closed). */
  function syncPaperWindow(windowId: Id | null | undefined) {
    if (!windowId) return;
    const w = state.paperWindows.find((p) => p.id === windowId);
    if (!w || w.status === "closed") return;
    const taken = state.appointments.some((a) => occupies(a) && a.paperWindowId === windowId);
    w.status = taken ? "filled" : "open";
  }

  const timeOffOf = (therapistId: Id) => state.timeOff.filter((t) => t.therapistId === therapistId).map((t) => t.period);

  /** New client = no earlier session with this therapist that took place or is still booked. */
  function isNewClient(a: Appointment): boolean {
    return !state.appointments.some(
      (x) =>
        x.id !== a.id &&
        x.clientId === a.clientId &&
        x.therapistId === a.therapistId &&
        ms(x.session.start) < ms(a.session.start) &&
        (x.status === "completed" || x.status === "no_show" || x.status === "confirmed"),
    );
  }

  /** Client cancellation (own account or signed e-mail link): policy frozen at booking (D6), refund, D18 purge. */
  function cancelForClient(a: Appointment) {
    if (!occupies(a)) fail("invalid", "Only held or confirmed appointments can be cancelled");
    if (ms(a.session.start) <= now()) fail("invalid", "The session has already started");
    const depositPaidCents = state.appointmentPayment[a.id] ? a.snapshot.depositCents : 0;
    const terms = cancellationTerms({
      policy: state.appointmentPolicy[a.id] ?? null,
      sessionStart: a.session.start,
      priceCents: a.snapshot.priceCents,
      depositPaidCents,
      newClient: isNewClient(a),
      nowMs: now(),
    });
    cancel(a, "client"); // D18: intake purged (cancelled before the start)
    if (terms.refundCents > 0) {
      state.refunds.push({ id: randomUUID(), appointmentId: a.id, amountCents: terms.refundCents, reason: "client_cancellation" });
      onDepositRefunded(state, a, terms.refundCents, now());
    }
    return { appointment: clone(a), depositPaidCents, ...terms };
  }

  // ---------- authorisation ----------

  function asAdmin(session: Session) {
    tick();
    if (session?.role !== "admin") fail("forbidden");
  }

  function asTherapist(session: Session): Therapist {
    tick();
    if (session?.role !== "therapist" || !session.therapistId) fail("forbidden");
    const me = state.therapists.find((t) => t.id === session.therapistId);
    if (!me) fail("forbidden");
    return me!;
  }

  function asClient(session: Session): Client {
    tick();
    if (session?.role !== "client" || !session.clientId) fail("forbidden");
    const me = state.clients.find((c) => c.id === session.clientId);
    if (!me) fail("forbidden");
    return me!;
  }

  function ownAppointment(me: Therapist, id: Id): Appointment {
    const a = state.appointments.find((x) => x.id === id);
    if (!a) fail("not_found");
    if (a!.therapistId !== me.id) fail("forbidden");
    return a!;
  }

  // ---------- shared helpers ----------

  const newestFirst = (xs: Invoice[]) =>
    [...xs].sort((a, b) => (b.issuedAt ?? "9999").localeCompare(a.issuedAt ?? "9999") || (b.number ?? "").localeCompare(a.number ?? ""));

  /**
   * D26 (review F2): a guest booking always gets its own new client record, even when the
   * e-mail matches an existing client. Linking to an account happens only after the person
   * confirms by magic link (Supabase Auth). A signed-in client books as themselves.
   */
  function bookingClient(input: Omit<Client, "id">, session: Session | null | undefined): Client {
    if (session?.role === "client") return asClient(session);
    checkClientInput(input);
    const client: Client = {
      id: randomUUID(),
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      locale: input.locale,
    };
    state.clients.push(client);
    return client;
  }

  /** Manual (phone/paper) client: only the first name is required (owned by the therapist). */
  function createManualClient(input: ManualClientInput, createdBy: Id): Client {
    if (!input || !isText(input.firstName, 100)) fail("invalid", "First name is required");
    const opt = (v: unknown, max: number) => v === undefined || v === null || (typeof v === "string" && v.length <= max);
    if (!opt(input.lastName, 100) || !opt(input.phone, 40) || !opt(input.email, 254)) fail("invalid", "Invalid client details");
    const email = (input.email ?? "").trim().toLowerCase();
    if (email && !isEmail(email)) fail("invalid", "Invalid e-mail address");
    if (input.locale !== "nl" && input.locale !== "en") fail("invalid", "Unknown locale");
    const client: Client = {
      id: randomUUID(),
      firstName: input.firstName.trim(),
      lastName: (input.lastName ?? "").trim(),
      email,
      phone: (input.phone ?? "").trim(),
      locale: input.locale,
    };
    state.clients.push(client);
    state.clientCreatedBy[client.id] = createdBy;
    return client;
  }

  function checkSlotShape(slot: Slot) {
    if (!slot || typeof slot.therapistId !== "string" || typeof slot.roomId !== "string" || !slot.session || !Number.isFinite(ms(slot.session.start))) {
      fail("invalid", "Invalid slot");
    }
  }

  function blockPeriod(template: BlockTemplate, date: string): Interval {
    return { start: localToUtcIso(date, template.startTime), end: localToUtcIso(date, template.endTime) };
  }

  /**
   * Reserve one block, or a weekly series starting on `date` (therapist or admin).
   * In a room that needs approval, a therapist sends a one-day request instead (D49, D50):
   * status "requested", a block time or own times, and an optional note.
   */
  function createBlocks(therapistId: Id, input: ReserveBlockInput, actor: "therapist" | "admin"): RoomBlock[] {
    const room = state.rooms.find((r) => r.id === input?.roomId);
    if (!room || !room.active || room.kind !== "shared") fail("invalid", "Blocks can only be reserved in an active shared room");
    if (!isDate(input.date)) fail("invalid", "Invalid date");
    const approvalRoom = Boolean(room!.requiresApproval);
    const isRequest = actor === "therapist" && approvalRoom;
    let template: BlockTemplate | undefined;
    let period: Interval;
    if (input.blockTemplateId) {
      template = state.blockTemplates.find((t) => t.id === input.blockTemplateId && t.active);
      if (!template) fail("invalid", "Unknown block time");
      period = blockPeriod(template!, input.date);
    } else {
      // Own times: only in rooms that need approval. One day, 15-minute steps, at least 30 minutes.
      const { startTime, endTime } = input;
      if (!approvalRoom) fail("invalid", "Choose one of the block times");
      if (!isTime(startTime) || !isTime(endTime) || startTime! >= endTime!) fail("invalid", "Invalid times");
      const quarter = (t: string) => Number(t.slice(3, 5)) % 15 === 0;
      if (!quarter(startTime!) || !quarter(endTime!)) fail("invalid", "Use times in steps of 15 minutes");
      period = { start: localToUtcIso(input.date, startTime!), end: localToUtcIso(input.date, endTime!) };
      if (ms(period.end) - ms(period.start) < 30 * MINUTE) fail("invalid", "A booking is at least 30 minutes");
    }
    if (isRequest && input.weekly) fail("invalid", "Requests are for one day at a time");
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) || null : null;
    if (input.note !== undefined && input.note !== null && typeof input.note !== "string") fail("invalid", "Invalid note");
    // Stricter than the engine (which lets admin override): nobody books a block in the past.
    if (actor === "admin" && ms(period!.start) <= now()) fail("invalid", "This date is in the past");
    const code = checkReserveBlock(state, { roomId: room!.id, therapistId, period: period! }, actor, now());
    if (code === "forbidden") fail("forbidden", "This block has already started");
    if (code === "block_taken") fail("block_taken", "Someone else already has this block");
    if (code) fail(code);

    if (!input.weekly || !template) {
      if (input.weekly && !template) fail("invalid", "Weekly blocks need a block time");
      const block: RoomBlock = {
        id: randomUUID(),
        roomId: room!.id,
        therapistId,
        period: period!,
        seriesId: null,
        status: isRequest ? "requested" : "reserved",
        note,
        ...(isRequest ? { requestedAt: iso(now()), decidedAt: null, declineReason: null } : {}),
      };
      state.blocks.push(block);
      return [clone(block)];
    }
    const series = {
      id: randomUUID(),
      roomId: room!.id,
      therapistId,
      weekday: isoWeekday(input.date),
      blockTemplateId: template!.id,
      startsOn: input.date,
      endsOn: null,
    };
    state.blockSeries.push(series);
    const until = input.date > state.materializedUntil ? input.date : state.materializedUntil;
    return clone(materializeSeries(state, series, until));
  }

  function release(block: RoomBlock | undefined, actor: "therapist" | "admin") {
    if (!block) fail("not_found");
    // Expired holds were cancelled by tick() first, as pg_cron does before the DB check.
    const code = checkReleaseBlock(state, block!, actor, now());
    if (code === "block_has_appointments") fail(code, "Move or cancel the bookings in this block first");
    if (code === "forbidden") fail(code, "This block has already started");
    if (code) fail(code, "Block is already released");
    // Open paper windows inside the block go with it (Q3: they must sit inside a block).
    state.paperWindows = state.paperWindows.filter(
      (w) => !(w.status === "open" && w.therapistId === block!.therapistId && w.roomId === block!.roomId && contains(block!.period, w.period)),
    );
    block!.status = "released";
  }

  function checkPolicy(p: Omit<CancellationPolicy, "therapistId">) {
    if (!p || !isInt(p.noticeValue, 0, 720) || (p.noticeUnit !== "hours" && p.noticeUnit !== "business_days")) fail("invalid", "Invalid notice period");
    if (p.feeType === "percent" ? !isInt(p.feeValue, 0, 100) : p.feeType === "fixed" ? !isInt(p.feeValue, 0, 1_000_000) : true) {
      fail("invalid", "Invalid cancellation fee");
    }
    if (typeof p.exemptNewClients !== "boolean" || !isLocaleText(p.text, false)) fail("invalid", "Invalid policy text");
  }

  const publicTherapist = (id: Id) => state.therapists.find((t) => t.id === id && t.bookable);

  // ---------- the store ----------

  return {
    email: createDemoEmailStore(state, { asTherapist, asAdmin }),
    public: {
      async listTherapies() {
        tick();
        return clone(state.therapies.filter((t) => t.active));
      },
      async listBookableTherapists(filter) {
        tick();
        return clone(state.therapists.filter((t) => t.bookable && (!filter?.therapyId || t.therapyIds.includes(filter.therapyId))));
      },
      async getTherapistBySlug(slug) {
        tick();
        return clone(state.therapists.find((t) => t.slug === slug && t.bookable) ?? null);
      },
      async listServices(therapistId) {
        tick();
        if (!publicTherapist(therapistId)) return [];
        return clone(state.services.filter((s) => s.therapistId === therapistId && !s.archived));
      },
      async listSessionTypes(serviceId) {
        tick();
        const service = state.services.find((s) => s.id === serviceId && !s.archived);
        if (!service || !publicTherapist(service.therapistId)) return [];
        return clone(state.sessionTypes.filter((st) => st.serviceId === serviceId));
      },
      async getCancellationPolicy(therapistId) {
        tick();
        if (!publicTherapist(therapistId)) return null;
        return clone(state.policies.find((p) => p.therapistId === therapistId) ?? null);
      },
      async findSlots(sessionTypeId, range) {
        tick();
        checkRange(range);
        const st = state.sessionTypes.find((s) => s.id === sessionTypeId);
        if (!st) fail("not_found", "Session type not found");
        const { sessionType, service, therapist } = sessionTypeContext(state, sessionTypeId);
        if (!therapist.bookable || service.archived) return [];
        return findSlots(state, { therapist, durationMin: sessionType.durationMin, range, nowMs: now() });
      },
    },

    booking: {
      async holdSlot(input) {
        tick();
        const intake: IntakeInput = input?.intake;
        if (!intake || intake.acceptedPolicy !== true || intake.healthDataConsent !== true || !isText(intake.reason, 5000) || typeof intake.newClient !== "boolean") {
          fail("invalid", "Intake form is incomplete");
        }
        checkSlotShape(input.slot);
        if (input.session?.role !== "client") checkClientInput(input.client);
        const { sessionType, service, therapist } = sessionTypeContext(state, input.sessionTypeId);
        if (!therapist.bookable || service.archived) fail("invalid", "This service cannot be booked online");
        if (input.slot.therapistId !== therapist.id) fail("invalid", "Slot belongs to another therapist");

        const start = ms(input.slot.session.start);
        const session = { start: iso(start), end: iso(start + sessionType.durationMin * MINUTE) };
        const paperWindow = therapist.paperCalendar
          ? state.paperWindows.find((p) =>
              input.slot.paperWindowId ? p.id === input.slot.paperWindowId : p.therapistId === therapist.id && p.roomId === input.slot.roomId && contains(p.period, session),
            ) ?? null
          : null;
        if (therapist.paperCalendar && !paperWindow) fail("outside_block", "This time is not available");
        // Database rules first (room layer, overlaps → slot_taken), then the slot rules
        // (working hours, grid, time off): a valid start must be one findSlots offers.
        const { code, roomBlockId } = validateInState(
          state,
          { therapistId: therapist.id, roomId: input.slot.roomId, session, bufferMinutes: therapist.bufferMinutes },
          { nowMs: now(), paperWindow, busy: timeOffOf(therapist.id) },
        );
        if (code === "slot_taken") fail("slot_taken", "Someone just took this time");
        if (code) fail(code === "forbidden" ? "outside_block" : code, "This time is not available");
        const offered = findSlots(state, { therapist, durationMin: sessionType.durationMin, range: { start: session.start, end: iso(start + 1) }, nowMs: now() }).some(
          (s) => s.roomId === input.slot.roomId && ms(s.session.start) === start,
        );
        if (!offered) fail("outside_block", "This time is not available");

        const client = bookingClient(input.client, input.session);
        const appt = makeAppointment(state, {
          sessionTypeId: sessionType.id,
          roomId: input.slot.roomId,
          roomBlockId,
          paperWindowId: paperWindow?.id ?? null,
          clientId: client.id,
          start: session.start,
          status: "held",
          source: "online",
          holdExpiresAt: holdExpiresAt(now()),
        });
        insertAppointment(state, appt);
        syncPaperWindow(appt.paperWindowId);
        state.intakes.push({ appointmentId: appt.id, answers: clone(intake), deleteAfter: null });
        return clone(appt);
      },

      async confirmPayment(appointmentId, paymentId) {
        tick();
        if (!isText(paymentId, 200)) fail("invalid", "Missing payment id");
        const a = state.appointments.find((x) => x.id === appointmentId);
        if (!a) fail("not_found");
        const known = state.appointmentPayment[a!.id];
        if (known) {
          if (known === paymentId) return clone(a!); // webhook retry: idempotent
          fail("invalid", "Appointment is already paid with another payment");
        }
        if (a!.status === "cancelled") fail("hold_expired", "The hold expired before payment");
        if (a!.status !== "held") fail("invalid", "Appointment is not waiting for payment");
        a!.status = "confirmed";
        a!.holdExpiresAt = null;
        state.appointmentPayment[a!.id] = paymentId;
        onDepositPaid(state, a!, now()); // deposit invoice (9.3), e-mailed by the delivery step
        return clone(a!);
      },

      async confirmWithoutDeposit(appointmentId) {
        tick();
        const a = state.appointments.find((x) => x.id === appointmentId);
        if (!a) fail("not_found");
        if (a!.status === "confirmed" && !state.appointmentPayment[a!.id]) return clone(a!); // repeat: idempotent
        if (a!.status === "cancelled") fail("hold_expired", "The hold expired");
        if (a!.status !== "held") fail("invalid", "Appointment is not waiting for confirmation");
        a!.status = "confirmed";
        a!.holdExpiresAt = null;
        return clone(a!);
      },

      async failPayment(appointmentId) {
        tick();
        const a = state.appointments.find((x) => x.id === appointmentId);
        if (!a) fail("not_found");
        if (a!.status === "held") cancel(a!, "payment_failed");
      },

      async cancelWithLink(appointmentId) {
        tick();
        const a = state.appointments.find((x) => x.id === appointmentId);
        if (!a) fail("not_found");
        return cancelForClient(a!);
      },

      async getAppointment(id) {
        tick();
        return clone(state.appointments.find((a) => a.id === id) ?? null);
      },
    },

    therapist: {
      async getMe(session) {
        return clone(asTherapist(session));
      },
      async getMyPayout(session) {
        const me = asTherapist(session);
        const p = (state.payouts ?? {})[me.id];
        return p ? { accountHolder: p.accountHolder, ibanMasked: maskIban(p.iban), updatedAt: p.updatedAt } : null;
      },
      async setMyPayout(session, input) {
        const me = asTherapist(session);
        const accountHolder = typeof input?.accountHolder === "string" ? input.accountHolder.trim() : "";
        if (!accountHolder || accountHolder.length > 120) fail("invalid", "Account holder is required");
        if (typeof input?.iban !== "string" || input.iban.length > 60 || !isValidIban(input.iban)) fail("invalid", "Invalid IBAN");
        const row = { iban: normalizeIban(input.iban), accountHolder, updatedAt: iso(now()) };
        state.payouts ??= {};
        state.payouts[me.id] = row;
        return { accountHolder, ibanMasked: maskIban(row.iban), updatedAt: row.updatedAt };
      },
      async updateMe(session, patch) {
        const me = asTherapist(session);
        const p = patch ?? {};
        if (p.bio !== undefined && !isLocaleText(p.bio, false)) fail("invalid", "Invalid bio");
        // Review F9: same-origin paths only ("/media/x.jpg"), never "//host" or "/\host" (third-party trackers).
        if (p.photoUrl !== undefined && p.photoUrl !== null && !(typeof p.photoUrl === "string" && p.photoUrl.length <= 500 && /^\/(?![/\\])[^\s]*$/.test(p.photoUrl))) {
          fail("invalid", "Invalid photo");
        }
        if (p.publicEmail !== undefined && p.publicEmail !== null && !isEmail(p.publicEmail)) fail("invalid", "Invalid e-mail");
        if (p.bufferMinutes !== undefined && !(isInt(p.bufferMinutes, 0, 240) && p.bufferMinutes % 5 === 0)) fail("invalid", "Buffer must be 0–240 minutes in steps of 5");
        if (p.reminderHours !== undefined && !isInt(p.reminderHours, 0, 168)) fail("invalid", "Invalid reminder time");
        if (p.intakeRetentionDays !== undefined && p.intakeRetentionDays !== null && !isInt(p.intakeRetentionDays, 1, 3650)) fail("invalid", "Invalid retention period");
        for (const k of ["bio", "photoUrl", "publicEmail", "bufferMinutes", "reminderHours", "intakeRetentionDays"] as const) {
          if (p[k] !== undefined) (me as unknown as Record<string, unknown>)[k] = clone(p[k]);
        }
        return clone(me);
      },
      async listMyAppointments(session, range) {
        const me = asTherapist(session);
        checkRange(range);
        return clone(
          state.appointments
            .filter((a) => a.therapistId === me.id && overlaps(a.session, range))
            .sort((a, b) => ms(a.session.start) - ms(b.session.start)),
        );
      },
      async listMyBlocks(session, range) {
        const me = asTherapist(session);
        checkRange(range);
        return clone(
          state.blocks
            .filter((b) => b.therapistId === me.id && b.status === "reserved" && overlaps(b.period, range))
            .sort((a, b) => ms(a.period.start) - ms(b.period.start)),
        );
      },
      async listClients(session, ids) {
        const me = asTherapist(session);
        const wanted = new Set(Array.isArray(ids) ? ids : []);
        const mine = new Set([
          ...state.appointments.filter((a) => a.therapistId === me.id).map((a) => a.clientId),
          ...Object.entries(state.clientCreatedBy)
            .filter(([, by]) => by === me.id)
            .map(([id]) => id),
        ]);
        return clone(state.clients.filter((c) => wanted.has(c.id) && mine.has(c.id)));
      },
      async reserveBlock(session, input) {
        const me = asTherapist(session);
        return createBlocks(me.id, input, "therapist");
      },
      async releaseBlock(session, blockId) {
        const me = asTherapist(session);
        const block = state.blocks.find((b) => b.id === blockId);
        if (block && block.therapistId !== me.id) fail("forbidden");
        // Withdrawing a waiting request frees the time at once (nothing can be booked in it yet).
        if (block?.status === "requested") {
          block.status = "released";
          return;
        }
        release(block, "therapist");
      },
      async addManualBooking(session, input) {
        const me = asTherapist(session);
        checkSlotShape(input?.slot);
        const { sessionType, therapist } = sessionTypeContext(state, input.sessionTypeId);
        if (therapist.id !== me.id) fail("forbidden", "Session type belongs to another therapist");
        if (input.slot.therapistId !== me.id) fail("forbidden");
        const start = ms(input.slot.session.start);
        if (start % MINUTE !== 0) fail("invalid", "Start must be on a whole minute");
        const period = { start: iso(start), end: iso(start + sessionType.durationMin * MINUTE) };
        // D25: time off does not block a manual booking (the therapist decides).
        const { code, roomBlockId } = validateInState(
          state,
          { therapistId: me.id, roomId: input.slot.roomId, session: period, bufferMinutes: me.bufferMinutes },
          { nowMs: now() },
        );
        if (code === "slot_taken") fail(code, "This time overlaps another booking");
        if (code) fail(code);
        // A manual booking inside an open paper window takes that window.
        const w = state.paperWindows.find((p) => p.therapistId === me.id && p.status === "open" && p.roomId === input.slot.roomId && overlaps(p.period, period));
        const client = createManualClient(input.client, me.id);
        const appt = makeAppointment(state, {
          sessionTypeId: sessionType.id,
          roomId: input.slot.roomId,
          roomBlockId,
          paperWindowId: w?.id ?? null,
          clientId: client.id,
          start: period.start,
          status: "confirmed",
          source: "manual",
          holdExpiresAt: null,
        });
        insertAppointment(state, appt);
        syncPaperWindow(appt.paperWindowId);
        return clone(appt);
      },
      async cancelAppointment(session, appointmentId, by) {
        const me = asTherapist(session);
        if (by !== "therapist") fail("invalid");
        const a = ownAppointment(me, appointmentId);
        if (!occupies(a)) fail("invalid", "Only held or confirmed appointments can be cancelled");
        cancel(a, "therapist");
        // A cancellation by the therapist always returns the full paid deposit.
        if (state.appointmentPayment[a.id] && a.snapshot.depositCents > 0) {
          state.refunds.push({ id: randomUUID(), appointmentId: a.id, amountCents: a.snapshot.depositCents, reason: "therapist_cancellation" });
          onDepositRefunded(state, a, a.snapshot.depositCents, now());
        }
        return clone(a);
      },
      async markNoShow(session, appointmentId) {
        const me = asTherapist(session);
        const a = ownAppointment(me, appointmentId);
        if (a.status !== "confirmed" && a.status !== "completed") fail("invalid", "Only confirmed appointments can be marked as no-show");
        if (ms(a.session.start) > now()) fail("invalid", "The session has not started yet");
        a.status = "no_show";
        return clone(a);
      },
      async recordBalancePayment(session, input) {
        const me = asTherapist(session);
        const a = ownAppointment(me, input?.appointmentId);
        if (!["cash", "pin", "transfer", "tikkie"].includes(input.method)) fail("invalid", "Unknown payment method");
        if (!isInt(input.amountCents, 1, 10_000_000)) fail("invalid", "Amount must be a positive number of cents");
        if (!isDate(input.paidOn)) fail("invalid", "Invalid date");
        if (a.status === "held" || a.status === "cancelled") fail("invalid", "This appointment has no balance to pay");
        if (ms(a.session.start) > now()) fail("invalid", "A balance can be recorded once the session has started");
        const payment = { id: randomUUID(), appointmentId: a.id, method: input.method, amountCents: input.amountCents, paidOn: input.paidOn };
        state.balancePayments.push(payment);
        syncFinalInvoice(state, a, now()); // final invoice once paid in full (9.3)
        return clone(payment);
      },
      async listMyServices(session) {
        const me = asTherapist(session);
        return clone(state.services.filter((s) => s.therapistId === me.id));
      },
      async upsertService(session, service) {
        const me = asTherapist(session);
        if (!service || !isLocaleText(service.name) || !isLocaleText(service.description, false)) fail("invalid", "Name is required in Dutch and English");
        if (!me.therapyIds.includes(service.therapyId) || !state.therapies.some((t) => t.id === service.therapyId && t.active)) {
          fail("invalid", "Choose one of your therapies");
        }
        const depositOk =
          service.depositType === "fixed" ? isInt(service.depositValue, 100, 10_000_000) : service.depositType === "percent" ? isInt(service.depositValue, 1, 100) : false;
        if (!depositOk) fail("invalid", "Deposit must be at least € 1, or 1–100%");
        if (typeof service.archived !== "boolean") fail("invalid");
        const fields = {
          therapyId: service.therapyId,
          name: clone(service.name),
          description: clone(service.description),
          depositType: service.depositType,
          depositValue: service.depositValue,
          archived: service.archived,
        };
        if (service.id) {
          const existing = state.services.find((s) => s.id === service.id);
          if (!existing) fail("not_found");
          if (existing!.therapistId !== me.id) fail("forbidden");
          Object.assign(existing!, fields);
          return clone(existing!);
        }
        const created = { id: randomUUID(), therapistId: me.id, ...fields };
        state.services.push(created);
        return clone(created);
      },
      async upsertSessionType(session, st) {
        const me = asTherapist(session);
        const service = state.services.find((s) => s.id === st?.serviceId);
        if (!service) fail("not_found", "Service not found");
        if (service!.therapistId !== me.id) fail("forbidden");
        if (!isLocaleText(st.name)) fail("invalid", "Name is required in Dutch and English");
        if (!(isInt(st.durationMin, 5, 720) && st.durationMin % 5 === 0)) fail("invalid", "Duration must be in steps of 5 minutes");
        if (!isInt(st.priceCents, 0, 10_000_000)) fail("invalid", "Invalid price");
        const fields = { serviceId: service!.id, name: clone(st.name), durationMin: st.durationMin, priceCents: st.priceCents };
        if (st.id) {
          const existing = state.sessionTypes.find((x) => x.id === st.id);
          if (!existing) fail("not_found");
          const owner = state.services.find((s) => s.id === existing!.serviceId);
          if (owner?.therapistId !== me.id) fail("forbidden");
          Object.assign(existing!, fields); // booked appointments keep their snapshot (D6)
          return clone(existing!);
        }
        const created = { id: randomUUID(), ...fields };
        state.sessionTypes.push(created);
        return clone(created);
      },
      async listAvailability(session) {
        const me = asTherapist(session);
        return clone(state.availability.filter((r) => r.therapistId === me.id));
      },
      async setAvailability(session, rules) {
        const me = asTherapist(session);
        if (!Array.isArray(rules)) fail("invalid");
        for (const r of rules) {
          if (!isInt(r?.weekday, 1, 7) || !isTime(r.startTime) || !isTime(r.endTime) || r.startTime >= r.endTime) fail("invalid", "Invalid working hours");
        }
        for (const a of rules) {
          for (const b of rules) {
            if (a !== b && a.weekday === b.weekday && a.startTime < b.endTime && b.startTime < a.endTime) fail("invalid", "Working hours overlap");
          }
        }
        state.availability = state.availability.filter((r) => r.therapistId !== me.id);
        const created = rules.map((r) => ({ id: randomUUID(), therapistId: me.id, weekday: r.weekday, startTime: r.startTime, endTime: r.endTime }));
        state.availability.push(...created);
        return clone(created);
      },
      async addTimeOff(session, period, note) {
        const me = asTherapist(session);
        if (!period || !isValidInterval(period)) fail("invalid", "Invalid period");
        if (note !== undefined && typeof note !== "string") fail("invalid");
        const row = { id: randomUUID(), therapistId: me.id, period: { start: iso(ms(period.start)), end: iso(ms(period.end)) }, note: note?.slice(0, 500) || null };
        state.timeOff.push(row);
        return clone(row);
      },
      async getMyPolicy(session) {
        const me = asTherapist(session);
        return clone(state.policies.find((p) => p.therapistId === me.id) ?? null);
      },
      async setMyPolicy(session, policy) {
        const me = asTherapist(session);
        checkPolicy(policy);
        const row: CancellationPolicy = { ...clone(policy), therapistId: me.id };
        state.policies = [...state.policies.filter((p) => p.therapistId !== me.id), row];
        return clone(row);
      },
      async getMyBusiness(session) {
        const me = asTherapist(session);
        return clone(state.business.find((b) => b.therapistId === me.id) ?? null);
      },
      async listRooms(session) {
        const me = asTherapist(session);
        return state.rooms
          .filter((r) => r.active)
          .map((r) => ({ ...clone(r), privateTherapistId: r.privateTherapistId === me.id ? me.id : null }));
      },
      async listBlockTemplates(session) {
        asTherapist(session);
        return clone(state.blockTemplates.filter((t) => t.active));
      },
      async listTakenBlocks(session, range) {
        const me = asTherapist(session);
        checkRange(range);
        const shared = new Set(state.rooms.filter((r) => r.kind === "shared").map((r) => r.id));
        return state.blocks
          .filter((b) => holdsRoom(b) && shared.has(b.roomId) && overlaps(b.period, range))
          .sort((a, b) => ms(a.period.start) - ms(b.period.start))
          .map((b) => ({ id: b.id, roomId: b.roomId, period: clone(b.period), mine: b.therapistId === me.id, pending: b.status === "requested" }));
      },
      async listMyRequests(session) {
        const me = asTherapist(session);
        return clone(
          state.blocks
            .filter((b) => b.therapistId === me.id && (b.status === "requested" || (b.status === "declined" && b.decidedAt)) && ms(b.period.end) > now())
            .sort((a, b) => ms(a.period.start) - ms(b.period.start)),
        );
      },
      async listOpenRoomBookings(session, range) {
        const me = asTherapist(session);
        checkRange(range);
        // D51: only rooms the admin marked "everyone can see who is booked". Name and note, nothing else.
        const open = new Set(state.rooms.filter((r) => r.active && r.kind === "shared" && r.showBookings).map((r) => r.id));
        const nameOf = new Map(state.therapists.map((t) => [t.id, t.displayName]));
        return state.blocks
          .filter((b) => b.status === "reserved" && open.has(b.roomId) && overlaps(b.period, range))
          .sort((a, b) => ms(a.period.start) - ms(b.period.start))
          .map((b) => ({
            id: b.id,
            roomId: b.roomId,
            period: clone(b.period),
            therapistName: nameOf.get(b.therapistId) ?? "—",
            note: b.note ?? null,
            mine: b.therapistId === me.id,
          }));
      },
      // ----- extras (see ../extensions.ts) -----
      async setMyTherapies(session, therapyIds) {
        const me = asTherapist(session);
        if (!Array.isArray(therapyIds) || therapyIds.length > 50 || !therapyIds.every((id) => typeof id === "string")) fail("invalid");
        const wanted = [...new Set(therapyIds)];
        // Only therapies the centre shows; ones already chosen stay allowed even if the centre hid them since.
        if (!wanted.every((id) => state.therapies.some((t) => t.id === id && (t.active || me.therapyIds.includes(id))))) fail("invalid", "Unknown therapy");
        const inUse = state.services.filter((s) => s.therapistId === me.id && !s.archived).map((s) => s.therapyId);
        if (!inUse.every((id) => wanted.includes(id))) fail("invalid", "A therapy that one of your treatments uses can't be removed");
        me.therapyIds = wanted;
        if (me.onboardingStatus === "invited") me.onboardingStatus = "in_progress";
        return clone(me);
      },
      async whoIsWhere(session, range) {
        const me = asTherapist(session);
        checkRange(range);
        const rooms = state.rooms.filter((r) => r.active).sort((a, b) => a.number - b.number);
        const shared = new Set(rooms.filter((r) => r.kind === "shared").map((r) => r.id));
        // Colleagues who have started; an invited therapist who hasn't logged in yet isn't shown to others.
        const people = state.therapists.filter((t) => t.id === me.id || t.onboardingStatus !== "invited");
        return {
          rooms: clone(rooms),
          colleagues: people
            .map((t) => ({
              id: t.id,
              displayName: t.displayName,
              therapyIds: [...t.therapyIds],
              privateRoomIds: rooms.filter((r) => r.kind === "private" && r.privateTherapistId === t.id).map((r) => r.id),
              me: t.id === me.id,
            }))
            .sort((a, b) => a.displayName.localeCompare(b.displayName)),
          blocks: state.blocks
            .filter((b) => b.status === "reserved" && shared.has(b.roomId) && overlaps(b.period, range))
            .sort((a, b) => ms(a.period.start) - ms(b.period.start))
            .map((b) => ({ id: b.id, roomId: b.roomId, period: clone(b.period), therapistId: b.therapistId })),
        };
      },
      async listMySessionTypes(session) {
        const me = asTherapist(session);
        const own = new Set(state.services.filter((s) => s.therapistId === me.id).map((s) => s.id));
        return clone(state.sessionTypes.filter((st) => own.has(st.serviceId)));
      },
      async listMyTimeOff(session) {
        const me = asTherapist(session);
        return clone(state.timeOff.filter((t) => t.therapistId === me.id));
      },
      async deleteTimeOff(session, timeOffId) {
        const me = asTherapist(session);
        const row = state.timeOff.find((t) => t.id === timeOffId);
        if (!row) fail("not_found");
        if (row!.therapistId !== me.id) fail("forbidden");
        state.timeOff = state.timeOff.filter((t) => t.id !== timeOffId);
      },
      async listBalancePayments(session, appointmentIds) {
        const me = asTherapist(session);
        const wanted = new Set(Array.isArray(appointmentIds) ? appointmentIds : []);
        const own = new Set(state.appointments.filter((a) => a.therapistId === me.id && wanted.has(a.id)).map((a) => a.id));
        return clone(state.balancePayments.filter((p) => own.has(p.appointmentId)).sort((a, b) => a.paidOn.localeCompare(b.paidOn)));
      },
      async readIntake(session, appointmentId) {
        const me = asTherapist(session);
        ownAppointment(me, appointmentId);
        return clone(state.intakes.find((i) => i.appointmentId === appointmentId)?.answers ?? null);
      },
      async listMyPaperWindows(session) {
        const me = asTherapist(session);
        return clone(state.paperWindows.filter((w) => w.therapistId === me.id));
      },
      async listMyInvoices(session, filter) {
        const me = asTherapist(session);
        if (filter?.from !== undefined && !isDate(filter.from)) fail("invalid");
        if (filter?.to !== undefined && !isDate(filter.to)) fail("invalid");
        return clone(
          newestFirst(
            state.invoices.filter((i) => {
              if (i.status !== "issued" || i.sellerType !== "therapist" || i.sellerTherapistId !== me.id) return false;
              const day = localDateOf(ms(i.issuedAt!));
              return (!filter?.from || day >= filter.from) && (!filter?.to || day < filter.to);
            }),
          ),
        );
      },
      async listAppointmentInvoices(session, appointmentIds) {
        const me = asTherapist(session);
        if (!Array.isArray(appointmentIds) || appointmentIds.length > 500) fail("invalid");
        const ids = new Set(appointmentIds);
        return clone(
          newestFirst(state.invoices.filter((i) => i.status === "issued" && i.sellerTherapistId === me.id && i.appointmentId && ids.has(i.appointmentId))),
        );
      },
      async listMyRentInvoices(session) {
        const me = asTherapist(session);
        return clone(newestFirst(state.invoices.filter((i) => i.kind === "room_rent" && i.status === "issued" && i.buyerTherapistId === me.id)));
      },
      async listOutstanding(session) {
        const me = asTherapist(session);
        const t = now();
        return state.appointments
          .filter((a) => a.therapistId === me.id && (a.status === "confirmed" || a.status === "completed") && ms(a.session.start) <= t)
          .map((a) => {
            const money = appointmentMoney(state, a);
            const client = state.clients.find((c) => c.id === a.clientId);
            return {
              appointment: clone(a),
              clientName: client ? `${client.firstName} ${client.lastName}`.trim() : "",
              clientEmail: client?.email || null,
              priceCents: money.priceCents,
              depositPaidCents: money.depositPaidCents,
              balancePaidCents: money.balancePaidCents,
              dueCents: money.dueCents,
              finalInvoice: clone(invoicesOf(state, a.id).find((i) => i.kind === "final") ?? null),
            };
          })
          .filter((row) => row.dueCents > 0)
          .sort((x, y) => ms(x.appointment.session.start) - ms(y.appointment.session.start));
      },
      async sendFinalInvoice(session, appointmentId) {
        const me = asTherapist(session);
        const a = ownAppointment(me, appointmentId);
        if (a.status !== "confirmed" && a.status !== "completed") fail("invalid", "Only sessions that took place get an invoice");
        if (ms(a.session.start) > now()) fail("invalid", "The session has not started yet");
        const inv = syncFinalInvoice(state, a, now(), { send: true });
        if (!inv) fail("invalid", "Nothing left to invoice: the deposit covered the whole price");
        return clone(inv!);
      },
    },

    admin: {
      async getTherapistPayout(session, therapistId) {
        asAdmin(session);
        const p = (state.payouts ?? {})[therapistId];
        return p ? { ...p } : null;
      },
      async loginLinkVersion(session, therapistId) {
        asAdmin(session);
        if (!state.therapists.some((t) => t.id === therapistId)) fail("not_found");
        return (state.loginLinkVersion ?? {})[therapistId] ?? 0;
      },
      async newLoginLink(session, therapistId) {
        asAdmin(session);
        if (!state.therapists.some((t) => t.id === therapistId)) fail("not_found");
        state.loginLinkVersion ??= {};
        state.loginLinkVersion[therapistId] = (state.loginLinkVersion[therapistId] ?? 0) + 1;
        return state.loginLinkVersion[therapistId];
      },
      async listRooms(session) {
        asAdmin(session);
        return clone([...state.rooms].sort((a, b) => a.number - b.number));
      },
      async upsertRoom(session, room) {
        asAdmin(session);
        if (!room || !isInt(room.number, 1, 999) || !isText(room.name, 100) || (room.kind !== "private" && room.kind !== "shared") || typeof room.active !== "boolean") {
          fail("invalid", "Invalid room");
        }
        const privateTherapistId = room.kind === "private" ? room.privateTherapistId ?? null : null;
        if (privateTherapistId && !state.therapists.some((t) => t.id === privateTherapistId)) fail("invalid", "Unknown therapist");
        if (state.rooms.some((r) => r.number === room.number && r.id !== room.id)) fail("invalid", "Room number already in use");
        for (const flag of [room.requiresApproval, room.showBookings, room.eventsOnly]) {
          if (flag !== undefined && typeof flag !== "boolean") fail("invalid", "Invalid room");
        }
        // Approval and "everyone sees who is booked" are for shared rooms only.
        const shared = room.kind === "shared";
        const fields = {
          number: room.number,
          name: room.name.trim(),
          kind: room.kind,
          active: room.active,
          privateTherapistId,
          requiresApproval: shared && Boolean(room.requiresApproval),
          showBookings: shared && Boolean(room.showBookings),
          eventsOnly: shared && Boolean(room.eventsOnly),
        };
        if (room.id) {
          const existing = state.rooms.find((r) => r.id === room.id);
          if (!existing) fail("not_found");
          const layerChanges =
            existing!.kind !== fields.kind || existing!.privateTherapistId !== fields.privateTherapistId || (existing!.active && !fields.active);
          // D14: a room with future bookings cannot be made private, reassigned or deactivated.
          if (layerChanges && roomHasFutureBookings(state, existing!.id, now())) {
            fail("block_has_appointments", "Move or cancel this room's future bookings first");
          }
          if (existing!.kind === "shared" && fields.kind === "private") {
            const futureBlocks = state.blocks.some((b) => b.roomId === existing!.id && holdsRoom(b) && ms(b.period.end) > now());
            if (futureBlocks) fail("invalid", "Release this room's future blocks first");
          }
          Object.assign(existing!, fields);
          return clone(existing!);
        }
        const created = { id: randomUUID(), ...fields };
        state.rooms.push(created);
        return clone(created);
      },
      async listBlockTemplates(session) {
        asAdmin(session);
        return clone([...state.blockTemplates].sort((a, b) => a.startTime.localeCompare(b.startTime)));
      },
      async upsertBlockTemplate(session, t) {
        asAdmin(session);
        if (!t || !isTime(t.startTime) || !isTime(t.endTime) || t.startTime >= t.endTime || typeof t.active !== "boolean") fail("invalid", "Invalid block time");
        if (state.blockTemplates.some((x) => x.id !== t.id && x.startTime === t.startTime && x.endTime === t.endTime)) fail("invalid", "This block time already exists");
        const fields = { startTime: t.startTime, endTime: t.endTime, active: t.active };
        if (t.id) {
          const existing = state.blockTemplates.find((x) => x.id === t.id);
          if (!existing) fail("not_found");
          Object.assign(existing!, fields); // existing blocks keep their times
          return clone(existing!);
        }
        const created = { id: randomUUID(), ...fields };
        state.blockTemplates.push(created);
        return clone(created);
      },
      async listTherapists(session) {
        asAdmin(session);
        return clone(state.therapists);
      },
      async inviteTherapist(session, input) {
        asAdmin(session);
        if (!input || !isText(input.displayName, 120) || !isEmail(input.email) || !Array.isArray(input.therapyIds)) fail("invalid", "Name and e-mail are required");
        if (!input.therapyIds.every((id) => state.therapies.some((t) => t.id === id))) fail("invalid", "Unknown therapy");
        const email = input.email.trim().toLowerCase();
        if (Object.values(state.therapistLoginEmails).includes(email)) fail("invalid", "This e-mail address is already invited");
        const base = input.displayName.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "therapeut";
        let slug = base;
        for (let i = 2; state.therapists.some((t) => t.slug === slug); i++) slug = `${base}-${i}`;
        const therapist: Therapist = {
          id: randomUUID(),
          slug,
          displayName: input.displayName.trim(),
          bio: { nl: "", en: "" },
          photoUrl: null,
          publicEmail: null,
          therapyIds: [...new Set(input.therapyIds)],
          bookable: false,
          paperCalendar: false,
          bufferMinutes: 0,
          reminderHours: 24,
          intakeRetentionDays: null,
          onboardingStatus: "invited",
        };
        state.therapists.push(therapist);
        state.therapistLoginEmails[therapist.id] = email; // demo: no e-mail is sent
        return clone(therapist);
      },
      async updateTherapist(session, id, patch) {
        asAdmin(session);
        const t = state.therapists.find((x) => x.id === id);
        if (!t) fail("not_found");
        const p = patch ?? {};
        if (p.displayName !== undefined && !isText(p.displayName, 120)) fail("invalid", "Invalid name");
        if (p.therapyIds !== undefined && !(Array.isArray(p.therapyIds) && p.therapyIds.every((x) => state.therapies.some((th) => th.id === x)))) {
          fail("invalid", "Unknown therapy");
        }
        if (p.paperCalendar !== undefined && typeof p.paperCalendar !== "boolean") fail("invalid");
        if (p.bookable !== undefined && typeof p.bookable !== "boolean") fail("invalid");
        if (p.displayName !== undefined) t!.displayName = p.displayName.trim();
        if (p.therapyIds !== undefined) t!.therapyIds = [...new Set(p.therapyIds)];
        if (p.paperCalendar !== undefined) t!.paperCalendar = p.paperCalendar;
        if (p.bookable !== undefined) t!.bookable = p.bookable;
        return clone(t!);
      },
      async getBusiness(session, therapistId) {
        asAdmin(session);
        return clone(state.business.find((b) => b.therapistId === therapistId) ?? null);
      },
      async setBusiness(session, business) {
        asAdmin(session);
        if (!business || !state.therapists.some((t) => t.id === business.therapistId)) fail("not_found", "Unknown therapist");
        if (!isText(business.legalName, 200) || typeof business.kor !== "boolean") fail("invalid", "Legal name is required");
        const optional = (v: unknown) => v === null || (typeof v === "string" && v.length <= 300);
        if (![business.tradeName, business.address, business.kvk, business.btwNumber].every(optional)) fail("invalid");
        const btwTreatment = business.btwTreatment ?? "exempt";
        if (!["21", "9", "exempt"].includes(btwTreatment)) fail("invalid", "Unknown BTW treatment");
        const exemptionGround = business.exemptionGround ?? null;
        if (!optional(exemptionGround)) fail("invalid");
        // Review F10: store only the known fields (no mass assignment).
        const row: TherapistBusiness = {
          therapistId: business.therapistId,
          legalName: business.legalName.trim(),
          tradeName: business.tradeName,
          address: business.address,
          kvk: business.kvk,
          btwNumber: business.btwNumber,
          kor: business.kor,
          btwTreatment,
          exemptionGround: btwTreatment === "exempt" ? exemptionGround?.trim() || null : null,
        };
        state.business = [...state.business.filter((b) => b.therapistId !== row.therapistId), row];
        return clone(row);
      },
      async listTherapies(session) {
        asAdmin(session);
        return clone(state.therapies);
      },
      async upsertTherapy(session, t) {
        asAdmin(session);
        if (!t || !isLocaleText(t.name) || typeof t.active !== "boolean") fail("invalid", "Name is required in Dutch and English");
        if (t.id) {
          const existing = state.therapies.find((x) => x.id === t.id);
          if (!existing) fail("not_found");
          existing!.name = clone(t.name);
          existing!.active = t.active;
          return clone(existing!);
        }
        const created = { id: randomUUID(), name: clone(t.name), active: t.active };
        state.therapies.push(created);
        return clone(created);
      },
      async listRentRates(session) {
        asAdmin(session);
        return clone(state.rentRates);
      },
      async upsertRentRate(session, rate) {
        asAdmin(session);
        if (!rate || (rate.pricingMode !== "fixed_monthly" && rate.pricingMode !== "per_block")) fail("invalid", "Invalid pricing mode");
        if (rate.roomId !== null && !state.rooms.some((r) => r.id === rate.roomId)) fail("invalid", "Unknown room");
        if (rate.roomId === null && rate.pricingMode !== "per_block") fail("invalid", "The default rate is a per-block rate");
        if (!isInt(rate.amountCents, 0, 100_000_000)) fail("invalid", "Invalid amount");
        if (!["21", "9", "exempt"].includes(rate.btwTreatment)) fail("invalid", "Invalid BTW treatment");
        if (!isDate(rate.validFrom) || (rate.validTo !== null && (!isDate(rate.validTo) || rate.validTo < rate.validFrom))) fail("invalid", "Invalid dates");
        const end = (r: Pick<RentRate, "validTo">) => r.validTo ?? "9999-12-31";
        const clash = state.rentRates.some(
          (r) => r.id !== rate.id && r.roomId === rate.roomId && r.validFrom <= end(rate) && rate.validFrom <= end(r),
        );
        if (clash) fail("invalid", "Rates of the same room may not overlap in time");
        const fields = {
          roomId: rate.roomId,
          pricingMode: rate.pricingMode,
          amountCents: rate.amountCents,
          btwTreatment: rate.btwTreatment,
          validFrom: rate.validFrom,
          validTo: rate.validTo,
        };
        if (rate.id) {
          const existing = state.rentRates.find((r) => r.id === rate.id);
          if (!existing) fail("not_found");
          Object.assign(existing!, fields);
          return clone(existing!);
        }
        const created = { id: randomUUID(), ...fields };
        state.rentRates.push(created);
        return clone(created);
      },
      async getRentSettings(session) {
        asAdmin(session);
        return clone(state.rentSettings);
      },
      async setRentSettings(session, s) {
        asAdmin(session);
        if (!s || !isInt(s.billingDay, 1, 28) || !isInt(s.paymentTermDays, 0, 90) || typeof s.autoSend !== "boolean") fail("invalid", "Invalid rent settings");
        state.rentSettings = { billingDay: s.billingDay, paymentTermDays: s.paymentTermDays, autoSend: s.autoSend };
        return clone(state.rentSettings);
      },
      async roomGrid(session, range) {
        asAdmin(session);
        checkRange(range);
        // Appointments carry no intake: intake lives in state.intakes and is never read here.
        return clone({
          rooms: [...state.rooms].sort((a, b) => a.number - b.number),
          blocks: state.blocks.filter((b) => b.status === "reserved" && overlaps(b.period, range)),
          appointments: state.appointments
            .filter((a) => a.status !== "cancelled" && overlaps(a.session, range))
            .map((a) => ({ ...a, clientFirstName: state.clients.find((c) => c.id === a.clientId)?.firstName ?? null })),
        });
      },
      async listBlockSeries(session) {
        asAdmin(session);
        return clone(state.blockSeries);
      },
      async assignBlock(session, input) {
        asAdmin(session);
        if (!state.therapists.some((t) => t.id === input?.therapistId)) fail("invalid", "Unknown therapist");
        return createBlocks(input.therapistId, input, "admin");
      },
      async releaseBlock(session, blockId) {
        asAdmin(session);
        release(state.blocks.find((b) => b.id === blockId), "admin");
      },
      async openPaperWindow(session, input) {
        asAdmin(session);
        const therapist = state.therapists.find((t) => t.id === input?.therapistId);
        if (!therapist) fail("invalid", "Unknown therapist");
        if (!therapist!.paperCalendar) fail("invalid", "This therapist does not use a paper calendar");
        const room = state.rooms.find((r) => r.id === input.roomId && r.active);
        if (!room) fail("invalid", "Room is not available");
        if (!input.period || !isValidInterval(input.period)) fail("invalid", "Invalid period");
        const period = { start: iso(ms(input.period.start)), end: iso(ms(input.period.end)) };
        if (ms(period.start) <= now()) fail("invalid", "The window must be in the future");
        if (room!.kind === "shared") {
          if (!state.blocks.some((b) => b.status === "reserved" && b.therapistId === therapist!.id && b.roomId === room!.id && contains(b.period, period))) {
            fail("outside_block", "The window must lie inside a block this therapist holds");
          }
        } else if (room!.privateTherapistId !== therapist!.id) {
          fail("outside_block", "This private room is not assigned to the therapist");
        }
        if (state.paperWindows.some((w) => w.status !== "closed" && w.therapistId === therapist!.id && overlaps(w.period, period))) fail("invalid", "Overlaps another window");
        const w = { id: randomUUID(), therapistId: therapist!.id, roomId: room!.id, period, status: "open" as const };
        state.paperWindows.push(w);
        return clone(w);
      },
      async listPaperWindows(session, filter) {
        asAdmin(session);
        return clone(
          state.paperWindows
            .filter((w) => !filter?.therapistId || w.therapistId === filter.therapistId)
            .sort((a, b) => ms(a.period.start) - ms(b.period.start)),
        );
      },
      async closePaperWindow(session, windowId) {
        asAdmin(session);
        const w = state.paperWindows.find((x) => x.id === windowId);
        if (!w) fail("not_found");
        if (w!.status === "filled") fail("invalid", "This window is already booked");
        w!.status = "closed";
        return clone(w!);
      },
      async listRoomRequests(session) {
        asAdmin(session);
        const nameOf = new Map(state.therapists.map((t) => [t.id, t.displayName]));
        const since = now() - 30 * 86_400_000;
        const waiting = state.blocks
          .filter((b) => b.status === "requested" && ms(b.period.end) > now())
          .sort((a, b) => ms(a.period.start) - ms(b.period.start));
        const decided = state.blocks
          .filter((b) => b.decidedAt && ms(b.decidedAt) >= since && (b.status === "reserved" || b.status === "declined" || b.status === "released"))
          .sort((a, b) => ms(b.decidedAt!) - ms(a.decidedAt!));
        return clone([...waiting, ...decided].map((b) => ({ ...b, therapistName: nameOf.get(b.therapistId) ?? "—" })));
      },
      async decideRoomRequest(session, blockId, input) {
        asAdmin(session);
        const block = state.blocks.find((b) => b.id === blockId);
        if (!block) fail("not_found");
        if (block!.status !== "requested") fail("invalid", "This request was already decided or withdrawn");
        if (typeof input?.approve !== "boolean") fail("invalid");
        if (input.reason !== undefined && input.reason !== null && (typeof input.reason !== "string" || input.reason.length > 300)) {
          fail("invalid", "The reason is too long");
        }
        if (input.approve) {
          if (ms(block!.period.start) <= now()) fail("invalid", "This request is in the past");
          if (blockConflicts(state, block!.roomId, block!.period, block!.id)) fail("block_taken", "Someone else already has this time");
          block!.status = "reserved";
          block!.declineReason = null;
        } else {
          block!.status = "declined";
          block!.declineReason = input.reason?.trim() || null;
        }
        block!.decidedAt = iso(now());
        return clone(block!);
      },
      async listRentInvoices(session, month) {
        asAdmin(session);
        if (month !== undefined && !isDate(month)) fail("invalid");
        const first = month ? monthBounds(month).first : null;
        return clone(newestFirst(state.invoices.filter((i) => i.kind === "room_rent" && (!first || i.rentMonth === first))));
      },
      async prepareRentInvoices(session, month) {
        asAdmin(session);
        if (!isDate(month)) fail("invalid");
        return clone(prepareRentRun(state, month, now()));
      },
      async sendRentInvoices(session, invoiceIds) {
        asAdmin(session);
        if (!Array.isArray(invoiceIds) || invoiceIds.length === 0 || invoiceIds.length > 200) fail("invalid");
        return clone(issueRentInvoices(state, invoiceIds, now()));
      },
      async setRentInvoicePaid(session, invoiceId, paidOn) {
        asAdmin(session);
        const inv = state.invoices.find((i) => i.id === invoiceId && i.kind === "room_rent");
        if (!inv) fail("not_found");
        if (inv!.status !== "issued") fail("invalid", "Send the invoice first");
        if (paidOn !== null && (!isDate(paidOn) || paidOn > localDateOf(now()))) fail("invalid", "Invalid payment date");
        inv!.paidCents = paidOn ? inv!.totalCents : 0;
        inv!.paidOn = paidOn;
        return clone(inv!);
      },
    },

    client: {
      async getMe(session) {
        return clone(asClient(session));
      },
      async listMyAppointments(session) {
        const me = asClient(session);
        return clone(state.appointments.filter((a) => a.clientId === me.id).sort((a, b) => ms(b.session.start) - ms(a.session.start)));
      },
      async cancelAppointment(session, appointmentId, by) {
        const me = asClient(session);
        if (by !== "client") fail("invalid");
        const a = state.appointments.find((x) => x.id === appointmentId);
        if (!a) fail("not_found");
        if (a!.clientId !== me.id) fail("forbidden");
        return cancelForClient(a!);
      },
      async listMyInvoices(session) {
        const me = asClient(session);
        return clone(newestFirst(state.invoices.filter((i) => i.status === "issued" && i.buyerClientId === me.id)));
      },
    },

    books: createBooksArea(state, { now, tick }),

    invoices: {
      async getForViewer(session, invoiceId) {
        tick();
        const inv = state.invoices.find((i) => i.id === invoiceId && i.status === "issued");
        const allowed =
          !!inv &&
          ((session?.role === "client" && !!session.clientId && inv.buyerClientId === session.clientId) ||
            (session?.role === "therapist" &&
              !!session.therapistId &&
              (inv.sellerTherapistId === session.therapistId || inv.buyerTherapistId === session.therapistId)) ||
            (session?.role === "admin" && inv.kind === "room_rent"));
        if (!allowed) fail("not_found");
        return clone(inv!);
      },
      async listUnsent() {
        return clone(state.invoices.filter((i) => i.status === "issued" && !i.sentAt && !!i.buyer.email));
      },
      async markSent(invoiceId, to, at) {
        const inv = state.invoices.find((i) => i.id === invoiceId);
        if (!inv) fail("not_found");
        if (inv!.sentAt) return;
        inv!.sentAt = at;
        inv!.sentTo = to;
      },
    },

    feeds: {
      async versionFor(subject) {
        return state.calendarFeedVersion[feedKey(subject)] ?? 0;
      },
      async events(subject, range, locale) {
        tick();
        if (!range || !isValidInterval(range) || ms(range.end) - ms(range.start) > 400 * 86_400_000) fail("invalid", "Invalid range");
        return feedEvents(state, subject, range, locale === "en" ? "en" : "nl");
      },
      async mine(session) {
        const subject = ownFeed(session);
        return { subject, version: state.calendarFeedVersion[feedKey(subject)] ?? 0 };
      },
      async resetMine(session) {
        const key = feedKey(ownFeed(session));
        state.calendarFeedVersion[key] = (state.calendarFeedVersion[key] ?? 0) + 1;
        return state.calendarFeedVersion[key];
      },
    },
  };

  function ownFeed(session: Session): FeedSubject {
    if (session?.role === "admin") return { kind: "admin" };
    return { kind: "therapist", id: asTherapist(session).id };
  }
}
