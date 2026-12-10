-- Scheduled-post e-mail alerts (run by run_social_notify.sh on the live-like schema). Synthetic users / events only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000011', 'member@example.test'),
  ('00000000-0000-4000-a000-000000000012', 'promoter@example.test'),
  ('00000000-0000-4000-a000-000000000013', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000013');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.denied(sql text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when insufficient_privilege then return true; when others then
  return sqlerrm ~* '(permission denied|admins only)'; end $f$;
create or replace function pg_temp.errs(sql text) returns text language plpgsql as $f$
begin execute sql; return null; exception when others then return sqlerrm; end $f$;
create or replace function pg_temp.d(n int) returns timestamptz language sql as $f$
  select ((public.he_social_today() + n)::text || 'T00:00:00Z')::timestamptz $f$;
grant execute on function pg_temp.denied(text), pg_temp.errs(text), pg_temp.d(int) to anon, authenticated, service_role;
create temp table td as select public.he_social_today() t; grant select on td to anon, authenticated, service_role;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;

-- venues, people (promoter user is linked to a promoter profile), events
insert into public.venues (id, name, city) values
  ('dddddddd-0000-4000-8000-000000000001', 'Club Alpha', 'Detroit'),
  ('dddddddd-0000-4000-8000-000000000002', 'Hall Beta', 'Southfield');
insert into public.people (id, name, roles, auth_user_id) values
  ('bbbbbbbb-0000-4000-8000-000000000101', 'Promo One', array['promoter'], '00000000-0000-4000-a000-000000000012'),
  ('bbbbbbbb-0000-4000-8000-000000000102', 'Promo Two', array['promoter'], null),
  ('bbbbbbbb-0000-4000-8000-000000000201', 'DJ Red', array['entertainer'], null),
  ('bbbbbbbb-0000-4000-8000-000000000202', 'DJ Blue', array['entertainer'], null);
-- e1 Alpha +3 (P1, Red)  e2 Alpha +4 (P2, Blue)  e3 Beta +4 (P1, Red, Blue)  e4 Beta +20 (none)  e5 Alpha -3 (past, Red)
-- e6 Alpha +5 hidden  e7 Alpha +5 cancelled  e8 Alpha +5 no flyer
insert into public.events (id, title, venue, venue_id, event_date, start_time, flyer_url, status, performers, is_hidden) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'Alpha Friday', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(3), '21:00', 'https://pub-x.r2.dev/u/a.jpg', 'active', 'DJ Red', false),
  ('eeeeeeee-0000-4000-8000-000000000002', 'Alpha Saturday', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(4), '22:00', 'https://pub-x.r2.dev/u/b.jpg', 'active', 'DJ Blue', false),
  ('eeeeeeee-0000-4000-8000-000000000003', 'Beta Saturday', 'Hall Beta', 'dddddddd-0000-4000-8000-000000000002', pg_temp.d(4), '20:00', '/storage/flyers/c.jpg', null, 'DJ Red, DJ Blue', false),
  ('eeeeeeee-0000-4000-8000-000000000004', 'Beta Later', 'Hall Beta', 'dddddddd-0000-4000-8000-000000000002', pg_temp.d(20), null, '/storage/flyers/d.jpg', 'active', null, false),
  ('eeeeeeee-0000-4000-8000-000000000005', 'Alpha Past', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(-3), '21:00', '/storage/flyers/e.jpg', 'active', 'DJ Red', false),
  ('eeeeeeee-0000-4000-8000-000000000006', 'Alpha Hidden', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(5), null, '/storage/flyers/f.jpg', 'active', null, true),
  ('eeeeeeee-0000-4000-8000-000000000007', 'Alpha Cancelled', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(5), null, '/storage/flyers/g.jpg', 'cancelled', null, false),
  ('eeeeeeee-0000-4000-8000-000000000008', 'Alpha No Flyer', 'Club Alpha', 'dddddddd-0000-4000-8000-000000000001', pg_temp.d(5), null, null, 'active', null, false);
