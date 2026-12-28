-- Feedback about the web app (D56): only the server writes it; only the admin
-- (with 2FA) reads it and changes status/note; old feedback is purged.
begin;
select tests.setup();

insert into public.feedback (kind, message, page, sender, locale)
values ('problem', 'The button does nothing (fictional)', '/therapist/blocks', 'therapist', 'nl'),
       ('idea', 'Old idea (fictional)', null, 'visitor', 'en');
update public.feedback set delete_after = now() - interval '1 day' where message like 'Old idea%';

do $$
begin
  perform tests.assert_eq((select (delete_after - created_at) from public.feedback where kind = 'problem'), interval '365 days',
    'feedback is kept for one year by default');
  perform tests.assert_raises($q$insert into public.feedback (kind, message, sender, locale) values ('spam', 'hello', 'visitor', 'nl')$q$,
    '23514', 'unknown kinds are refused');
  perform tests.assert_raises($q$insert into public.feedback (kind, message, page, sender, locale) values ('idea', 'hello', 'https://evil.example', 'visitor', 'nl')$q$,
    '23514', 'page must be an internal path');
end;
$$;

-- anon can neither read nor write
set local role anon;
do $$
begin
  perform tests.assert_raises('select count(*) from public.feedback', '42501', 'anon cannot read feedback');
  perform tests.assert_raises($q$insert into public.feedback (kind, message, sender, locale) values ('idea', 'hello', 'visitor', 'nl')$q$,
    '42501', 'anon cannot insert feedback directly (the server does, after its checks)');
end;
$$;
reset role;

-- a therapist sees nothing and cannot insert
select tests.login('ta');
set local role authenticated;
do $$
begin
  perform tests.assert_eq((select count(*) from public.feedback), 0::bigint, 'a therapist sees no feedback');
  perform tests.assert_raises($q$insert into public.feedback (kind, message, sender, locale) values ('idea', 'hello', 'therapist', 'nl')$q$,
    '42501', 'a therapist cannot insert feedback directly');
end;
$$;
reset role;

-- admin without 2FA sees nothing
select tests.login('admin', 'aal1');
set local role authenticated;
do $$
begin
  perform tests.assert_eq((select count(*) from public.feedback), 0::bigint, 'admin without 2FA sees no feedback');
end;
$$;
reset role;

-- admin with 2FA reads, and can change only status and note
select tests.login('admin');
set local role authenticated;
do $$
begin
  perform tests.assert_eq((select count(*) from public.feedback), 2::bigint, 'admin with 2FA reads all feedback');
  perform tests.assert_eq(tests.affected($q$update public.feedback set status = 'to_fix', note = 'Fix in sprint 1' where kind = 'problem'$q$), 1,
    'admin can set status and note');
  perform tests.assert_raises($q$update public.feedback set message = 'changed' where kind = 'problem'$q$,
    '42501', 'admin cannot change what someone wrote');
  perform tests.assert_raises('delete from public.feedback', '42501', 'admin cannot delete feedback by hand');
  perform tests.assert_raises('select public.purge_expired_feedback()', '42501', 'admin cannot run the purge job');
end;
$$;
reset role;
select tests.logout();

do $$
begin
  perform tests.assert_eq(public.purge_expired_feedback(), 1, 'the purge removes feedback past its delete date');
  perform tests.assert_eq((select count(*) from public.feedback), 1::bigint, 'newer feedback stays');
end;
$$;

rollback;
