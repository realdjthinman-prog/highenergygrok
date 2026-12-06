-- Event edit + cover media (20261212000000_event_edit.sql). Run by run_event_edit.sh against a THROWAWAY local Postgres. Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-b000-000000000002', 'other@example.test'),
  ('00000000-0000-4000-b000-000000000003', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-b000-000000000003');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
create or replace function pg_temp.denied(sql text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when insufficient_privilege then return true; when others then
  return sqlerrm ~* '(permission denied|sign in|only the event|row-level security)'; end $f$;
grant execute on function pg_temp.denied(text) to anon, authenticated;

-- fixtures (as the SQL editor: superuser)
insert into public.events (id, title, event_date, venue, start_time, end_time, performers, promoter, owner_id, flyer_url, status, field_sources)
values ('11111111-1111-4111-8111-111111111111', 'Owner Night', '2026-12-19', 'Club Test', '21:00', '02:00', '["DJ One","DJ Two"]', 'Promo Co',
        '00000000-0000-4000-b000-000000000001', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/main.jpg', 'active',
        '{"title":"m1","entertainer:dj one":"m1","promoter:promo co":"m1","venue":"m1"}');
insert into public.events (id, title, event_date, owner_id, status) values ('22222222-2222-4222-8222-222222222222', 'Other Night', '2026-12-20', '00000000-0000-4000-b000-000000000002', 'active');
insert into public.events (id, title, event_date, owner_id, status) values ('33333333-3333-4333-8333-333333333333', 'Legacy Night', '2026-12-21', null, 'active');
insert into public.event_media (id, event_id, media_type, url, poster_url, category, status, is_flyer, sort_order) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'image', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/promo.jpg', null, 'promo', 'approved', true, 1),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'video', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/v.mp4', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/v-poster.jpg', 'promo', 'approved', false, 2),
  ('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'video', 'https://highenergy.app/objects/live.mov', null, 'live', 'approved', false, 3),
  ('a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'image', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/pend.jpg', null, 'promo', 'pending', true, 4),
  ('a0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'audio', 'https://highenergy.app/objects/a.mp3', null, 'live', 'approved', false, 5),
  ('b0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'image', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/y/other.jpg', null, 'promo', 'approved', true, 1);

-- anon: nothing writable, covers readable
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.denied($q$select public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001')$q$), 'anon cannot set a cover';
  assert pg_temp.denied($q$select public.edit_event('11111111-1111-4111-8111-111111111111', '{"title":"x"}')$q$), 'anon cannot edit';
  assert pg_temp.denied($q$update public.events set primary_media_id = null$q$), 'anon cannot write the column';
  assert (select count(*) from public.event_primary_media()) = 0, 'no covers yet';
end $$;
reset role;

-- a stranger (signed in, not the owner)
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.denied($q$select public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001')$q$), 'non-owner cannot set a cover';
  assert pg_temp.denied($q$select public.edit_event('11111111-1111-4111-8111-111111111111', '{"title":"hijack"}')$q$), 'non-owner cannot edit';
  assert pg_temp.denied($q$select public.edit_event('11111111-1111-4111-8111-111111111111', '{}', '{"entertainers":["Mallory"]}')$q$), 'non-owner cannot change the lineup';
  assert pg_temp.denied($q$select public.edit_event('33333333-3333-4333-8333-333333333333', '{"title":"hijack"}')$q$), 'non-owner cannot edit a legacy (no owner) event';
end $$;
reset role;

-- the owner
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$
declare r jsonb; e record;
begin
  -- cover rules
  begin perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'b0000000-0000-4000-8000-000000000001'); assert false, 'another event''s media must be refused';
  exception when others then assert sqlerrm like '%does not belong%', 'wrong event: ' || sqlerrm; end;
  begin perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000004'); assert false, 'pending media must be refused';
  exception when others then assert sqlerrm like '%approved%', 'pending: ' || sqlerrm; end;
  begin perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000005'); assert false, 'audio must be refused';
  exception when others then assert sqlerrm like '%picture or a video%', 'audio: ' || sqlerrm; end;
  begin perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003'); assert false, 'a video with no still must be refused';
  exception when others then assert sqlerrm like '%no still image%', 'no poster: ' || sqlerrm; end;
  assert (select primary_media_id from public.events where id = '11111111-1111-4111-8111-111111111111') is null, 'refusals changed nothing';

  r := public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002');
  assert r->>'primary_media_id' = 'a0000000-0000-4000-8000-000000000002', 'owner sets a video-with-poster cover';
  assert (select count(*) from public.event_primary_media(array['11111111-1111-4111-8111-111111111111'::uuid])) = 1, 'cover readable';
  assert (select poster_url from public.event_primary_media() limit 1) like '%v-poster.jpg', 'poster returned';
end $$;
reset role;

-- covers are public to read; a cover that stops being approved falls back (no row)
select pg_temp.as_user('anon'); set local role anon;
do $$ begin assert (select count(*) from public.event_primary_media()) = 1, 'anon reads the cover'; end $$;
reset role;
update public.event_media set status = 'rejected' where id = 'a0000000-0000-4000-8000-000000000002';
do $$ begin assert (select count(*) from public.event_primary_media()) = 0, 'a removed (rejected) cover is not returned: the card falls back to the main flyer'; end $$;
update public.event_media set status = 'approved' where id = 'a0000000-0000-4000-8000-000000000002';
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$ begin
  perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001');
  assert (select media_id from public.event_primary_media() limit 1) = 'a0000000-0000-4000-8000-000000000001', 'owner switches to the picture';
  perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', null);
  assert (select count(*) from public.event_primary_media()) = 0, 'null puts the main flyer back';
  perform public.set_event_primary_media('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001');
end $$;
reset role;
-- deleting the media row clears the cover (FK on delete set null)
delete from public.event_media where id = 'a0000000-0000-4000-8000-000000000001';
do $$ begin assert (select primary_media_id from public.events where id = '11111111-1111-4111-8111-111111111111') is null, 'deleted media -> cover cleared'; end $$;

-- the owner edits
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$
declare r jsonb; e record;
begin
  begin perform public.edit_event('11111111-1111-4111-8111-111111111111', '{"owner_id":"00000000-0000-4000-b000-000000000002"}'); assert false, 'owner_id is not editable';
  exception when others then assert sqlerrm like '%cannot be changed%', 'owner_id: ' || sqlerrm; end;
  begin perform public.edit_event('11111111-1111-4111-8111-111111111111', '{"primary_media_id":null}'); assert false, 'the cover column is only set through its RPC';
  exception when others then assert sqlerrm like '%cannot be changed%', 'primary_media_id: ' || sqlerrm; end;
  begin perform public.edit_event('11111111-1111-4111-8111-111111111111', '{"title":"  "}'); assert false, 'blank title refused';
  exception when others then assert sqlerrm like '%title is required%', 'title: ' || sqlerrm; end;
  begin perform public.edit_event('11111111-1111-4111-8111-111111111111', '{"event_date":null}'); assert false, 'blank date refused';
  exception when others then assert sqlerrm like '%date is required%', 'date: ' || sqlerrm; end;
  begin perform public.edit_event('11111111-1111-4111-8111-111111111111', '{"start_time":"22:00"}'); assert false, 'start_time without starts_at refused';
  exception when others then assert sqlerrm like '%starts_at%', 'starts_at: ' || sqlerrm; end;

  r := public.edit_event('11111111-1111-4111-8111-111111111111',
    '{"title":"Owner Night II","start_time":"22:00","starts_at":"2026-12-20T03:00:00Z","ends_at":"2026-12-20T07:00:00Z","description":"hello","venue":"Club Two"}');
  assert r->>'title' = 'Owner Night II' and r->>'start_time' = '22:00', 'fields saved';
  assert (select starts_at from public.events where id = '11111111-1111-4111-8111-111111111111') = '2026-12-20T03:00:00Z', 'starts_at saved with start_time';
  select * into e from public.events where id = '11111111-1111-4111-8111-111111111111';
  assert not (e.field_sources ? 'title') and not (e.field_sources ? 'venue') and e.field_sources ? 'entertainer:dj one', 'edited fields lose their flyer attribution; others keep it';

  -- clear the start time: starts_at / ends_at go null, never midnight
  r := public.edit_event('11111111-1111-4111-8111-111111111111', '{"start_time":"","end_time":null,"starts_at":"2026-12-20T00:00:00Z"}');
  select * into e from public.events where id = '11111111-1111-4111-8111-111111111111';
  assert e.start_time is null and e.starts_at is null and e.ends_at is null and e.end_time is null, 'cleared start time clears starts_at / ends_at';
end $$;
reset role;

-- lineup sync: DJs and promoters reach event_people (what the card shows) and the text columns
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000001'); set local role authenticated;
do $$
declare r jsonb; names text;
begin
  perform public.edit_event('11111111-1111-4111-8111-111111111111', '{}', '{"entertainers":["DJ Two","DJ Three","dj two"," "],"promoters":["New Promo","Second Promo"]}');
  select string_agg(coalesce(raw_name, ''), ',' order by billing_order) into names from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'entertainer' and status = 'confirmed';
  assert names = 'DJ Two,DJ Three', 'lineup replaced in the given order, duplicates and blanks dropped: ' || coalesce(names, 'null');
  select string_agg(raw_name, ',' order by billing_order) into names from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'promoter' and status = 'confirmed';
  assert names = 'New Promo,Second Promo', 'promoters synced: ' || coalesce(names, 'null');
  assert (select promoter from public.events where id = '11111111-1111-4111-8111-111111111111') = 'New Promo', 'events.promoter = first promoter';
  assert (select performers::text from public.events where id = '11111111-1111-4111-8111-111111111111') like '%DJ Three%', 'events.performers updated';
  assert not exists (select 1 from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'entertainer' and raw_name = 'DJ One'), 'removed DJ is gone';
  assert (select count(*) from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'entertainer') = 2, 'no duplicate rows';
  -- same call again changes nothing
  perform public.edit_event('11111111-1111-4111-8111-111111111111', '{}', '{"entertainers":["DJ Two","DJ Three"]}');
  assert (select count(*) from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'entertainer') = 2, 'idempotent';
  -- empty list clears; a missing key leaves the list alone
  perform public.edit_event('11111111-1111-4111-8111-111111111111', '{}', '{"promoters":[]}');
  assert (select promoter from public.events where id = '11111111-1111-4111-8111-111111111111') is null and
         not exists (select 1 from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'promoter'), 'empty promoter list clears';
  assert (select count(*) from public.event_people where event_id = '11111111-1111-4111-8111-111111111111' and role = 'entertainer') = 2, 'entertainers untouched when not sent';
end $$;
reset role;

-- admin: any event, including one with no owner
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003'); set local role authenticated;
do $$ begin
  perform public.edit_event('33333333-3333-4333-8333-333333333333', '{"title":"Legacy Night (fixed)"}');
  perform public.set_event_primary_media('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000001');
  assert (select title from public.events where id = '33333333-3333-4333-8333-333333333333') = 'Legacy Night (fixed)', 'admin edits a legacy event';
  assert (select count(*) from public.event_primary_media()) = 1, 'admin sets a cover on someone else''s event';
end $$;
reset role;
select 'EVENT EDIT TESTS PASSED';
rollback;
