-- Run by run_flyer_media.sh against a THROWAWAY database (stub_events.sql + a stub storage.buckets). Never run on Supabase.
\set ON_ERROR_STOP on
create or replace function pg_temp.expect_error(sql text, needle text) returns void language plpgsql as $$
begin
  execute sql;
  raise exception 'expected an error containing "%" for: %', needle, sql;
exception when others then
  if sqlerrm not like '%' || needle || '%' then raise exception 'wrong error "%" (wanted "%")', sqlerrm, needle; end if;
end $$;

insert into public.events (id, title, flyer_url) values
  ('00000000-0000-4000-8000-000000000001', 'Fresh', 'https://x.supabase.co/storage/v1/object/public/flyers/a-poster.jpg'),
  ('00000000-0000-4000-8000-000000000002', 'Old', 'https://x.supabase.co/storage/v1/object/public/flyers/o.jpg');
update public.events set created_at = now() - interval '2 hours' where title = 'Old';

do $$
declare ok boolean; r record; u text := 'https://abc.supabase.co/storage/v1/object/public/flyers/1-abc.mp4';
begin
  -- defaults: existing + new events are image flyers
  assert (select count(*) from public.events where flyer_media_type = 'image' and flyer_media_url is null) = 2, 'defaults';

  -- anon, fresh event: allowed once
  set local role anon;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  ok := public.set_event_flyer_media('00000000-0000-4000-8000-000000000001', 'video', u);
  assert ok, 'fresh event should accept media';
  -- second call (already has media): refused, returns false
  ok := public.set_event_flyer_media('00000000-0000-4000-8000-000000000001', 'gif', 'https://abc.supabase.co/storage/v1/object/public/flyers/2.gif');
  assert not ok, 'must not overwrite';
  -- old event: refused
  ok := public.set_event_flyer_media('00000000-0000-4000-8000-000000000002', 'video', u);
  assert not ok, 'old event must be refused';
  -- unknown id: false
  ok := public.set_event_flyer_media('00000000-0000-4000-8000-0000000000ff', 'video', u);
  assert not ok, 'unknown event';
  -- bad type / url
  perform pg_temp.expect_error($q$select public.set_event_flyer_media('00000000-0000-4000-8000-000000000001', 'image', 'https://abc.supabase.co/storage/v1/object/public/flyers/x.mp4')$q$, 'type must be');
  perform pg_temp.expect_error($q$select public.set_event_flyer_media('00000000-0000-4000-8000-000000000001', 'video', 'https://evil.example.com/storage/v1/object/public/flyers/x.mp4')$q$, 'url must be');
  perform pg_temp.expect_error($q$select public.set_event_flyer_media('00000000-0000-4000-8000-000000000001', 'video', 'https://abc.supabase.co/storage/v1/object/public/other/x.mp4')$q$, 'url must be');
  perform pg_temp.expect_error($q$select public.set_event_flyer_media('00000000-0000-4000-8000-000000000001', 'video', 'https://abc.supabase.co/storage/v1/object/public/flyers/../x.mp4')$q$, 'url must be');
  -- anon cannot write the columns directly... (no table privileges are granted by the stub, so only the function path matters)
  reset role;
  perform set_config('request.jwt.claims', '', true);

  select flyer_media_type t, flyer_media_url u into r from public.events where title = 'Fresh';
  assert r.t = 'video' and r.u = u, 'row updated';
  select flyer_media_type t, flyer_media_url u into r from public.events where title = 'Old';
  assert r.t = 'image' and r.u is null, 'old row untouched';

  -- admin session may fix any row
  ok := public.set_event_flyer_media('00000000-0000-4000-8000-000000000002', 'gif', 'https://abc.supabase.co/storage/v1/object/public/flyers/3.gif');
  assert ok, 'admin override';

  -- table constraints
  perform pg_temp.expect_error($q$update public.events set flyer_media_type = 'audio' where title = 'Fresh'$q$, 'events_flyer_media_type_check');
  perform pg_temp.expect_error($q$update public.events set flyer_media_url = null where title = 'Fresh'$q$, 'events_flyer_media_url_check');
end $$;

select 'flyer media tests: PASSED' as result;
