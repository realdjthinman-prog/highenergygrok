-- Phase A: sign-in + ownership (run by run_auth_flyer_dedup.sh). Synthetic users / events only.
\set ON_ERROR_STOP on
begin;
create temp table flags as select :with_series::int as with_series;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-a000-000000000002', 'other@example.test'),
  ('00000000-0000-4000-a000-000000000003', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000003');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
create or replace function pg_temp.ev(t text) returns jsonb language sql as $f$
  select jsonb_build_object('title', t, 'event_date', '2026-12-19', 'venue', 'Club Test', 'start_time', '21:00',
    'flyer_url', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/00000000-0000-4000-a000-000000000001/a.jpg',
    'status', 'active', 'performers', jsonb_build_array('DJ One'))
$f$;
create temp table res (k text primary key, v jsonb); grant all on res to anon, authenticated;
create or replace function pg_temp.denied(sql text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when insufficient_privilege then return true; when others then
  return sqlerrm ~* '(permission denied|sign in|only the event|row-level security)'; end $f$;
grant execute on function pg_temp.denied(text) to anon, authenticated;

-- anon: read-only
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.denied($q$select public.publish_event(pg_temp.ev('X'), null, '[]', '[]')$q$), 'anon cannot call publish_event';
  assert pg_temp.denied($q$select public.submit_flyer(pg_temp.ev('X'))$q$), 'anon cannot call submit_flyer';
  assert pg_temp.denied($q$insert into public.events (title) values ('direct')$q$), 'anon cannot insert events';
  assert pg_temp.denied($q$update public.events set title = 'x'$q$), 'anon cannot update events';
  assert pg_temp.denied($q$insert into storage.objects (bucket_id, name) values ('flyers', 'anon.jpg')$q$), 'anon cannot upload (old policy dropped)';
  assert (select count(*) from public.events) >= 0, 'anon can read events';
end $$;
reset role;

-- owner publishes through submit_flyer
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
insert into res select 'created', public.submit_flyer(pg_temp.ev('Owner Night'), null,
  '[{"name":"DJ One","role":"entertainer"}]'::jsonb, '[]'::jsonb,
  '{"flyer_media_type":"video","flyer_media_url":"https://abc.supabase.co/storage/v1/object/public/flyers/u/00000000-0000-4000-a000-000000000001/a.mp4"}');
do $$ begin
  assert not pg_temp.denied($q$insert into storage.objects (bucket_id, name, owner) values ('flyers', 'u/00000000-0000-4000-a000-000000000001/x.jpg', '00000000-0000-4000-a000-000000000001')$q$), 'user uploads in own folder';
  assert pg_temp.denied($q$insert into storage.objects (bucket_id, name) values ('flyers', 'u/00000000-0000-4000-a000-000000000002/x.jpg')$q$), 'user cannot upload into another user''s folder';
  assert pg_temp.denied($q$insert into storage.objects (bucket_id, name) values ('flyers', 'top-level.jpg')$q$), 'user cannot upload outside u/<id>/';
  delete from storage.objects where name = 'u/00000000-0000-4000-a000-000000000001/x.jpg';
  update storage.objects set name = 'u/00000000-0000-4000-a000-000000000001/y.jpg' where name = 'u/00000000-0000-4000-a000-000000000001/x.jpg';
  reset role;
  assert exists (select 1 from storage.objects where name = 'u/00000000-0000-4000-a000-000000000001/x.jpg'), 'no client deletes or renames (sweep only)';
  perform pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
  assert pg_temp.denied($q$update public.events set title = 'x'$q$), 'signed-in users do not write the table directly either';
  assert pg_temp.denied($q$select public.publish_event(pg_temp.ev('X'), null, '[]', '[]')$q$), 'signed-in users cannot bypass submit_flyer';
end $$;
reset role;
do $$
declare r jsonb := (select v from res where k = 'created'); e record;
begin
  assert r->>'action' = 'created', 'submit_flyer created';
  select * into e from public.events where id = (r->>'event_id')::uuid;
  assert e.owner_id = '00000000-0000-4000-a000-000000000001', 'owner_id = auth.uid()';
  assert e.status = 'active' and not e.is_hidden, 'restricted publish defaults';
  assert e.flyer_media_type = 'video' and e.flyer_media_url like '%a.mp4', 'video flyer media set in the same call';
  assert (select count(*) from public.event_people where event_id = e.id) = 1, 'people linked through publish_event';
  if (select with_series from flags) = 1 then
    assert e.inserted_via = 'publish_event', 'series auto-link still sees a user publish (he.series_auto on)';
  end if;
end $$;

-- another signed-in user: cannot edit, remove or change the flyer media
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$ declare v_id text := (select v->>'event_id' from res where k = 'created'); begin
  assert pg_temp.denied(format($q$select public.update_event(%L, '{"title":"hijack"}')$q$, v_id)), 'non-owner cannot update_event';
  assert pg_temp.denied(format($q$select public.remove_event(%L)$q$, v_id)), 'non-owner cannot remove';
  assert pg_temp.denied(format($q$select public.set_event_flyer_media(%L, 'gif', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/x/b.gif')$q$, v_id)), 'non-owner cannot set flyer media';
  assert not public.he_can_manage(v_id::uuid), 'he_can_manage false for non-owner';
  assert not public.he_can_manage(gen_random_uuid()), 'he_can_manage false (no error) for an unknown id';
end $$;
reset role;

-- owner: edit, remove, restore; unknown columns refused
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare v_id uuid := (select (v->>'event_id')::uuid from res where k = 'created'); r jsonb; begin
  r := public.update_event(v_id, '{"title":"Owner Night (edited)","start_time":"22:00","performers":["DJ One","DJ Two"]}');
  assert r->>'title' = 'Owner Night (edited)' and r->>'start_time' = '22:00' and jsonb_array_length(r->'performers') = 2, 'owner edits';
  begin perform public.update_event(v_id, '{"owner_id":"00000000-0000-4000-a000-000000000002"}'); assert false, 'owner_id edit must fail';
  exception when assert_failure then raise; when others then null; end;
  perform public.remove_event(v_id);
  assert (select is_hidden and removed_at is not null and status = 'removed' from public.events where events.id = v_id), 'removed = status removed + hidden + removed_at';
  perform public.restore_event(v_id);
  assert (select not is_hidden and removed_at is null and status = 'active' from public.events where events.id = v_id), 'restored to its previous status';
  perform public.set_event_flyer_media(v_id::text, 'gif', 'https://abc.supabase.co/storage/v1/object/public/flyers/u/00000000-0000-4000-a000-000000000001/b.gif');
  assert (select flyer_media_type = 'gif' from public.events where events.id = v_id), 'owner sets flyer media';
end $$;
reset role;

-- admin: manages anyone's event and legacy events (owner null)
insert into public.events (title, event_date, legacy_id) values ('Legacy Night', '2026-01-01', 'L-1');
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin
  perform public.update_event((select (v->>'event_id')::uuid from res where k = 'created'), '{"dress_code":"All black"}');
  perform public.update_event((select id from public.events where legacy_id = 'L-1'), '{"dress_code":"Smart"}');
  assert public.he_is_admin(), 'admin recognised';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ begin
  assert pg_temp.denied(format($q$select public.update_event(%L, '{"title":"x"}')$q$, (select id from public.events where legacy_id = 'L-1'))), 'owner cannot edit a legacy (owner-less) event';
end $$;
reset role;

-- series functions: anon cannot link/unlink
do $$ begin
  if to_regprocedure('public.link_event_series(uuid,text)') is not null then
    assert not has_function_privilege('anon', 'public.link_event_series(uuid,text)', 'execute'), 'anon cannot link series';
    assert not has_function_privilege('anon', 'public.unlink_event_series(uuid)', 'execute'), 'anon cannot unlink series';
    assert not has_function_privilege('authenticated', 'public.end_series(text,date,text)', 'execute'), 'end_series admin only';
  end if;
  assert not has_function_privilege('anon', 'public.set_event_flyer_media(text,text,text)', 'execute'), 'anon cannot set flyer media';
  assert not has_function_privilege('anon', 'public.publish_event(jsonb,jsonb,jsonb,jsonb)', 'execute'), 'anon cannot publish';
  assert not has_table_privilege('anon', 'public.app_admins', 'select') and not has_table_privilege('authenticated', 'public.app_admins', 'select'), 'app_admins not readable';
  -- every SECURITY DEFINER function in public pins its search_path
  assert not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname = 'public' and p.prosecdef and (p.proname like 'he\_%' or p.proname in ('submit_flyer','update_event','remove_event','restore_event','set_event_flyer_media'))
                        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 'definer functions pin search_path';
  assert not has_function_privilege('anon', 'public.he_can_manage(uuid)', 'execute'), 'anon cannot probe he_can_manage';
end $$;
-- event_media: anon reads only through list_event_media; every APPROVED item (promo, live, recap video) is public, pending / rejected never are
insert into public.event_media (event_id, media_type, url, category, status) values
  ((select id from public.events where legacy_id = 'L-1'), 'video', 'https://x.test/live.mp4', 'live', 'approved'),
  ((select id from public.events where legacy_id = 'L-1'), 'image', 'https://x.test/promo.jpg', 'promo', 'approved'),
  ((select id from public.events where legacy_id = 'L-1'), 'image', 'https://x.test/pending.jpg', 'promo', 'pending'),
  ((select id from public.events where legacy_id = 'L-1'), 'video', 'https://x.test/recap.mp4', 'recap', 'approved'),
  ((select id from public.events where legacy_id = 'L-1'), 'video', 'https://x.test/pending-live.mp4', 'live', 'pending'),
  ((select id from public.events where legacy_id = 'L-1'), 'video', 'https://x.test/rejected.mp4', 'live', 'rejected');
select pg_temp.as_user('anon'); set local role anon;
do $$ declare e uuid := (select id from public.events where legacy_id = 'L-1'); begin
  assert pg_temp.denied($q$select count(*) from public.event_media$q$), 'anon cannot read event_media directly';
  assert (select count(*) from public.list_event_media(e)) = 3, 'only approved media listed (promo image, live video, recap video)';
  assert (select url = 'https://x.test/live.mp4' and not gated from public.list_event_media(e) where category = 'live'), 'anon sees the approved live video';
  assert (select url = 'https://x.test/recap.mp4' and not gated from public.list_event_media(e) where category = 'recap'), 'anon sees the approved recap video';
  assert not exists (select 1 from public.list_event_media(e) where url like '%pending%' or url like '%rejected%'), 'anon never sees pending or rejected media';
  assert (select url = 'https://x.test/promo.jpg' from public.list_event_media(e) where media_type = 'image'), 'promo image public';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$ declare e uuid := (select id from public.events where legacy_id = 'L-1'); begin
  assert (select url = 'https://x.test/live.mp4' from public.list_event_media(e) where category = 'live'), 'signed-in users get the live video';
  assert (select count(*) from public.event_media) = 3, 'signed-in direct reads see approved rows only';
end $$;
reset role;

select 'AUTH OWNERSHIP TESTS PASSED';
rollback;
