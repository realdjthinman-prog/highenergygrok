-- Phase C: attach-or-create scenarios (run by run_auth_flyer_dedup.sh). Synthetic users / events / hashes only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-a000-000000000002', 'other@example.test'),
  ('00000000-0000-4000-a000-000000000003', 'admin@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-a000-000000000003');
insert into he_private.settings values ('fingerprint_hmac_key', 'test-key') on conflict (key) do update set value = 'test-key';

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
-- a flyer url in the user's folder, and a server-signed fingerprint for it
create or replace function pg_temp.url(u text, f text) returns text language sql as $f$
  select 'https://abc.supabase.co/storage/v1/object/public/flyers/u/' || u || '/' || f $f$;
create or replace function pg_temp.fp(u text, f text, sha text, ph text, w int default 1080, h int default 1350, b int default 200000) returns jsonb language sql as $f$
  select jsonb_build_object('v', 1, 'sha256', sha, 'phash', ph, 'width', w, 'height', h, 'bytes', b, 'url', pg_temp.url(u, f),
    'flyer_media_type', 'image', 'storage_paths', jsonb_build_array('u/' || u || '/' || f),
    'sig', encode(hmac(concat_ws('|', 1, sha, ph, w, h, b, pg_temp.url(u, f)), 'test-key', 'sha256'), 'hex')) $f$;
