"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { getStore } from "@/lib/server/data";
import { requireRole } from "@/lib/server/session";
import type {
  AvailabilityRule,
  BalancePayment,
  CancellationPolicy,
  Id,
  Interval,
  Service,
  SessionType,
  Slot,
  Therapist,
} from "@/lib/domain/types";
import type { ManualClientInput } from "@/lib/server/extensions";
import type { ReserveBlockInput } from "@/lib/domain/store";
import { deliverPendingInvoices } from "@/lib/server/invoicing/deliver";
import { run } from "./run";
import { sendBookingConfirmation } from "@/lib/email/notify";
import { dayRange } from "../time";

async function therapist() {
  const session = await requireRole("therapist", await getLocale());
  return { session, store: getStore() };
}

function done() {
  revalidatePath("/[locale]/therapist", "layout");
}

/** Reserves a block, or sends a request in a room that needs the owner's approval (D49). */
export async function reserveBlock(input: ReserveBlockInput) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.reserveBlock(session, input));
  done();
  revalidatePath("/[locale]/admin", "layout");
  return result;
}

export async function releaseBlock(blockId: Id) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.releaseBlock(session, blockId).then(() => null));
  done();
  revalidatePath("/[locale]/admin", "layout");
  return result;
}

/** Valid start times for a manual booking on one day (same engine as online booking). */
export async function manualSlots(sessionTypeId: Id, day: string) {
  const { session, store } = await therapist();
  return run(async () => {
    const slots = await store.public.findSlots(sessionTypeId, dayRange(day));
    return slots.filter((s) => s.therapistId === session.therapistId);
  });
}

export async function addManualBooking(input: { sessionTypeId: Id; slot: Slot; client: ManualClientInput }) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.addManualBooking(session, input));
  // The sheet promises the client a confirmation when an e-mail address is filled in.
  if (result.ok && input.client.email) await sendBookingConfirmation(store, result.data.id);
  done();
  return result;
}

export async function cancelAppointment(appointmentId: Id) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.cancelAppointment(session, appointmentId, "therapist"));
  await deliverPendingInvoices(); // credit note for the refunded deposit
  done();
  return result;
}

export async function markNoShow(appointmentId: Id) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.markNoShow(session, appointmentId));
  done();
  return result;
}

export async function recordBalancePayment(input: Omit<BalancePayment, "id">) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.recordBalancePayment(session, input));
  await deliverPendingInvoices(); // final invoice once paid in full
  done();
  return result;
}

/** Sends the final invoice now, before the balance is paid (the client pays by transfer). */
export async function sendFinalInvoice(appointmentId: Id) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.sendFinalInvoice(session, appointmentId));
  await deliverPendingInvoices();
  done();
  return result;
}

export async function updateProfile(
  patch: Partial<Pick<Therapist, "bio" | "publicEmail" | "bufferMinutes" | "reminderHours" | "intakeRetentionDays">>,
) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.updateMe(session, patch));
  done();
  return result;
}

export async function saveService(service: Omit<Service, "id" | "therapistId"> & { id?: Id }) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.upsertService(session, service));
  done();
  return result;
}

export async function saveSessionType(sessionType: Omit<SessionType, "id"> & { id?: Id }) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.upsertSessionType(session, sessionType));
  done();
  return result;
}

export async function saveAvailability(rules: Omit<AvailabilityRule, "id" | "therapistId">[]) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.setAvailability(session, rules));
  done();
  return result;
}

export async function addTimeOff(period: Interval, note?: string) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.addTimeOff(session, period, note));
  done();
  return result;
}

export async function savePolicy(policy: Omit<CancellationPolicy, "therapistId">) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.setMyPolicy(session, policy));
  done();
  return result;
}

export async function deleteTimeOff(timeOffId: Id) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.deleteTimeOff(session, timeOffId).then(() => null));
  done();
  return result;
}

/** The therapist's own therapies (D53). */
export async function saveMyTherapies(therapyIds: Id[]) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.setMyTherapies(session, therapyIds));
  done();
  return result;
}

/** The therapist's bank account for payouts (D61). Returns only the masked form. */
export async function saveMyPayout(input: { iban: string; accountHolder: string }) {
  const { session, store } = await therapist();
  const result = await run(() => store.therapist.setMyPayout(session, input));
  done();
  return result;
}
