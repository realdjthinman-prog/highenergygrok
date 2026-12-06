-- Multi-date events (20261216000000_multi_date_range.sql). Run by run_multi_date.sh against a THROWAWAY local Postgres. Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-b000-000000000002', 'other@example.test');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
create or replace function pg_temp.fails(sql text, pat text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when others then return sqlerrm ~* pat; end $f$;
grant execute on function pg_temp.fails(text, text) to anon, authenticated;

-- fixtures: a single-date event (the common case) and the funeral program as the analyser stored it
insert into public.events (id, title, event_date, start_time, end_time, venue, owner_id, status)
values ('11111111-1111-4111-8111-111111111111', 'Single Night', '2026-12-19 00:00:00+00', '21:00', '02:00', 'Club Test', '00000000-0000-4000-b000-000000000001', 'active');
insert into public.events (id, title, event_date, start_time, starts_at, venue, owner_id, status, raw_date_text)
values ('f4e93137-b94e-4dce-9671-809d4bc0b74e', 'Celebrating the life of Monica Brownin Yvette', '2026-12-06 00:00:00+00', '11:00', '2026-12-06T16:00:00+00', 'El Bethel Baptist Church',
        '00000000-0000-4000-b000-000000000002', 'active', 'Monday, December 7th | Sunday, December 6th');
insert into public.events (id, title, event_date, venue, owner_id, status, raw_date_text)
values ('22222222-2222-4222-8222-222222222222', 'Plain Range Candidate', '2026-12-20 00:00:00+00', 'V', '00000000-0000-4000-b000-000000000002', 'active', 'FRI DEC 11');

-- 1. single-date events are untouched: both new columns are null
do $$ begin
  assert (select end_date is null and event_dates is null from public.events where id = '11111111-1111-4111-8111-111111111111'), 'single-date event has no end_date / event_dates';
end $$;

-- 2. the data fix (deploy/multi-date/fix_monica_funeral_program.sql) and its undo, run as the SQL editor (superuser)
\i ../deploy/multi-date/fix_monica_funeral_program.sql
do $$
declare e record;
begin
  select * into e from public.events where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e';
  assert left(e.event_date::text, 10) = '2026-12-06' and e.end_date = '2026-12-07', 'range Dec 6 .. Dec 7';
  assert e.start_time = '16:00' and e.end_time = '19:00', 'the earliest date''s own times, not the service''s 11:00';
  assert e.starts_at = '2026-12-06T21:00:00Z' and e.ends_at = '2026-12-07T00:00:00Z', 'starts_at / ends_at follow the viewing (EST)';
  assert jsonb_array_length(e.event_dates) = 3 and e.event_dates->0->>'label' = 'Viewing' and e.event_dates->2->>'start_time' = '11:00', 'three printed parts with their own labels and times';
end $$;
\i ../deploy/multi-date/fix_monica_funeral_program.sql
\i ../deploy/multi-date/fix_monica_funeral_program_undo.sql
do $$ begin
  assert (select end_date is null and event_dates is null and start_time = '11:00' from public.events where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e'), 'undo restores the stored values';
end $$;
\i ../deploy/multi-date/fix_monica_funeral_program.sql

-- 3. the read-only candidate check runs and lists the funeral event only when it still has no date list
do $$ declare n int; begin
  update public.events set event_dates = null, end_date = null where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e';
end $$;
create temp table cand as select * from (
  select e.id from public.events e where coalesce(e.raw_date_text, '') <> '' and e.event_dates is null and e.removed_at is null
   and ((select count(*) from regexp_matches(e.raw_date_text, '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}', 'gi')) >= 2 or e.raw_date_text ~ '\|')) x;
do $$ begin
  assert exists (select 1 from cand where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e'), 'candidate query finds the two-date text';
  assert not exists (select 1 from cand where id = '22222222-2222-4222-8222-222222222222'), 'a one-date text is not a candidate';
end $$;
\i ../deploy/multi-date/check_multi_date_candidates.sql
\i ../deploy/multi-date/fix_monica_funeral_program.sql

-- 4. validation trigger (every write path)
do $$ begin
  assert pg_temp.fails($q$update public.events set event_dates = '{"a":1}' where id = '11111111-1111-4111-8111-111111111111'$q$, 'must be a list'), 'object rejected';
  assert pg_temp.fails($q$update public.events set event_dates = '[{"date":"12/06"}]' where id = '11111111-1111-4111-8111-111111111111'$q$, 'YYYY-MM-DD'), 'bad date rejected';
  assert pg_temp.fails($q$update public.events set event_dates = '[{"date":"2026-02-31"}]' where id = '11111111-1111-4111-8111-111111111111'$q$, 'invalid date'), 'impossible date rejected';
  assert pg_temp.fails($q$update public.events set event_dates = '[{"date":"2026-12-06","start_time":"4pm"}]' where id = '11111111-1111-4111-8111-111111111111'$q$, 'invalid start_time'), 'bad time rejected';
  assert pg_temp.fails($q$update public.events set end_date = '2026-12-01' where id = '11111111-1111-4111-8111-111111111111'$q$, 'before the first date'), 'end before start rejected';
  assert pg_temp.fails($q$update public.events set event_dates = (select jsonb_agg(jsonb_build_object('date','2026-12-06')) from generate_series(1,21)) where id = '11111111-1111-4111-8111-111111111111'$q$, 'too many'), '21 dates rejected';
end $$;

-- 5. restricted publish (anon, the public Create Event path) keeps end_date + event_dates, within limits
select pg_temp.as_user('anon'); set local role anon;
create temp table res (r jsonb); grant all on res to anon;
insert into res select public.publish_event(
  '{"title":"Funeral Program","event_date":"2026-12-06","end_date":"2026-12-07","start_time":"16:00","end_time":"19:00","venue":"Kemp Funeral Home",
    "event_dates":[{"date":"2026-12-06","start_time":"16:00","end_time":"19:00","label":"Viewing"},{"date":"2026-12-07","start_time":"11:00","end_time":null,"label":"Service"}]}'::jsonb);
do $$ begin
  assert pg_temp.fails($q$select public.publish_event('{"title":"X","event_date":"2026-12-06","venue":"V","event_dates":"nope"}'::jsonb)$q$, 'must be a list'), 'event_dates must be a list';
  assert pg_temp.fails($q$select public.publish_event(jsonb_build_object('title','X','event_date','2026-12-06','venue','V','event_dates',(select jsonb_agg(jsonb_build_object('date','2026-12-06')) from generate_series(1,21))))$q$, 'too many items'), 'more than 20 dates refused';
  assert pg_temp.fails($q$select public.publish_event('{"title":"X","event_date":"2026-12-06","end_date":"2026-12-01","venue":"V"}'::jsonb)$q$, 'before the first date'), 'end before start refused';
end $$;
reset role;
do $$
declare e record;
begin
  select * into e from public.events where title = 'Funeral Program';
  assert e.end_date = '2026-12-07' and jsonb_array_length(e.event_dates) = 2 and e.event_dates->1->>'label' = 'Service', 'publish kept end_date + event_dates';
  assert e.start_time = '16:00', 'earliest date''s own time';
end $$;

-- 6. owner edits through edit_event; a stranger cannot
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$
declare r jsonb;
begin
  r := public.edit_event('11111111-1111-4111-8111-111111111111',
    '{"end_date":"2026-12-20","event_dates":[{"date":"2026-12-19","start_time":"21:00","end_time":"02:00","label":null},{"date":"2026-12-20","start_time":"14:00","end_time":null,"label":"Brunch"}]}'::jsonb);
  assert r->>'end_date' = '2026-12-20' and jsonb_array_length(r->'event_dates') = 2, 'owner saved the dates list';
  r := public.edit_event('11111111-1111-4111-8111-111111111111', '{"end_date":null,"event_dates":null}'::jsonb);
  assert r->'end_date' = 'null'::jsonb or r->>'end_date' is null, 'owner can go back to a single date';
  assert pg_temp.fails($q$select public.edit_event('11111111-1111-4111-8111-111111111111', '{"event_dates":[{"date":"nope"}]}'::jsonb)$q$, 'YYYY-MM-DD'), 'bad list refused through edit_event';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.fails($q$select public.edit_event('11111111-1111-4111-8111-111111111111', '{"end_date":"2026-12-30"}'::jsonb)$q$, '(only the event|sign in|permission)'), 'a stranger cannot set the range';
end $$;
reset role;

select 'multi_date tests PASSED' as result;
rollback;
