-- Phase B: fingerprint columns, helpers, pre-check, queues (run by run_auth_flyer_dedup.sh). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values ('00000000-0000-4000-a000-000000000001', 'owner@example.test'), ('00000000-0000-4000-a000-000000000002', 'other@example.test');
create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', json_build_object('role', r, 'sub', sub)::text, true); end $f$;
create or replace function pg_temp.denied(sql text) returns boolean language plpgsql as $f$
begin execute sql; return false; exception when insufficient_privilege then return true; when others then
  return sqlerrm ~* '(permission denied|sign in)'; end $f$;
grant execute on function pg_temp.denied(text) to anon, authenticated;

do $$ declare a uuid; b uuid; s text := repeat('ab', 32); begin
  assert public.he_hamming('0000000000000000', '000000000000000f') = 4;
  assert public.he_hamming('ffffffffffffffff', '0000000000000000') = 64;
  assert public.he_hamming('xyz', '0000000000000000') is null;
  assert public.he_similarity('0123456789abcdef', '0123456789abcdef') = 100;
  assert public.he_similarity('0000000000000000', 'ffffffff00000000') = 0;
  -- signature: same payload as api/_lib/fingerprint.js fpPayload ('1|<sha>|<phash>|w|h|bytes|url')
  assert public.he_fp_payload('{"v":1,"sha256":"a","phash":"b","width":1,"height":2,"bytes":3}', 'u') = '1|a|b|1|2|3|u';
  assert not public.he_fp_verified(jsonb_build_object('sha256', s, 'sig', 'x', 'url', 'u')), 'no key -> unverified';
  insert into he_private.settings values ('fingerprint_hmac_key', 'test-key');
  assert public.he_fp_verified(jsonb_build_object('v', 1, 'sha256', s, 'phash', '0000000000000000', 'width', 10, 'height', 20, 'bytes', 30, 'url', 'u',
    'sig', encode(hmac('1|' || s || '|0000000000000000|10|20|30|u', 'test-key', 'sha256'), 'hex'))), 'valid sig';
  assert not public.he_fp_verified(jsonb_build_object('v', 1, 'sha256', s, 'phash', '0000000000000000', 'width', 10, 'height', 20, 'bytes', 31, 'url', 'u',
    'sig', encode(hmac('1|' || s || '|0000000000000000|10|20|30|u', 'test-key', 'sha256'), 'hex'))), 'tampered bytes';
  assert public.he_fp_clean('{"sha256":"nope"}') is null and (public.he_fp_clean(jsonb_build_object('sha256', s, 'width', '12', 'phash', 'bad'))->>'width')::int = 12;

  -- the same file: one live primary per date; another date is allowed (new event)
  insert into public.events (title, event_date, flyer_hash) values ('A', '2026-12-19', s) returning id into a;
  begin insert into public.events (title, event_date, flyer_hash) values ('A again', '2026-12-19', s); assert false, 'dup allowed';
  exception when unique_violation then null; end;
  insert into public.events (title, event_date, flyer_hash) values ('A next month', '2027-01-16', s) returning id into b;
  -- event_media: same sha once per event
  insert into public.event_media (event_id, media_type, url, status, sha256, is_flyer) values (a, 'image', 'u1', 'approved', repeat('cd', 32), true);
  begin insert into public.event_media (event_id, media_type, url, status, sha256, is_flyer) values (a, 'image', 'u2', 'pending', repeat('cd', 32), true); assert false, 'media dup';
  exception when unique_violation then null; end;
  insert into public.event_media (event_id, media_type, url, status, sha256, is_flyer) values (a, 'image', 'u3', 'rejected', repeat('cd', 32), true); -- rejected doesn't count
  insert into public.event_media (event_id, media_type, url, status) values (a, 'video', 'v', 'approved'), (a, 'audio', 'au', 'approved'), (a, 'image', 'p', 'pending');
  assert (select media_count from public.events where id = a) = 3, 'media_count counts every approved type';
  update public.event_media set status = 'approved' where url = 'p';
  assert (select media_count from public.events where id = a) = 4;
  assert (select count(*) from public.he_event_flyers(a)) = 2, 'primary + 1 promo flyer (rejected excluded)';
end $$;

