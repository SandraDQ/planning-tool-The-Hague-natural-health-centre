// In-memory state of the demo store. One object holds every "table".

import type {
  Appointment,
  AvailabilityRule,
  BalancePayment,
  BankConnection,
  BankTransaction,
  BlockSeries,
  BlockTemplate,
  CancellationPolicy,
  CentreEmailSettings,
  Client,
  EmailTemplate,
  Expense,
  Id,
  IntakeInput,
  Invoice,
  Iso,
  PaperWindow,
  RentRate,
  RentSettings,
  Room,
  RoomBlock,
  Service,
  SessionType,
  Therapist,
  TherapistBusiness,
  Therapy,
  TimeOff,
} from "@/lib/domain/types";
import type { Feedback } from "@/lib/feedback/feedback";

/** Intake answers, kept apart from appointments (like the `intakes` table). */
export interface StoredIntake {
  appointmentId: Id;
  answers: IntakeInput;
  /** D18: set to "now" when a hold expires or a booking is cancelled before it starts. */
  deleteAfter: Iso | null;
}

export interface DemoState {
  therapies: Therapy[];
  rooms: Room[];
  blockTemplates: BlockTemplate[];
  therapists: Therapist[];
  /** Login e-mail per therapist (not public; admin enters it at invite). */
  therapistLoginEmails: Record<Id, string>;
  business: TherapistBusiness[];
  services: Service[];
  sessionTypes: SessionType[];
  policies: CancellationPolicy[];
  availability: AvailabilityRule[];
  timeOff: TimeOff[];
  blockSeries: BlockSeries[];
  blocks: RoomBlock[];
  paperWindows: PaperWindow[];
  clients: Client[];
  /** Which therapist entered a manual client (clients.created_by). */
  clientCreatedBy: Record<Id, Id>;
  appointments: Appointment[];
  /** Mollie (demo) payment id per confirmed appointment, for idempotent confirm. */
  appointmentPayment: Record<Id, string>;
  intakes: StoredIntake[];
  balancePayments: BalancePayment[];
  /** Cancellation policy frozen at booking (D6; the DB snapshots it on the appointment). */
  appointmentPolicy: Record<Id, CancellationPolicy>;
  /** Demo refunds (Mollie refunds later). */
  refunds: Array<{ id: Id; appointmentId: Id; amountCents: number; reason: "client_cancellation" | "therapist_cancellation" }>;
  /** Client invoices (therapist = seller) and room-rent invoices (centre = seller). */
  invoices: Invoice[];
  /** Last number used per seller and year: key from sequenceKey(). Like invoice_sequences. */
  invoiceSequences: Record<string, number>;
  /** Bookkeeping (D40): costs, receipt files, bank connections and bank payments, per owner. */
  expenses: Expense[];
  /** Receipt file bytes by receipt id (Supabase Storage later). */
  receiptData: Record<Id, Uint8Array>;
  bankConnections: BankConnection[];
  bankTransactions: BankTransaction[];
  /** Bookkeeping add-on per therapist (D44). */
  booksAddon: Record<Id, { status: "requested" | "active"; since: string; termsAcceptedAt: Iso | null }>;
  /** Monthly add-on fee excl. BTW (21%), on the rent invoice. Placeholder until the owner sets it. */
  booksAddonFeeCents: number;
  rentRates: RentRate[];
  rentSettings: RentSettings;
  /** Calendar-feed link version per feed key ("therapist:<id>" or "admin"); missing = 0. */
  calendarFeedVersion: Record<string, number>;
  /** Pilot sign-in link version per therapist; "Make a new link" bumps it (D60). Missing = 0. */
  loginLinkVersion: Record<Id, number>;
  /** Bank account per therapist (D61): never logged, only the therapist (masked) and the admin see it. */
  payouts: Record<Id, { iban: string; accountHolder: string; updatedAt: Iso }>;
  /** One-time changes already applied to this (saved) state, by name; see ./upgrades.ts. */
  upgrades: string[];
  /**
   * Feedback about the web app (D56). Used only in pilot mode, so it is saved with the rest;
   * the open demo keeps feedback in its own memory store (src/lib/server/feedback/).
   */
  feedback: Feedback[];
  /** Block series are materialised up to this local date. */
  materializedUntil: string;
  seededAt: Iso;
  /** Therapists' confirmation messages (email_templates). Created on first use. */
  emailTemplates?: EmailTemplate[];
  /** Centre practical info for every confirmation (admin). Created on first use. */
  centreEmail?: CentreEmailSettings;
}
