-- Social share out (run by run_social_share_out.sh on the live-like schema). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-000000000001', 'plain@example.test'),
  ('00000000-0000-4000-c000-000000000002', 'promoter@example.test'),
  ('00000000-0000-4000-c000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-c000-000000000004', 'venue@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-c000-000000000003');
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-c000-000000000002', 'promoter'), ('00000000-0000-4000-c000-000000000004', 'venue');
insert into public.events (id, title, venue, event_date, start_time, flyer_url, status, owner_id) values
  ('eeeeeeee-0000-4000-9000-000000000001', 'Promo Friday', 'Club A', now() + interval '3 days', '21:00', 'https://pub-x.r2.dev/u/a.jpg', 'active', '00000000-0000-4000-c000-000000000002'),
  ('eeeeeeee-0000-4000-9000-000000000002', 'Promo Saturday', 'Club A', now() + interval '4 days', '22:00', 'https://pub-x.r2.dev/u/b.jpg', 'active', '00000000-0000-4000-c000-000000000002'),
  ('eeeeeeee-0000-4000-9000-000000000003', 'Venue Night', 'Hall V', now() + interval '4 days', '20:00', 'https://pub-x.r2.dev/u/c.jpg', 'active', '00000000-0000-4000-c000-000000000004'),
  ('eeeeeeee-0000-4000-9000-000000000004', 'Cancelled', 'Club A', now() + interval '5 days', '20:00', 'https://pub-x.r2.dev/u/d.jpg', 'cancelled', '00000000-0000-4000-c000-000000000002');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; dt text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, dt = pg_exception_detail, msg = message_text;
  return st || ':' || coalesce(nullif(dt, ''), msg); end $f$;
create or replace function pg_temp.hint(sql text) returns text language plpgsql as $f$
declare h text;
begin execute sql; return null;
exception when others then get stacked diagnostics h = pg_exception_hint; return h; end $f$;
grant execute on function pg_temp.hint(text) to service_role;
grant execute on function pg_temp.err(text) to anon, authenticated, service_role;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;
create or replace function pg_temp.up(owner text, platform text, acct text, scopes text) returns uuid language plpgsql as $f$
declare r jsonb;
begin
  r := public.social_connection_upsert(owner::uuid, platform, 'facebook_login', acct, 'acct_' || acct, 'Acct ' || acct, '111', 'meta-' || acct,
         scopes::text[], 'v1.aaaa.bbbb.cccc', 'page', null, now() + interval '90 days');
  return (r->>'id')::uuid;
