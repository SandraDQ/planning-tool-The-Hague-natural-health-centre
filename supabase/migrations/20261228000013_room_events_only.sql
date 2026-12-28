-- D62: a shared room can be for events only (the living room). Clients can't book
-- sessions there online; therapists can still reserve or request it.
alter table public.rooms
  add column events_only boolean not null default false,
  add constraint rooms_events_only_for_shared check (kind = 'shared' or not events_only);
-- The slot search (find_slots / the app's engine) skips blocks in events-only rooms.
