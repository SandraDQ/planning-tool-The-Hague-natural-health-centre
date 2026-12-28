# Handoff: room approval and the living room (D49–D52)

**Asked by the owner (2026-12-28):** a room setting "bookings need approval", approvals in the admin
account, a living room everyone can see, and clearer therapist rows on the "by therapy" booking list.

## What changed
- **Rooms** (`/admin/rooms`): shared rooms get two checkboxes, "Bookings need my approval" and
  "Everyone can see who has booked it". Badges on the room list. Private rooms don't show them.
- **Requests** (`/admin/requests`, menu "Requests (n)", banner on the overview): who, room, when,
  what for; "Approve" or "Say no" (optional reason). Decisions of the last 30 days listed below.
- **Therapist Room blocks**: in an approval room the reserve sheet sends a one-day request (block
  time or own times, optional note, no weekly). "Your requests" shows waiting / not approved (with
  reason) and can withdraw. "Who is in the Living room" lists the bookings of `showBookings` rooms.
- **Booking, by therapy**: each row leads with the therapist's photo (initials until photos are in),
  name in large type, then the service, deposit, price and duration.
- **Data**: `Room.requiresApproval`, `Room.showBookings`; `BlockStatus` + `requested` / `declined`;
  `RoomBlock.note / requestedAt / decidedAt / declineReason`. Pending requests count in the block
  overlap rule (`holdsRoom`). New store methods: therapist `listMyRequests`, `listOpenRoomBookings`;
  admin `listRoomRequests`, `decideRoomRequest`. Migration `20261228000012_room_approval.sql`
  (columns, status check, exclusion constraint, therapist guard, `decide_room_request()`).
- **Seed**: room 7 "Living room" (approval + visible), €0 per-block placeholder rate, one approved
  event and two waiting requests.

## Open
- No e-mail yet when a request comes in or is answered (PR 2 adds the e-mail sender; add a
  "request received" mail to the owner and an "approved / not approved" mail to the therapist there).
- An approved block in the living room opens online client slots for that therapist, like any
  shared block. If the living room should be for events only, add a "no client bookings" room flag.
- Living-room price: the owner sets it on the Rent page.

## Tests
- `src/lib/server/demo/room-requests.test.ts` (9 unit tests); `tests/e2e/room-approval.spec.ts`
  (phone + desktop). Full e2e: 104/105 pass; `therapist.spec.ts › record a balance payment` fails
  on 28 Dec because the seeded appointment it picks (last Thursday) is already fully paid. Not
  caused by this change (seed placement and payments are unchanged); date-dependent test.

## Pilot mode (PR 7)
- Merged PR 7's branch in. A fresh pilot (`createPilotState`) has the living room too.
- Saved pilot data from before this change gets the living room **once**: new top-level key
  `upgrades` (both states), `src/lib/server/demo/upgrades.ts`, applied in `decodeState` based on
  what was stored. Skipped if the room id exists or the owner already has a room called
  "Living room"/"Woonkamer"; takes number 8+ if 7 is used. The runtime saves the upgrade with the
  next call (`upgraded` flag), so it isn't redone on every load and the owner's edits stay.
- Old rooms without the new fields read as "no approval, not visible" (`Boolean(undefined)`).
- Tested: `src/lib/server/pilot/codec.test.ts` (3) and a new Postgres test in
  `tests/pilot/runtime.test.ts` (old snapshot → living room saved once; switches, a request and the
  approval survive new server instances). Ran against a local Postgres 16: 5/5 pass.

## Events-only rooms (D62, 2026-12-28)
- `Room.eventsOnly` (shared rooms): `candidateWindows` skips blocks and paper windows in such a room,
  so `findSlots` offers nothing there and `holdSlot` refuses (it only accepts offered slots).
- Living room: `eventsOnly: true` in seed and fresh pilot; saved pilot data gets it once
  (upgrade `living-room-events-only`, only when the field is missing). Admin checkbox "Only for events".
- Migration `20261228000013_room_events_only.sql`.