end $f$;
grant execute on function pg_temp.up(text, text, text, text) to service_role;
create or replace function pg_temp.req(conns uuid[], evs text default '[]', keys text default '[]', extra jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('connection_ids', to_jsonb(conns), 'event_ids', evs::jsonb, 'flyer_keys', keys::jsonb, 'caption', 'Hi',
                            'content_hash', md5(evs || keys)) || extra
$f$;
grant execute on function pg_temp.req(uuid[], text, text, jsonb) to service_role;
create or replace function pg_temp.begin_err(owner text, r jsonb) returns text language sql as $f$
  select pg_temp.err(format('select public.social_share_begin(%L, %L)', owner, r))
$f$;
grant execute on function pg_temp.begin_err(text, jsonb) to service_role;

-- ── A. scopes + connections ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare ig uuid; fb uuid; old uuid; v uuid;
begin
  assert public.he_share_missing_scopes('instagram', 'facebook_login', '{instagram_basic,instagram_content_publish}') = '{}', 'ig ok';
  assert public.he_share_missing_scopes('instagram', 'instagram_login', '{instagram_business_basic}') = '{instagram_business_content_publish}', 'ig login scope';
  assert public.he_share_missing_scopes('facebook_page', 'facebook_login', null) = '{pages_manage_posts}', 'fb scope';
  ig := pg_temp.up('00000000-0000-4000-c000-000000000002', 'instagram', '2001', '{instagram_basic,instagram_content_publish,pages_show_list}');
  fb := pg_temp.up('00000000-0000-4000-c000-000000000002', 'facebook_page', '2002', '{pages_show_list,pages_manage_posts}');
  old := pg_temp.up('00000000-0000-4000-c000-000000000002', 'instagram', '2003', '{instagram_basic,pages_show_list}');   -- import-only
  v := pg_temp.up('00000000-0000-4000-c000-000000000004', 'facebook_page', '2004', '{pages_manage_posts}');
  insert into ids values ('ig', ig), ('fb', fb), ('old', old), ('v', v);
end $$;
reset role;

select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$
declare r record; n int := 0;
begin
  for r in select * from public.my_share_connections() loop
    n := n + 1;
    if r.account_id = '2003' then assert r.needs_reconnect and not r.can_publish and r.missing_scopes = '{instagram_content_publish}', 'import-only -> reconnect';
    else assert r.can_publish and not r.needs_reconnect, 'publish-ready ' || r.account_id; end if;
  end loop;
  assert n = 3, 'own connections only: ' || n;
  assert pg_temp.err('select public.social_share_begin(auth.uid(), ''{}'')') like '42501:%', 'clients cannot begin';
end $$;
reset role;

-- ── B. begin: validation, ownership, gate ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare ig uuid := (select v from ids where k = 'ig'); fb uuid := (select v from ids where k = 'fb'); old uuid := (select v from ids where k = 'old');
        vc uuid := (select v from ids where k = 'v'); r jsonb; p text := '00000000-0000-4000-c000-000000000002';
begin
  assert pg_temp.begin_err('00000000-0000-4000-c000-000000000001', pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000001"]')) = '42501:he_cannot_create', 'plain user';
  assert pg_temp.begin_err(p, pg_temp.req('{}', '["eeeeeeee-0000-4000-9000-000000000001"]')) = '22023:validation', 'no connection';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig])) = '22023:validation', 'no items';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '[]', (select jsonb_agg('u/00000000-0000-4000-c000-000000000002/f' || g || '.jpg')::text from generate_series(1, 11) g))) = '22023:validation', '11 items';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000001","eeeeeeee-0000-4000-9000-000000000001"]')) = '22023:validation', 'duplicate item';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000003"]')) = '42501:not_event_owner', 'someone else''s event';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000004"]')) = '22023:not_shareable', 'cancelled';
  -- the offending item comes back in the HINT (the API returns it as details.event_id / details.flyer_key)
  assert pg_temp.hint(format('select public.social_share_begin(%L, %L)', p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000003"]'))) = '{"event_id": "eeeeeeee-0000-4000-9000-000000000003"}', 'owner hint';
  assert pg_temp.hint(format('select public.social_share_begin(%L, %L)', p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000004"]'))) = '{"event_id": "eeeeeeee-0000-4000-9000-000000000004"}', 'shareable hint';
  assert pg_temp.hint(format('select public.social_share_begin(%L, %L)', p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-0000000000ff"]'))) = '{"event_id": "eeeeeeee-0000-4000-9000-0000000000ff"}', 'not found hint';
  assert pg_temp.hint(format('select public.social_share_begin(%L, %L)', p, pg_temp.req(array[ig], '[]', '["u/00000000-0000-4000-c000-000000000004/x.jpg"]'))) = '{"flyer_key": "u/00000000-0000-4000-c000-000000000004/x.jpg"}', 'flyer hint';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '[]', '["u/00000000-0000-4000-c000-000000000004/x.jpg"]')) = '42501:flyer_not_yours', 'other folder';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '[]', '["u/00000000-0000-4000-c000-000000000002/x.mp4"]')) = '42501:flyer_not_yours', 'not an image';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '[]', '["legacy/storage/flyers/x.jpg"]')) = '42501:flyer_not_yours', 'legacy key';
  assert pg_temp.begin_err(p, pg_temp.req(array[vc], '["eeeeeeee-0000-4000-9000-000000000001"]')) = 'P0002:connection_not_found', 'someone else''s account';
  assert pg_temp.begin_err(p, pg_temp.req(array[old], '["eeeeeeee-0000-4000-9000-000000000001"]')) = '22023:needs_reconnect', 'import-only connection';
  assert pg_temp.begin_err(p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000001"]', '[]', jsonb_build_object('caption', repeat('x', 2201)))) = '22023:caption_too_long', 'ig caption';
  -- check_only: same checks, no rows, no connection needed
  r := public.social_share_begin(p::uuid, pg_temp.req('{}', '["eeeeeeee-0000-4000-9000-000000000001"]', '[]', '{"check_only": true, "content_hash": null}'));
  assert (r->>'check_only')::boolean and jsonb_array_length(r->'cards') = 1 and (select count(*) from public.social_shares) = 0, 'check_only: ' || r::text;
  assert pg_temp.begin_err(p, pg_temp.req('{}', '["eeeeeeee-0000-4000-9000-000000000003"]', '[]', '{"check_only": true}')) = '42501:not_event_owner', 'check_only checks';
  -- the FB-only post may be longer
  r := public.social_share_begin(p::uuid, pg_temp.req(array[fb], '["eeeeeeee-0000-4000-9000-000000000002"]', '[]', jsonb_build_object('caption', repeat('x', 2201), 'dry_run', true)));
  assert (r->'posts'->0->>'kind') = 'photo' and jsonb_array_length(r->'cards') = 1, 'fb long caption ok: ' || r::text;
  perform public.social_share_finish((r->'posts'->0->>'id')::uuid, 'posted', 'dry_1', null);
end $$;

-- ── C. begin -> finish, kinds, idempotency, duplicates, concurrency, rate limit ──
do $$
declare ig uuid := (select v from ids where k = 'ig'); fb uuid := (select v from ids where k = 'fb'); r jsonb; r2 jsonb; f jsonb; p uuid := '00000000-0000-4000-c000-000000000002';
  evs text := '["eeeeeeee-0000-4000-9000-000000000002","eeeeeeee-0000-4000-9000-000000000001"]';
  keys text := '["u/00000000-0000-4000-c000-000000000002/1700000000-ab-flyer.jpg"]';
begin
  r := public.social_share_begin(p, pg_temp.req(array[ig, fb], evs, keys, '{"idempotency_key": "req-00000001"}'));
  assert not (r->>'replay')::boolean and jsonb_array_length(r->'posts') = 2, 'two posts';
  assert r->'posts'->0->>'platform' = 'instagram' and r->'posts'->0->>'kind' = 'carousel' and r->'posts'->1->>'kind' = 'album', 'kinds: ' || r::text;
  assert r->'cards'->0->>'id' = 'eeeeeeee-0000-4000-9000-000000000002', 'cards keep the picked order';
  assert (select item_count from public.social_shares where id = (r->'posts'->0->>'id')::uuid) = 3, 'item count';
  -- while posting: same key -> replay; a different share -> in progress
  r2 := public.social_share_begin(p, pg_temp.req(array[ig, fb], evs, keys, '{"idempotency_key": "req-00000001"}'));
  assert (r2->>'replay')::boolean and jsonb_array_length(r2->'posts') = 2 and r2->>'request_id' = r->>'request_id', 'replay';
  assert pg_temp.begin_err(p::text, pg_temp.req(array[fb], '["eeeeeeee-0000-4000-9000-000000000001"]')) = '55P03:share_in_progress', 'one share at a time';
  f := public.social_share_finish((r->'posts'->0->>'id')::uuid, 'posted', '1789', 'https://www.instagram.com/p/abc/');
  assert f->>'status' = 'posted' and f->>'permalink' = 'https://www.instagram.com/p/abc/', 'posted';
  f := public.social_share_finish((r->'posts'->0->>'id')::uuid, 'failed', null, null, 'meta_error', 'late');
  assert f->>'status' = 'posted', 'a posted row is never downgraded';
  f := public.social_share_finish((r->'posts'->1->>'id')::uuid, 'failed', null, null, 'meta_invalid', 'permission');
  assert f->>'status' = 'failed', 'failed';
  -- same content to the account it went out on -> duplicate; to the failed one -> allowed again
  assert pg_temp.begin_err(p::text, pg_temp.req(array[ig], evs, keys)) = '23505:duplicate_share', 'duplicate within 24 h';
  r := public.social_share_begin(p, pg_temp.req(array[fb], evs, keys));
  perform public.social_share_finish((r->'posts'->0->>'id')::uuid, 'posted', '2002_9', 'https://www.facebook.com/2002/posts/9');
  r := public.social_share_begin(p, pg_temp.req(array[ig], evs, keys, '{"allow_repeat": true}'));
  perform public.social_share_finish((r->'posts'->0->>'id')::uuid, 'posted', '1790', null);
  -- stuck row -> unknown, which may still become posted
  r := public.social_share_begin(p, pg_temp.req(array[fb], '["eeeeeeee-0000-4000-9000-000000000001"]'));
  update public.social_shares set created_at = now() - interval '20 minutes' where id = (r->'posts'->0->>'id')::uuid;
  r2 := public.social_share_begin(p, pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000001"]', '[]', '{"dry_run": true}'));
  assert (select status from public.social_shares where id = (r->'posts'->0->>'id')::uuid) = 'unknown', 'stuck -> unknown';
  perform public.social_share_finish((r2->'posts'->0->>'id')::uuid, 'posted', 'dry', null);
  assert public.social_share_finish((r->'posts'->0->>'id')::uuid, 'posted', '2002_10', null)->>'status' = 'posted', 'unknown -> posted';
  -- rate limit: 4 real posts counted so far (failed + dry runs are not)
  assert pg_temp.begin_err(p::text, pg_temp.req(array[ig, fb], '["eeeeeeee-0000-4000-9000-000000000002"]', '[]', '{"max_per_day": 5}')) = '54000:rate_limited', 'rate limit';
  r := public.social_share_begin(p, pg_temp.req(array[ig, fb], '["eeeeeeee-0000-4000-9000-000000000002"]', '[]', '{"max_per_day": 5, "dry_run": true}'));
  assert jsonb_array_length(r->'posts') = 2, 'dry runs skip the limit';
  perform public.social_share_finish((x->>'id')::uuid, 'failed', null, null, 'dry', 'x') from jsonb_array_elements(r->'posts') x;
  -- admin: anyone's event, own connection only
  perform pg_temp.up('00000000-0000-4000-c000-000000000003', 'facebook_page', '3001', '{pages_manage_posts}');
  r := public.social_share_begin('00000000-0000-4000-c000-000000000003', pg_temp.req(array[(select id from public.social_connections where account_id = '3001')],
         '["eeeeeeee-0000-4000-9000-000000000003"]', '["u/00000000-0000-4000-c000-000000000004/v.png"]'));
  assert jsonb_array_length(r->'posts') = 1 and r->'posts'->0->>'kind' = 'album', 'admin shares any event / upload';
  perform public.social_share_finish((r->'posts'->0->>'id')::uuid, 'posted', '3001_1', null);
  assert pg_temp.begin_err('00000000-0000-4000-c000-000000000003', pg_temp.req(array[ig], '["eeeeeeee-0000-4000-9000-000000000003"]')) = 'P0002:connection_not_found', 'admin cannot post to others'' accounts';
end $$;
reset role;

-- ── D. reading the log ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$
declare n int; r record;
begin
  select count(*) into n from public.my_shares();
  assert n = (select count(*) from public.social_shares), 'RLS hides nothing of mine'; -- (admin rows are hidden below)
  select * into r from public.my_shares(1) limit 1;
  assert r.owner_id = '00000000-0000-4000-c000-000000000002', 'own rows';
  assert pg_temp.err('update public.social_shares set status = ''posted''') like '42501:%', 'no client writes';
end $$;
reset role;
-- a user who lost create access still reads their own share history and connections
delete from public.user_roles where user_id = '00000000-0000-4000-c000-000000000002';
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000002'); set local role authenticated;
do $$ begin
  assert not public.he_can_create(auth.uid()), 'no create access now';
  assert (select count(*) from public.my_shares()) > 0, 'my_shares works without create access';
  assert (select count(*) from public.my_share_connections()) = 3, 'my_share_connections works without create access';
end $$;
reset role;
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-c000-000000000002', 'promoter');
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000004'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.my_shares()) = 0 and (select count(*) from public.social_shares) = 0, 'others see nothing';
  assert (select count(*) from public.my_shares(50, null, true)) = 0, 'p_all needs admin';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-000000000003'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.my_shares(200, null, true)) > (select count(*) from public.my_shares(200)), 'admin p_all sees everyone';
end $$;
reset role;

-- ── E. Meta data deletion scrubs the Meta ids we kept ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$ declare j jsonb; begin
  j := public.social_import_delete_meta_user('meta-2001', 'SHARE0000001', 'data_deletion');
  assert (select count(*) from public.social_shares where connection_id = (select v from ids where k = 'ig') and (permalink is not null or external_id is not null)) = 0, 'scrubbed';
  assert (select count(*) from public.social_shares where connection_id = (select v from ids where k = 'fb') and permalink is not null) > 0, 'other connections keep theirs';
end $$;
reset role;
select 'SOCIAL SHARE OUT PASSED (' || (select count(*) from public.social_shares) || ' share rows)';
rollback;
