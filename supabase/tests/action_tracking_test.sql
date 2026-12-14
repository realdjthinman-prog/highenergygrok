-- action_tracking.sql (20270103000000) behaviour on a throwaway Postgres: lockdown, allow-list, validation, rate guards, admin reads.
-- Run by run_action_tracking.sh (never against a real project).
\set ON_ERROR_STOP on
create or replace function pg_temp.fail(msg text) returns void language plpgsql as $$ begin raise exception 'FAIL: %', msg; end $$;

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'u@example.test'), ('22222222-2222-2222-2222-222222222222', 'admin@example.test');
insert into public.app_admins (user_id) values ('22222222-2222-2222-2222-222222222222');
insert into public.events (id, title, event_date) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Test Party', current_date + 3), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other Party', current_date + 4);

-- anon: no table access at all, but can call track_action
set role anon;
do $$ begin
  begin perform count(*) from public.action_events; perform pg_temp.fail('anon can read action_events'); exception when insufficient_privilege then null; end;
  begin insert into public.action_events (action, session_id) values ('share', 'abcdefgh12'); perform pg_temp.fail('anon can insert into action_events'); exception when insufficient_privilege then null; end;
end $$;
select public.track_action('share', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'wa', 'event-card', 'sess-anon-0001');
select public.track_action('share', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'wa', 'event-card', 'sess-anon-0001');   -- duplicate within 5 s: ignored
select public.track_action('share', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'copy', null, 'sess-anon-0001');         -- other channel: counted
select public.track_action('hack', null, null, null, 'sess-anon-0001');                                              -- not in the allow-list
select public.track_action('share', null, null, null, 'x');                                                          -- session too short
select public.track_action('share', null, null, null, null);                                                         -- no session
select public.track_action('share', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'wa', null, 'sess-anon-0001');          -- unknown event
select public.track_action('ticket_tap', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'BAD CHANNEL!!', 'a b<script>/x?y', 'sess-anon-0002'); -- channel -> null, ref cleaned
select public.track_action('calendar_save', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'device', null, 'sess-anon-0002');
reset role;
do $$ declare n int; r record; begin
  select count(*) into n from public.action_events;
  if n <> 4 then perform pg_temp.fail('expected 4 rows after anon calls, got ' || n); end if;
  select * into r from public.action_events where action = 'ticket_tap';
  if r.channel is not null then perform pg_temp.fail('bad channel kept: ' || r.channel); end if;
  if r.ref <> 'ab' || 'script/xy' then perform pg_temp.fail('ref not cleaned: ' || r.ref); end if;
  if exists (select 1 from public.action_events where user_id is not null) then perform pg_temp.fail('anon row has a user id'); end if;
end $$;

-- signed in: user_id comes from the token, never from an argument
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
select public.track_action('reserve_tap', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'pill', null, 'sess-user-0001');
reset role;
do $$ begin
  if (select user_id from public.action_events where action = 'reserve_tap') is distinct from '11111111-1111-1111-1111-111111111111'::uuid then perform pg_temp.fail('signed-in row lost its user id'); end if;
end $$;

-- per-session cap: 60 rows a minute
set role anon;
do $$ declare i int; begin for i in 1..80 loop perform public.track_action('share_open', null, 'c' || i, null, 'sess-flood-0001'); end loop; end $$;
reset role;
do $$ declare n int; begin
  select count(*) into n from public.action_events where session_id = 'sess-flood-0001';
  if n <> 60 then perform pg_temp.fail('flood cap: expected 60, got ' || n); end if;
end $$;

-- admin reads: refused for anon and a normal user, fine for an admin
set role anon;
do $$ begin
  begin perform * from public.admin_action_summary(30); perform pg_temp.fail('anon ran admin_action_summary'); exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
do $$ begin
  begin perform * from public.admin_action_summary(30); perform pg_temp.fail('non-admin ran admin_action_summary'); exception when others then if sqlerrm like 'FAIL:%' then raise; end if; end;
  begin perform * from public.admin_action_top_events('share', 30, 5); perform pg_temp.fail('non-admin ran admin_action_top_events'); exception when others then if sqlerrm like 'FAIL:%' then raise; end if; end;
end $$;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);
do $$ declare n bigint; t text; begin
  select sum(s.n) into n from public.admin_action_summary(30) s where s.action = 'share';
  if n <> 2 then perform pg_temp.fail('summary: expected 2 shares, got ' || coalesce(n::text, 'null')); end if;
  select e.title into t from public.admin_action_top_events('share', 30, 5) e limit 1;
  if t is distinct from 'Test Party' then perform pg_temp.fail('top events: ' || coalesce(t, 'null')); end if;
end $$;
reset role;

-- deleting an event / user keeps the counts (set null), it does not cascade
delete from public.events where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
do $$ begin
  if (select count(*) from public.action_events where action in ('ticket_tap', 'calendar_save')) <> 2 then perform pg_temp.fail('rows lost when an event was deleted'); end if;
end $$;
\echo ACTION TRACKING PASSED
