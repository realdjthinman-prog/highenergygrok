-- One side of the two-session race test (run_auth_flyer_dedup.sh starts two of these at once). :hold = seconds to keep
-- the transaction open after submitting, so the other session has to wait for it.
\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-a000-0000000000a1"}', true);
set local role authenticated;
select public.submit_flyer(
  jsonb_build_object('title', 'Race Night', 'event_date', '2026-12-31', 'venue', 'Race Club', 'flyer_url', u),
  null, '[]'::jsonb, '[]'::jsonb,
  jsonb_build_object('v', 1, 'sha256', s, 'phash', 'abcdabcdabcdabcd', 'width', 1, 'height', 1, 'bytes', 1, 'url', u, 'flyer_media_type', 'image',
    'sig', encode(hmac(concat_ws('|', 1, s, 'abcdabcdabcdabcd', 1, 1, 1, u), 'race-key', 'sha256'), 'hex')))->>'action' as action
  from (select 'https://abc.supabase.co/storage/v1/object/public/flyers/u/00000000-0000-4000-a000-0000000000a1/race-' || :'side' || '.jpg' as u,
               repeat('9e', 32) as s) x;
select pg_sleep(:hold);
commit;