insert into public.event_people (event_id, person_id, role, status, billing_order, raw_name) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000101', 'promoter', 'confirmed', 1, 'PROMO ONE'),
  ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000201', 'entertainer', 'confirmed', 1, 'Dj Red'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000102', 'promoter', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000202', 'entertainer', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000101', 'promoter', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000201', 'entertainer', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000202', 'entertainer', 'confirmed', 2, null),
  ('eeeeeeee-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000201', 'entertainer', 'confirmed', 1, null),
  ('eeeeeeee-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000202', 'entertainer', 'pending', 1, null);

create temp table cfg_log (n int); grant all on cfg_log to anon, authenticated, service_role;
create or replace function pg_temp.count_outbox() returns int language sql as $f$ select count(*)::int from he_private.social_notify_outbox $f$;

-- ── A. OFF by default: scheduling queues nothing ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.social_create_set('Off set', array['eeeeeeee-0000-4000-8000-000000000001']::uuid[]);
  insert into ids values ('off', (r->>'id')::uuid);
  perform public.social_schedule((r->>'id')::uuid, array['facebook'], now() + interval '1 day');
end $$;
reset role;
do $$ begin assert (select count(*) from he_private.social_notify_outbox) = 0, 'disabled: nothing queued'; end $$;

-- ── B. ON: scheduling queues exactly one row for the set (not one per platform); a failing pg_net poke never fails the schedule ──
update he_private.social_notify_config set enabled = true where id;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.social_create_set('Friday + Saturday', array['eeeeeeee-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002']::uuid[]);
  insert into ids values ('s1', (r->>'id')::uuid);
  r := public.social_schedule((r->>'id')::uuid, array['facebook','instagram'], now() + interval '1 day');
  assert r->'set'->>'status' = 'scheduled', 'schedule still succeeds with notify on: ' || r;
end $$;
reset role;
do $$ declare sid uuid := (select v from ids where k = 's1'); begin
  assert (select count(*) from he_private.social_notify_outbox where set_id = sid and kind = 'scheduled' and sent_at is null) = 1, 'one queued row per scheduled set';
  assert (select count(*) from he_private.social_notify_outbox) = 1;
end $$;
-- a cancel + re-schedule queues again; editing an already-scheduled set does not
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ declare sid uuid := (select v from ids where k = 's1'); begin
  perform public.social_update_set(sid, p_name => 'Friday + Saturday!');
  perform public.social_cancel_schedule(sid);
  perform public.social_schedule(sid, array['facebook'], now() + interval '2 days');
end $$;
reset role;
do $$ begin assert (select count(*) from he_private.social_notify_outbox) = 2, 'cancel + reschedule = a second row, rename = none'; end $$;

-- ── C. roundup draft (built by the cron RPC) queues a roundup_draft row; notify_roundup = false silences it ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare r jsonb; begin
  r := public.social_roundup_ensure((select ((t - extract(isodow from t)::int + 2)::text || ' 15:00:00-05')::timestamptz from td));
  assert r->>'roundup' in ('created', 'exists', 'empty', 'skipped'), 'roundup call ok: ' || r;
  insert into ids values ('roundup_result', coalesce((r->>'id')::uuid, gen_random_uuid()));
end $$;
reset role;
do $$ begin
  assert (select count(*) from he_private.social_notify_outbox where kind = 'roundup_draft') = (select count(*) from public.social_sets where kind = 'roundup'), 'one roundup_draft row per roundup set';
end $$;

do $$ declare n0 int := (select count(*) from he_private.social_notify_outbox where kind = 'roundup_draft'); begin
  insert into public.social_sets (kind, name, weekend_start) values ('roundup', 'This weekend, test', (select t + 100 from td));
  assert (select count(*) from he_private.social_notify_outbox where kind = 'roundup_draft') = n0 + 1, 'a new roundup draft queues roundup_draft';
  update he_private.social_notify_config set notify_roundup = false where id;
  insert into public.social_sets (kind, name, weekend_start) values ('roundup', 'This weekend, silent', (select t + 107 from td));
  assert (select count(*) from he_private.social_notify_outbox where kind = 'roundup_draft') = n0 + 1, 'notify_roundup = false queues nothing';
  update he_private.social_notify_config set notify_roundup = true where id;
end $$;