-- pre-check: signed-in only, date-aware, warning data
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.denied(format('select public.check_flyer_duplicate(%L)', repeat('ab', 32))), 'anon cannot pre-check';
  assert pg_temp.denied('select * from public.notifications'), 'anon cannot read notifications';
  assert pg_temp.denied('select * from public.storage_cleanup'), 'anon cannot read the cleanup queue';
end $$;
reset role;
insert into public.notifications (user_id, kind, title) values ('00000000-0000-4000-a000-000000000001', 'pending_media', 'n1'), ('00000000-0000-4000-a000-000000000002', 'pending_media', 'n2');
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare r jsonb; begin
  r := public.check_flyer_duplicate(repeat('ab', 32), '2026-12-19');
  assert jsonb_array_length(r) = 2, 'both events with that file';
  assert (select count(*) from jsonb_array_elements(r) x where (x->>'same_date')::boolean) = 1, 'one on the same date';
  r := public.check_flyer_duplicate(repeat('cd', 32));
  assert jsonb_array_length(r) = 1 and r->0->>'as' = 'promo', 'promo flyer found';
  assert jsonb_array_length(public.check_flyer_duplicate('bad')) = 0;
  assert (select count(*) from public.notifications) = 1, 'own notifications only';
  assert public.mark_notifications_read() = 1;
  assert pg_temp.denied('select * from public.he_dedup_config'), 'config is private';
  assert pg_temp.denied('select * from he_private.settings'), 'hmac key is private';
end $$;
reset role;

-- submit_flyer stores only a fingerprint signed for this very file
create or replace function pg_temp.signed(sha text, url text) returns jsonb language sql as $f$
  select jsonb_build_object('v', 1, 'sha256', sha, 'phash', '00000000000000ff', 'width', 1080, 'height', 1350, 'bytes', 1000, 'url', url,
    'storage_paths', jsonb_build_array('u/00000000-0000-4000-a000-000000000001/f.jpg', 'u/00000000-0000-4000-a000-000000000002/evil.jpg'),
    'sig', encode(hmac('1|' || sha || '|00000000000000ff|1080|1350|1000|' || url, 'test-key', 'sha256'), 'hex')) $f$;
grant execute on function pg_temp.signed(text, text) to authenticated;
select pg_temp.as_user('authenticated', '00000000-0000-4000-a000-000000000001'); set local role authenticated;
do $$ declare u text := 'https://abc.supabase.co/storage/v1/object/public/flyers/u/00000000-0000-4000-a000-000000000001/f.jpg'; r jsonb; e record; begin
  r := public.submit_flyer(jsonb_build_object('title', 'Signed', 'event_date', '2026-12-26', 'venue', 'V', 'flyer_url', u), null, '[]', '[]', pg_temp.signed(repeat('12', 32), u), '{"title":"Signed"}');
  select * into e from public.events where id = (r->>'event_id')::uuid;
  assert e.flyer_hash = repeat('12', 32) and e.flyer_fp_verified and e.flyer_width = 1080, 'signed fp stored';
  assert e.flyer_storage_paths = array['u/00000000-0000-4000-a000-000000000001/f.jpg'], 'only own-folder paths kept';
  assert e.primary_extracted->>'title' = 'Signed';
  -- a signed fp for a different file is not accepted
  r := public.submit_flyer(jsonb_build_object('title', 'Replay', 'event_date', '2026-12-27', 'venue', 'V', 'flyer_url', u || '2'), null, '[]', '[]', pg_temp.signed(repeat('34', 32), u), null);
  assert (select flyer_hash is null from public.events where id = (r->>'event_id')::uuid), 'replayed signature rejected';
  -- unsigned (browser-only) fingerprint: event created, nothing stored
  r := public.submit_flyer(jsonb_build_object('title', 'Unsigned', 'event_date', '2026-12-28', 'venue', 'V', 'flyer_url', u || '3'), null, '[]', '[]', jsonb_build_object('sha256', repeat('56', 32)), null);
  assert (select flyer_hash is null and not flyer_fp_verified from public.events where id = (r->>'event_id')::uuid), 'unsigned not stored';
end $$;
reset role;
select 'FLYER FINGERPRINT TESTS PASSED';
rollback;