create or replace function pg_temp.ev(u text, f text, extra jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('title', 'Bashment Night', 'event_date', '2026-12-19', 'venue', 'Club Test', 'venue_address', '100 Main St',
    'start_time', '21:00', 'end_time', '02:00', 'status', 'active', 'flyer_url', pg_temp.url(u, f),
    'ticket_pricing_tiers', '[{"name":"GA","price":20}]'::jsonb, 'performers', '["DJ One"]'::jsonb) || extra $f$;
create or replace function pg_temp.submit(u text, f text, sha text, ph text, extra jsonb default '{}', people jsonb default '[{"name":"DJ One","role":"entertainer"}]',
                                          choice jsonb default null, w int default 1080, h int default 1350, b int default 200000, signed boolean default true) returns jsonb language sql as $f$
  select public.submit_flyer(pg_temp.ev(u, f, extra), null, people, '[]'::jsonb,
           case when signed then pg_temp.fp(u, f, sha, ph, w, h, b) else jsonb_build_object('sha256', sha, 'flyer_media_type', 'image') end,
           jsonb_build_object('event', pg_temp.ev(u, f, extra), 'people', people), choice) $f$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table r (k text primary key, v jsonb); grant all on r to authenticated;
create or replace function pg_temp.sha(c text) returns text language sql as $f$ select repeat(c, 64 / length(c)) $f$;

-- ── owner posts the event (primary flyer) ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare o text := '00000000-0000-4000-a000-000000000001'; x jsonb; e uuid; n int;
begin
  x := pg_temp.submit(o, 'main.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  assert x->>'action' = 'created', 'created: ' || x::text; e := (x->>'event_id')::uuid; insert into r values ('e', to_jsonb(e::text));

  -- re-upload of the same file, same day: duplicate, nothing posted, owner may re-read / replace
  x := pg_temp.submit(o, 'main-again.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f');
  -- (the server fingerprint is of the stored bytes, so the same file uploaded again under a new name has the same sha)
  assert x->>'action' = 'duplicate' and (x->>'event_id')::uuid = e, 're-upload = duplicate: ' || x::text;
  assert x->'options' ? 'reread' and x->'options' ? 'replace_primary', 'owner gets re-read / replace';
  assert (select count(*) from public.events where title = 'Bashment Night') = 1;

  -- the same file on a date a month later: a new event (series handles grouping)
  x := pg_temp.submit(o, 'main-jan.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f', '{"event_date":"2027-01-16"}');
  assert x->>'action' = 'created' and (x->>'event_id')::uuid <> e, 'same file, new date = new event: ' || x::text;
  -- the next day: ask (date fix or the next night?)
  x := pg_temp.submit(o, 'main-next.jpg', pg_temp.sha('a1'), '0f0f0f0f0f0f0f0f', '{"event_date":"2026-12-20"}');
  assert x->>'action' = 'ask' and x->>'kind' = 'near_date' and x->>'preselect' = 'new_event', 'next day asks: ' || x::text;

  -- ── 5 per-entertainer flyers: 4 more flyers, different pictures, each naming one more DJ ──
  for n in 2..5 loop
    x := pg_temp.submit(o, 'dj' || n || '.jpg', pg_temp.sha('b' || n), lpad(to_hex(n * 1234567), 8, '0') || 'ffffffff',
           jsonb_build_object('performers', jsonb_build_array('DJ ' || n)), jsonb_build_array(jsonb_build_object('name', 'DJ ' || n, 'role', 'entertainer')));
    assert x->>'action' = 'added_promo' and (x->>'event_id')::uuid = e and (x->>'undo')::boolean, 'promo ' || n || ': ' || x::text;
    insert into r values ('m' || n, x->'media_id');
  end loop;
  assert (select jsonb_array_length(performers) from public.events where id = e) = 5, 'card merges all 5 entertainers';
  assert (select count(*) from public.event_people where event_id = e and role = 'entertainer') = 5, '5 linked people';
  assert (select count(*) from public.event_media where event_id = e and is_flyer and status = 'approved') = 4, '4 promo flyers';
  assert (select array_agg(sort_order order by created_at, sort_order) from public.event_media where event_id = e) = array[1,2,3,4], 'upload order';
  assert (select count(*) from public.event_people where event_id = e and source_media_id is not null) = 4, 'provenance on people';
  assert (select media_count from public.events where id = e) = 4;
  -- one of them again (exact file of a PROMO flyer): duplicate
  x := pg_temp.submit(o, 'dj3-copy.jpg', pg_temp.sha('b3'), lpad(to_hex(3 * 1234567), 8, '0') || 'ffffffff',
         '{"performers":["DJ 3"]}', '[{"name":"DJ 3","role":"entertainer"}]');
  assert x->>'action' = 'duplicate' and x->'flyer'->>'kind' = 'promo', 'promo re-upload = duplicate: ' || x::text;

  -- a different flyer with nothing new (also: an unsigned upload with no new info)
  x := pg_temp.submit(o, 'plain.jpg', pg_temp.sha('c1'), 'aaaaaaaaaaaaaaaa', '{}', '[{"name":"DJ One","role":"entertainer"}]', null, 1080, 1350, 200000, false);
  assert x->>'action' = 'nothing_new', 'unknown fingerprint + no new info = nothing new: ' || x::text;

  -- ── time change: material -> ask with the diff ──
  x := pg_temp.submit(o, 'late.jpg', pg_temp.sha('d1'), '5555555555555555', '{"start_time":"22:00"}');
  assert x->>'action' = 'ask' and x->>'kind' = 'material' and x->>'preselect' = 'replace_primary', 'time change asks: ' || x::text;
  assert exists (select 1 from jsonb_array_elements(x->'diff'->'material') d where d->>'field' = 'start_time' and d->>'before' = '21:00' and d->>'after' = '22:00'), 'diff shows the time';
  -- "add to promo flyers" keeps the details
  x := pg_temp.submit(o, 'late.jpg', pg_temp.sha('d1'), '5555555555555555', '{"start_time":"22:00"}', '[{"name":"DJ One","role":"entertainer"}]',
         jsonb_build_object('action', 'add_promo', 'event_id', e));
  assert x->>'action' = 'added_promo' and (select left(start_time::text, 5) from public.events where id = e) = '21:00', 'add_promo does not change details';
  perform public.remove_event_media((x->>'media_id')::uuid);
  -- "replace main flyer (update details)": new primary, time updated, old file queued (not deleted)
  x := pg_temp.submit(o, 'late.jpg', pg_temp.sha('d1'), '5555555555555555', '{"start_time":"22:00"}', '[{"name":"DJ One","role":"entertainer"}]',
         jsonb_build_object('action', 'replace_primary', 'event_id', e));
  assert x->>'action' = 'replaced', 'replaced: ' || x::text;
  assert (select left(start_time::text, 5) = '22:00' and flyer_url like '%/late.jpg' and flyer_hash = pg_temp.sha('d1') from public.events where id = e), 'primary + time updated';
  assert (select field_sources->>'start_time' from public.events where id = e) = 'primary';

  -- ── higher-quality copy of the (new) main flyer: near dHash, more pixels -> ask, replace preselected ──
  x := pg_temp.submit(o, 'late-hq.jpg', pg_temp.sha('d2'), '5555555555555557', '{"start_time":"22:00"}', '[{"name":"DJ One","role":"entertainer"}]', null, 2160, 2700, 900000);
  assert x->>'action' = 'ask' and x->>'kind' = 'higher_quality' and x->>'preselect' = 'replace_flyer', 'higher quality asks: ' || x::text;
  -- a smaller copy: already posted, replace offered but not preselected
  x := pg_temp.submit(o, 'late-small.jpg', pg_temp.sha('d3'), '5555555555555557', '{"start_time":"22:00"}', '[{"name":"DJ One","role":"entertainer"}]', null, 540, 675, 50000);
  assert x->>'action' = 'duplicate' and x->>'quality' = 'same_or_lower' and x->'options' ? 'replace_flyer' and not (x ? 'preselect'), 'smaller copy: ' || x::text;
  x := pg_temp.submit(o, 'late-hq.jpg', pg_temp.sha('d2'), '5555555555555557', '{"start_time":"22:00"}', '[{"name":"DJ One","role":"entertainer"}]',
         jsonb_build_object('action', 'replace_flyer', 'event_id', e), 2160, 2700, 900000);
  assert x->>'action' = 'replaced' and (select flyer_width from public.events where id = e) = 2160, 'quality upgrade swapped in';

  -- ── a promo flyer's removal takes only what it alone added ──
  perform public.remove_event_media((select (v #>> '{}')::uuid from r where k = 'm4'));
  assert not exists (select 1 from jsonb_array_elements_text((select performers from public.events where id = e)) p where p = 'DJ 4'), 'DJ 4 gone from the card';
  assert not exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id where ep.event_id = e and p.name = 'DJ 4'), 'DJ 4 unlinked';
  assert exists (select 1 from jsonb_array_elements_text((select performers from public.events where id = e)) p where p = 'DJ 5'), 'others stay';
  -- a name two flyers share stays when one of them is removed (re-attributed to the other)
  x := pg_temp.submit(o, 'dj6.jpg', pg_temp.sha('f6'), '1111000011110000', '{"performers":["DJ Six"],"start_time":"22:00"}', '[{"name":"DJ Six","role":"entertainer"}]');
  assert x->>'action' = 'added_promo', 'dj6: ' || x::text; insert into r values ('m6', x->'media_id');
  x := pg_temp.submit(o, 'dj67.jpg', pg_temp.sha('f7'), '0000111100001111', '{"performers":["DJ Six","DJ Seven"],"start_time":"22:00"}',
         '[{"name":"DJ Six","role":"entertainer"},{"name":"DJ Seven","role":"entertainer"}]');
  assert x->>'action' = 'added_promo' and x->'diff'->'additive' @> '[{"field":"entertainer","add":["DJ Seven"]}]', 'only DJ Seven is new: ' || x::text;
  insert into r values ('m7', x->'media_id');
  perform public.remove_event_media((select (v #>> '{}')::uuid from r where k = 'm6'));
  assert exists (select 1 from jsonb_array_elements_text((select performers from public.events where id = e)) p where p = 'DJ Six'), 'DJ Six kept (also on the other flyer)';
  assert (select field_sources->>('entertainer:' || public.normalize_person_name('DJ Six')) from public.events where id = e) = (select v #>> '{}' from r where k = 'm7'), 're-attributed';
  -- undo of an auto-added flyer removes what it added
  perform public.remove_event_media((select (v #>> '{}')::uuid from r where k = 'm7'));
  assert not exists (select 1 from jsonb_array_elements_text((select performers from public.events where id = e)) p where p in ('DJ Six', 'DJ Seven')), 'undo removed its names';
  -- reorder the rollout
  perform public.reorder_event_media(e, array[(select (v #>> '{}')::uuid from r where k = 'm5'), (select (v #>> '{}')::uuid from r where k = 'm2')]);
  assert (select sort_order from public.event_media where id = (select (v #>> '{}')::uuid from r where k = 'm5')) = 1, 'owner reorder';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.storage_cleanup where path = 'u/00000000-0000-4000-a000-000000000001/main.jpg' and done_at is null), 'old flyer queued for the sweep (not deleted)';
  assert exists (select 1 from public.storage_cleanup where path like '%/dj4.jpg'), 'removed promo flyer queued';
end $$;

-- ── a non-owner uploads: goes to the owner as pending, with the diff ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000002'); set local role authenticated;
do $$
declare u text := '00000000-0000-4000-a000-000000000002'; e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); x jsonb;
begin
  x := pg_temp.submit(u, 'guest.jpg', pg_temp.sha('e1'), '3333333333333333', '{"performers":["MC Guest"],"start_time":"22:00"}',
         '[{"name":"MC Guest","role":"host"}]');
  assert x->>'action' = 'pending' and (x->>'event_id')::uuid = e, 'non-owner additive -> pending: ' || x::text;
  insert into r values ('pend', x->'media_id');
  assert (select hosts from public.events where id = e) is null or not (select hosts from public.events where id = e) ? 'MC Guest', 'not merged until approved';
  -- a non-owner material change is pending too, and they can't force a replace
  x := pg_temp.submit(u, 'guest2.jpg', pg_temp.sha('e2'), '6666666666666666', '{"start_time":"23:00"}');
  assert x->>'action' = 'pending' and x->'diff'->'material' @> '[{"field":"start_time"}]', 'non-owner material -> pending: ' || x::text;
  begin
    perform pg_temp.submit(u, 'guest3.jpg', pg_temp.sha('e3'), '7777777777777777', '{"start_time":"23:00"}', '[]', jsonb_build_object('action', 'replace_primary', 'event_id', e));
    assert false, 'non-owner replaced the flyer';
  exception when insufficient_privilege then null; end;
  -- owner-only: can't remove the owner's promo flyers, can't review
  begin perform public.remove_event_media((select (v #>> '{}')::uuid from r where k = 'm2')); assert false, 'non-owner removed a promo';
  exception when insufficient_privilege then null; end;
  begin perform public.review_event_media((select (v #>> '{}')::uuid from r where k = 'pend'), true); assert false, 'non-owner reviewed';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.list_pending_media()) = 0, 'not their queue';
  assert (select count(*) from public.event_media where status = 'pending') = 0, 'pending rows not readable directly';
  assert public.discard_uploads(array['u/' || u || '/unused.jpg', 'u/00000000-0000-4000-a000-000000000001/main.jpg']) = 1, 'only own files can be given back';
end $$;
reset role;

-- ── owner: notification + review queue with the diff, approve merges ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$
declare e uuid := (select (v #>> '{}')::uuid from r where k = 'e'); p uuid := (select (v #>> '{}')::uuid from r where k = 'pend'); x jsonb;
begin
  assert (select count(*) from public.notifications where kind = 'pending_media' and read_at is null) = 2, 'owner notified twice';
  assert (select count(*) from public.list_pending_media()) = 2, 'owner queue';
  assert (select diff->'additive' @> '[{"field":"host"}]' from public.list_pending_media() where media_id = p), 'diff shown at approval';
  x := public.review_event_media(p, true);
  assert x->>'status' = 'approved' and (select hosts ? 'MC Guest' from public.events where id = e), 'approved -> merged';
  x := public.review_event_media((select media_id from public.list_pending_media() limit 1), false);
  assert x->>'status' = 'rejected' and (select left(start_time::text, 5) from public.events where id = e) = '22:00', 'declined: nothing changed';
end $$;
reset role;

-- ── admin global queue, sweep ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000003'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.list_pending_media(null, true)) = 0, 'admin global queue (empty now)';
end $$;
reset role;
-- ── videos are public: anon sees every APPROVED video (promo / live / recap) with its url; never pending or rejected ──
insert into public.event_media (event_id, media_type, url, poster_url, category, status, is_flyer) select e, 'video', v.url, 'https://x.test/p.jpg', v.cat, v.st, false
  from (values ('https://x.test/dd-promo.mp4', 'promo', 'approved'), ('https://x.test/dd-live.mp4', 'live', 'approved'), ('https://x.test/dd-recap.mp4', 'recap', 'approved'),
               ('https://x.test/dd-pending.mp4', 'live', 'pending'), ('https://x.test/dd-rejected.mp4', 'recap', 'rejected')) v(url, cat, st),
       (select (v #>> '{}')::uuid as e from r where k = 'e') ev;
select set_config('he.test_event', (select (v #>> '{}') from r where k = 'e'), true);
select pg_temp.as_user('anon'); set local role anon;
do $$ declare e uuid := current_setting('he.test_event')::uuid; begin
  assert (select count(*) from public.list_event_media(e) where url like '%dd-%') = 3, 'anon sees exactly the three approved videos';
  assert (select count(*) from public.list_event_media(e) where url in ('https://x.test/dd-promo.mp4', 'https://x.test/dd-live.mp4', 'https://x.test/dd-recap.mp4') and not gated) = 3, 'promo, live and recap video urls are public';
  assert not exists (select 1 from public.list_event_media(e) where url like '%pending%' or url like '%rejected%'), 'anon never sees pending or rejected media';
  assert not exists (select 1 from public.list_event_media(e) where url is null), 'no url is hidden from anon';
end $$;
reset role;
delete from public.event_media where url like 'https://x.test/dd-%';

select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare n int; begin
  assert (select count(*) from public.storage_cleanup_due(100)) = 0, 'nothing due before 24 h';
end $$;
reset role;
update public.storage_cleanup set not_before = now() - interval '1 minute';
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare ids bigint[]; paths text[]; begin
  select array_agg(id), array_agg(path) into ids, paths from public.storage_cleanup_due(100);
  assert 'u/00000000-0000-4000-a000-000000000001/main.jpg' = any (paths), 'replaced main flyer is due';
  assert not ('u/00000000-0000-4000-a000-000000000001/late-hq.jpg' = any (paths)), 'the current flyer is never due';
  perform public.storage_cleanup_done(ids);
end $$;
reset role;
do $$ begin
  -- a queued path that is still referenced (e.g. the same object reused) is kept, not deleted
  insert into public.storage_cleanup (path, not_before) values ('u/00000000-0000-4000-a000-000000000001/late-hq.jpg', now() - interval '1 minute');
end $$;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ begin
  assert not exists (select 1 from public.storage_cleanup_due(100) where path like '%late-hq.jpg'), 'referenced file kept';
end $$;
reset role;
do $$ begin
  assert (select kept_reason from public.storage_cleanup where path like '%late-hq.jpg') = 'still referenced';
  assert not has_function_privilege('authenticated', 'public.storage_cleanup_due(integer)', 'execute'), 'sweep is service-role only';
  assert not has_function_privilege('anon', 'public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute');
end $$;
select 'FLYER DEDUP TESTS PASSED';
rollback;
