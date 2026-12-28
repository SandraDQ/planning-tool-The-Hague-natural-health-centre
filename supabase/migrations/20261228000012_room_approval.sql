-- Room approval (D49–D52): some rooms (e.g. the living room) are only booked after the
-- admin says yes, and some rooms show every therapist who has booked them.
--
--   rooms.requires_approval  a therapist's reservation becomes a request ('requested');
--                            the admin approves ('reserved') or declines ('declined').
--                            Requests are one day at a time and may use own times.
--   rooms.show_bookings      every therapist may see who holds this room, and the note.
--
-- A pending request keeps the time free of other reservations (first come, first served,
-- decision 14), so the exclusion constraint now covers 'requested' too.

alter table public.rooms
  add column requires_approval boolean not null default false,
  add column show_bookings     boolean not null default false,
  add constraint rooms_approval_only_for_shared check (kind = 'shared' or not requires_approval);

alter table public.room_blocks drop constraint room_blocks_no_overlap;
alter table public.room_blocks drop constraint room_blocks_status_check;
alter table public.room_blocks
  add constraint room_blocks_status_check check (status in ('requested', 'reserved', 'declined', 'released')),
  add column note           text check (note is null or char_length(note) <= 200),
  add column requested_at   timestamptz,
  add column decided_at     timestamptz,
  add column decided_by     uuid references public.profiles (id) on delete set null,
  add column decline_reason text check (decline_reason is null or char_length(decline_reason) <= 300),
  add constraint room_blocks_no_overlap
    exclude using gist (room_id with =, period with &&) where (status in ('reserved', 'requested'));

create index room_blocks_requested_idx on public.room_blocks (lower(period)) where status = 'requested';

-- Therapist rules, now with requests. Admin and server still override.
create or replace function public.room_blocks_therapist_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  needs_approval boolean;
begin
  if public.is_privileged_context() or coalesce(public.auth_role(), '') <> 'therapist' then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    if lower(old.period) <= now() then
      raise exception 'blocks that have started cannot be deleted' using errcode = 'TH009';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if lower(new.period) <= now() then
      raise exception 'blocks can only be reserved in the future' using errcode = 'TH009';
    end if;
    select r.requires_approval into needs_approval from public.rooms r where r.id = new.room_id;
    if coalesce(needs_approval, false) then
      -- A request: one day, own times allowed (15-minute steps), never part of a series.
      if new.status <> 'requested' or new.series_id is not null then
        raise exception 'this room needs approval: send a one-day request' using errcode = 'TH006';
      end if;
      if (lower(new.period) at time zone 'Europe/Amsterdam')::date
         <> ((upper(new.period) - interval '1 microsecond') at time zone 'Europe/Amsterdam')::date
         or extract(epoch from lower(new.period))::bigint % 900 <> 0
         or extract(epoch from upper(new.period))::bigint % 900 <> 0
         or upper(new.period) - lower(new.period) < interval '30 minutes' then
        raise exception 'a request must be on one day, in 15-minute steps, at least 30 minutes' using errcode = 'TH006';
      end if;
      new.requested_at := now();
      new.decided_at := null;
      new.decided_by := null;
      new.decline_reason := null;
    else
      if new.status <> 'reserved' then
        raise exception 'new blocks must be reserved' using errcode = 'TH006';
      end if;
      if not exists (
        select 1 from public.block_templates bt
         where bt.active
           and (lower(new.period) at time zone 'Europe/Amsterdam')::time = bt.start_time
           and (upper(new.period) at time zone 'Europe/Amsterdam')::time = bt.end_time
           and (lower(new.period) at time zone 'Europe/Amsterdam')::date
               = (upper(new.period) at time zone 'Europe/Amsterdam')::date
      ) then
        raise exception 'a block must match one of the block templates' using errcode = 'TH006';
      end if;
    end if;
    new.reserved_by := public.current_profile_id();
    return new;
  end if;

  -- UPDATE
  if lower(old.period) <= now() then
    raise exception 'blocks that have started cannot be changed' using errcode = 'TH009';
  end if;
  if new.room_id is distinct from old.room_id
     or new.period is distinct from old.period
     or new.therapist_id is distinct from old.therapist_id
     or new.series_id is distinct from old.series_id
     or new.series_occurrence is distinct from old.series_occurrence
     or new.note is distinct from old.note then
    raise exception 'release this block and reserve a new one instead' using errcode = 'TH005';
  end if;
  -- Only the admin decides on a request; a therapist may only withdraw it (or release a block).
  if new.status is distinct from old.status
     and not (new.status = 'released' and old.status in ('reserved', 'requested')) then
    raise exception 'only the admin can approve or decline a request' using errcode = 'TH005';
  end if;
  if new.decided_at is distinct from old.decided_at
     or new.decided_by is distinct from old.decided_by
     or new.decline_reason is distinct from old.decline_reason then
    raise exception 'only the admin can approve or decline a request' using errcode = 'TH005';
  end if;
  return new;
end;
$$;

-- Requests, like blocks, only in an active shared room.
create or replace function public.room_blocks_validate()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.appointments a
                where a.room_block_id = old.id and a.status in ('held', 'confirmed')) then
      raise exception 'block has held/confirmed appointments; move or cancel them first'
        using errcode = 'TH004';
    end if;
    return old;
  end if;

  if new.status in ('reserved', 'requested')
     and (tg_op = 'INSERT'
          or row(new.room_id, new.status) is distinct from row(old.room_id, old.status)) then
    if not exists (select 1 from public.rooms r where r.id = new.room_id and r.kind = 'shared' and r.active) then
      raise exception 'blocks can only be reserved in an active shared room' using errcode = 'TH006';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.status = 'released' and old.status = 'reserved' then
      new.released_at := coalesce(new.released_at, now());
    elsif new.status = 'reserved' then
      new.released_at := null;
    end if;

    if exists (
      select 1 from public.appointments a
       where a.room_block_id = old.id
         and a.status in ('held', 'confirmed')
         and not (new.status = 'reserved'
                  and new.room_id = a.room_id
                  and new.therapist_id = a.therapist_id
                  and new.period @> a.period)
    ) then
      raise exception 'block has held/confirmed appointments; move or cancel them first'
        using errcode = 'TH004';
    end if;
  end if;
  return new;
end;
$$;

-- Admin decides on requests (server action calls this; RLS: admin only).
create or replace function public.decide_room_request(p_block_id uuid, p_approve boolean, p_reason text default null)
returns public.room_blocks
language plpgsql security definer
set search_path = ''
as $$
declare
  b public.room_blocks;
begin
  if coalesce(public.auth_role(), '') <> 'admin' and not public.is_privileged_context() then
    raise exception 'only the admin can decide on requests' using errcode = '42501';
  end if;
  select * into b from public.room_blocks where id = p_block_id for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if b.status <> 'requested' then
    raise exception 'this request was already decided or withdrawn' using errcode = 'TH005';
  end if;
  if p_approve and lower(b.period) <= now() then
    raise exception 'this request is in the past' using errcode = 'TH009';
  end if;
  update public.room_blocks
     set status = case when p_approve then 'reserved' else 'declined' end,
         decided_at = now(),
         decided_by = public.current_profile_id(),
         decline_reason = case when p_approve then null else nullif(btrim(p_reason), '') end
   where id = p_block_id
   returning * into b;
  return b;
end;
$$;

revoke all on function public.decide_room_request(uuid, boolean, text) from public;
grant execute on function public.decide_room_request(uuid, boolean, text) to authenticated;

-- Therapists may already read all room_blocks (therapist_select_all), which the
-- show_bookings rooms rely on. The app shows names only for show_bookings rooms.