-- ── D. claim: service only, returns the payload, retry bookkeeping ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000013'); set local role authenticated;
do $$ begin
  assert pg_temp.denied('select public.social_notify_claim(5)'), 'admin cannot claim';
  assert pg_temp.denied('select public.social_notify_finish(1, true)'), 'admin cannot finish';
  assert pg_temp.denied('select * from he_private.social_notify_outbox'), 'no table read';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin assert pg_temp.denied('select public.social_notify_claim(5)'), 'anon cannot claim'; end $$;
reset role;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare c jsonb; it jsonb; sid uuid := (select v from ids where k = 's1'); n int; begin
  c := public.social_notify_claim(10);
  n := jsonb_array_length(c);
  assert n >= 1, 'claims rows: ' || c;
  -- the first scheduled row was for a set that is scheduled again later; both rows still describe the live schedule
  select x into it from jsonb_array_elements(c) x where x->>'kind' = 'scheduled' and (x->'set'->>'id')::uuid = sid limit 1;
  assert it is not null, 'scheduled item present';
  assert it->'set'->>'name' = 'Friday + Saturday!' and it->'set'->>'status' = 'scheduled', 'set summary: ' || it;
  assert jsonb_array_length(it->'events') = 2 and it->'events'->0->>'title' = 'Alpha Friday', 'event cards in order';
  assert it->'admin_emails' = '["admin@example.test"]'::jsonb, 'admin recipients from app_admins: ' || (it->'admin_emails');
  assert it->>'created_by_email' = 'admin@example.test', 'scheduled by: ' || coalesce(it->>'created_by_email', 'null');
  assert it ? 'targets' and jsonb_typeof(it->'targets') = 'array';
  assert not (it::text ~* '(token|ciphertext|secret)'), 'no token-ish keys in the payload';
  -- claimed rows are not handed out again until the 10 minute lease runs out
  assert jsonb_array_length(public.social_notify_claim(10)) = 0, 'leased rows are not re-claimed';
  perform public.social_notify_finish((it->>'id')::bigint, false, 'resend 500');
  assert exists (select 1 from jsonb_array_elements(public.social_notify_claim(10)) x where (x->>'id')::bigint = (it->>'id')::bigint and (x->>'attempt')::int = 2), 'failed row is claimable again (attempt 2)';
  perform public.social_notify_finish((it->>'id')::bigint, true);
end $$;
reset role;
do $$ begin
  assert (select count(*) from he_private.social_notify_outbox where sent_at is not null and error is null) = 1, 'finish(ok) marked exactly one row sent';
end $$;

-- ── E. stale / gone / no-longer-scheduled rows are closed instead of mailed ──
do $$ declare sid uuid := (select v from ids where k = 's1'); begin
  update he_private.social_notify_outbox set sent_at = null, claimed_at = null, attempts = 0;
  update he_private.social_notify_outbox set created_at = now() - interval '3 days' where id = (select min(id) from he_private.social_notify_outbox);
  insert into he_private.social_notify_outbox (set_id, kind) values (gen_random_uuid(), 'scheduled');
  update public.social_posts set status = 'cancelled' where set_id = sid;
  update public.social_sets set status = 'draft', scheduled_for = null where id = sid;
end $$;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare c jsonb; begin
  c := public.social_notify_claim(20);
  assert not exists (select 1 from jsonb_array_elements(c) x where x->>'kind' = 'scheduled'), 'no scheduled mail for a cancelled / missing set: ' || c;
end $$;
reset role;
do $$ begin
  assert (select count(*) from he_private.social_notify_outbox where error = 'expired') = 1, 'old row expired';
  assert (select count(*) from he_private.social_notify_outbox where error = 'set_gone') = 1, 'missing set closed';
  assert (select count(*) from he_private.social_notify_outbox where error = 'no_longer_scheduled') >= 1, 'cancelled set closed';
end $$;

-- ── F. a broken trigger path never blocks the write: unreachable queue table ──
do $$ begin
  alter table he_private.social_notify_outbox rename to social_notify_outbox_x;
  begin
    insert into public.social_sets (kind, name, status) values ('manual', 'trigger must not break writes', 'scheduled');
  exception when others then raise exception 'social_sets write was blocked: %', sqlerrm;
  end;
  alter table he_private.social_notify_outbox_x rename to social_notify_outbox;
end $$;

do $$ begin raise warning 'SOCIAL NOTIFY PASSED'; end $$;
rollback;
