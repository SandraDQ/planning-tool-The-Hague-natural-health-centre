-- =============================================================================
-- THNHC platform · feedback about the web app (D49)
--
-- Anyone (signed in or not) can send feedback from the Help card or /feedback.
-- The server writes it with the service role after its own checks (length,
-- rate limit, spam trap), so there is deliberately NO insert policy for anon or
-- authenticated. The admin reads and updates it (status, note) with 2FA.
-- Kept 365 days, then removed by the daily purge.
-- =============================================================================

create table public.feedback (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  kind          text not null check (kind in ('problem', 'unclear', 'idea', 'other')),
  message       text not null check (char_length(message) between 3 and 2000),
  page          text check (page is null or (char_length(page) <= 200 and page like '/%')),
  sender        text not null check (sender in ('admin', 'therapist', 'client', 'visitor')),
  locale        text not null check (locale in ('nl', 'en')),
  device        text check (device is null or char_length(device) <= 100),
  contact_name  text check (contact_name is null or char_length(contact_name) <= 100),
  contact_email text check (contact_email is null or char_length(contact_email) <= 254),
  status        text not null default 'new' check (status in ('new', 'to_fix', 'fixed', 'no_change')),
  note          text not null default '' check (char_length(note) <= 1000),
  delete_after  timestamptz not null default (now() + interval '365 days')
);

create index feedback_created_at_idx on public.feedback (created_at desc);
create index feedback_delete_after_idx on public.feedback (delete_after);

create trigger feedback_set_updated_at
  before update on public.feedback
  for each row execute function public.set_updated_at();

alter table public.feedback enable row level security;

-- 11.1 / D17: nothing for admin without 2FA.
create policy require_mfa on public.feedback as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Admin reads and updates (status, note); no delete by hand, the purge does that.
create policy admin_select on public.feedback for select to authenticated
  using ((select public.is_admin()));
create policy admin_update on public.feedback for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.feedback from anon, authenticated;
grant select, update (status, note) on public.feedback to authenticated;

-- Daily purge of feedback past its delete date.
create or replace function public.purge_expired_feedback()
returns integer
language sql
security definer
set search_path = ''
as $$
  with gone as (delete from public.feedback where delete_after <= now() returning 1)
  select count(*)::integer from gone;
$$;
revoke all on function public.purge_expired_feedback() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('thnhc-purge-feedback', '30 3 * * *', 'select public.purge_expired_feedback()');
  else
    raise notice 'pg_cron not installed: job thnhc-purge-feedback not scheduled';
  end if;
end;
$$;
