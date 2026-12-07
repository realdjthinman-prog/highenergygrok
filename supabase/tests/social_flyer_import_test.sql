-- Social flyer import (run by run_social_flyer_import.sh on the live-like schema). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'plain@example.test'),
  ('00000000-0000-4000-b000-000000000002', 'promoter@example.test'),
  ('00000000-0000-4000-b000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-b000-000000000004', 'venue@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-b000-000000000003');
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-b000-000000000002', 'promoter'), ('00000000-0000-4000-b000-000000000004', 'venue');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; dt text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, dt = pg_exception_detail, msg = message_text;
  return st || ':' || coalesce(nullif(dt, ''), msg); end $f$;
grant execute on function pg_temp.err(text) to anon, authenticated, service_role;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;
create or replace function pg_temp.up(owner text, platform text, acct text, meta text default null) returns text language sql as $f$
  select format($q$select public.social_connection_upsert(%L, %L, 'facebook_login', %L, 'acct_%s', 'Acct %s', '111', %L, '{instagram_basic}',
     'v1.aaaa.bbbb.cccc', 'page', null, now() + interval '90 days')$q$, owner, platform, acct, acct, acct, meta)
$f$;
grant execute on function pg_temp.up(text, text, text, text) to service_role;
create or replace function pg_temp.item(mid text, flyer boolean) returns jsonb language sql as $f$
  select jsonb_build_object('media_id', mid, 'source', 'post', 'media_type', 'IMAGE', 'permalink', 'https://www.instagram.com/p/' || mid || '/',
    'caption', 'Fri 12/18 doors 9pm', 'posted_at', '2026-12-05T20:00:00Z', 'is_flyer', flyer, 'flyer_score', case when flyer then 0.9 else 0.1 end,
    'classify_method', 'heuristic', 'media', jsonb_build_array(jsonb_build_object('key', 'u/00000000-0000-4000-b000-000000000002/social/ig-' || mid || '-0.jpg',
    'url', 'https://media.example/u/x.jpg', 'mime', 'image/jpeg')))
$f$;
grant execute on function pg_temp.item(text, boolean) to service_role;

-- ── A. connect: the gate, account_taken, upsert ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare r jsonb; id2 uuid;
begin
  assert pg_temp.err(pg_temp.up('00000000-0000-4000-b000-000000000001', 'instagram', '1001')) = '42501:he_cannot_create', 'plain user cannot connect';
  execute pg_temp.up('00000000-0000-4000-b000-000000000002', 'instagram', '1001', 'meta-p') into r;
  insert into ids values ('conn', (r->>'id')::uuid);
  assert pg_temp.err(pg_temp.up('00000000-0000-4000-b000-000000000004', 'instagram', '1001')) = '23505:account_taken', 'another owner gets account_taken';
  execute pg_temp.up('00000000-0000-4000-b000-000000000002', 'instagram', '1001', 'meta-p') into r;
  assert (r->>'id')::uuid = (select v from ids where k = 'conn'), 'reconnect updates the same row';
  execute pg_temp.up('00000000-0000-4000-b000-000000000004', 'facebook_page', '2002', 'meta-v') into r;
  insert into ids values ('vconn', (r->>'id')::uuid);
  assert (select count(*) from he_private.social_tokens) = 2, 'two tokens stored';
  r := public.social_connection_token((select v from ids where k = 'conn'));
  assert r->>'token_ciphertext' = 'v1.aaaa.bbbb.cccc' and (r->>'can_create')::boolean, 'service reads the token: ' || r;
  assert pg_temp.err($q$insert into he_private.social_tokens (connection_id, token_ciphertext, token_kind) values (gen_random_uuid(), 'plain-token', 'page')$q$) like '23514:%',
    'only ciphertext-shaped values fit the token column';
end $$;
reset role;

-- ── B. items: dedupe, self-post skip ──
with s as (insert into public.social_sets (name) values ('t') returning id)
insert into public.social_posts (set_id, platform, kind, idempotency_key, external_id, status) select id, 'instagram', 'photo', 'k1', 'self9', 'posted' from s;
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare c uuid := (select v from ids where k = 'conn'); r jsonb;
begin
  r := public.social_import_upsert_item(c, pg_temp.item('m1', true));   assert (r->>'inserted')::boolean, 'm1 inserted';
  insert into ids values ('m1', (r->>'id')::uuid);
  r := public.social_import_upsert_item(c, pg_temp.item('m1', false));  assert not (r->>'inserted')::boolean and (r->>'id')::uuid = (select v from ids where k = 'm1'), 'm1 deduped';
  assert (select is_flyer from public.social_import_items where media_id = 'm1'), 'the duplicate did not overwrite the first row';
  r := public.social_import_upsert_item(c, pg_temp.item('m2', false));  insert into ids values ('m2', (r->>'id')::uuid);
  r := public.social_import_upsert_item(c, pg_temp.item('m3', true));   insert into ids values ('m3', (r->>'id')::uuid);
  assert (select array_agg(x order by x) from public.social_import_known_media('instagram', array['m1', 'self9', 'new7']) x) = array['m1', 'self9'], 'known = ours + self posts';
  assert (select count(*) from public.social_import_known_media('facebook_page', array['self9'])) = 0, 'self post is per platform';
end $$;
reset role;

-- ── C. client reads: own rows only, never a token ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$
declare r record; j jsonb;
begin
  assert (select count(*) from public.social_connections) = 1, 'promoter sees only their connection';
  assert pg_temp.err('select count(*) from he_private.social_tokens') like '42501:%', 'token table unreadable';
  assert pg_temp.err($q$select public.social_connection_token('00000000-0000-4000-b000-000000000002')$q$) like '42501:%', 'token RPC not callable';
  assert pg_temp.err($q$update public.social_import_items set status = 'published'$q$) like '42501:%', 'no direct item writes';
  assert pg_temp.err($q$insert into public.social_connections (owner_id, platform, account_id) values (auth.uid(), 'instagram', '5')$q$) like '42501:%', 'no direct connection insert';
  select to_jsonb(x) into j from public.my_social_connections() x;
  assert j->>'username' = 'acct_1001' and (j->'counts'->>'new')::int = 2 and (j->'counts'->>'new_other')::int = 1, 'my_social_connections: ' || j;
  assert not exists (select 1 from jsonb_object_keys(j) k where k ilike '%token%' and k <> 'token_expires_at'), 'no token in my_social_connections';
  assert (select count(*) from public.list_import_items()) = 2, 'default list = new flyers';
  assert (select count(*) from public.list_import_items('new', null, true)) = 3, 'include_other adds the non-flyer';
  assert pg_temp.err($q$select * from public.list_import_items('bogus')$q$) = '22023:validation', 'bad status';
  assert (public.dismiss_import_item((select v from ids where k = 'm3'))->>'status') = 'dismissed', 'dismiss';
  assert (select count(*) from public.list_import_items('dismissed')) = 1, 'dismissed list';
  assert (public.restore_import_item((select v from ids where k = 'm3'))->>'status') = 'new', 'restore';
  j := public.import_item_for_draft((select v from ids where k = 'm1'));
  assert j->>'media_id' = 'm1' and jsonb_array_length(j->'media') = 1, 'item for draft';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000004'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.social_connections) = 1 and (select count(*) from public.social_import_items) = 0, 'venue sees only its own (no items)';
  assert pg_temp.err(format('select public.dismiss_import_item(%L)', (select v from ids where k = 'm1'))) = 'P0002:not_found', 'cannot dismiss others';
  assert pg_temp.err(format('select public.import_item_for_draft(%L)', (select v from ids where k = 'm1'))) = 'P0002:not_found', 'cannot draft others';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003'); set local role authenticated;
do $$ begin
  assert (select count(*) from public.social_connections) = 2 and (select count(*) from public.social_import_items) = 3, 'admin reads all';
  assert (select count(*) from public.list_import_items('all', null, true)) = 0, 'admin list = own by default';
  assert (select count(*) from public.list_import_items('all', null, true, 50, null, true)) = 3, 'admin p_all lists everyone';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.err('select count(*) from public.social_connections') like '42501:%', 'anon: no connections';
  assert pg_temp.err('select count(*) from public.social_import_items') like '42501:%', 'anon: no items';
  assert pg_temp.err('select * from public.list_import_items()') like '42501:%', 'anon: no list';
end $$;
reset role;

-- ── D. draft + link to the published event ──
select pg_temp.as_user(null);
insert into public.events (id, title, venue, event_date, status, owner_id) values
  ('dddddddd-0000-4000-8000-000000000001', 'Night', 'Hall', '2026-12-18', 'active', '00000000-0000-4000-b000-000000000002'),
  ('dddddddd-0000-4000-8000-000000000002', 'Other', 'Hall', '2026-12-19', 'active', '00000000-0000-4000-b000-000000000004');
select pg_temp.as_user('service_role'); set local role service_role;
do $$ begin
  perform public.social_import_item_drafted((select v from ids where k = 'm1'), '00000000-0000-4000-b000-000000000002', '{"title":"Night"}', 0);
  assert (select status from public.social_import_items where id = (select v from ids where k = 'm1')) = 'drafted', 'drafted';
  assert pg_temp.err(format($q$select public.social_import_item_drafted(%L, '00000000-0000-4000-b000-000000000004', '{}')$q$, (select v from ids where k = 'm1'))) = 'P0002:not_found',
    'drafted only for the owner';
end $$;
reset role;
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$
declare j jsonb;
begin
  assert pg_temp.err(format($q$select public.link_import_item_event(%L, 'dddddddd-0000-4000-8000-000000000002')$q$, (select v from ids where k = 'm1'))) = '42501:not_event_owner',
    'cannot link to someone else''s event';
  j := public.link_import_item_event((select v from ids where k = 'm1'), 'dddddddd-0000-4000-8000-000000000001');
  assert (j->>'source_link_set')::boolean and j->>'status' = 'published', 'linked: ' || j;
  assert (select instagram_post_url from public.events where id = 'dddddddd-0000-4000-8000-000000000001') = 'https://www.instagram.com/p/m1/', 'source link stored';
  assert pg_temp.err(format('select public.dismiss_import_item(%L)', (select v from ids where k = 'm1'))) = '55000:already_published', 'published cannot be dismissed';
  assert pg_temp.err(format('select public.import_item_for_draft(%L)', (select v from ids where k = 'm1'))) = '55000:already_published', 'published cannot be redrafted';
end $$;
reset role;

-- ── E. lost access: no drafts, no polling ──
delete from public.user_roles where user_id = '00000000-0000-4000-b000-000000000002';
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.err(format('select public.import_item_for_draft(%L)', (select v from ids where k = 'm3'))) = '42501:he_cannot_create', 'role revoked -> no drafts';
  assert (select count(*) from public.my_social_connections()) = 1, 'still sees the connection';
end $$;
reset role;
select pg_temp.as_user('service_role'); set local role service_role;
do $$ begin
  assert not ((select v from ids where k = 'conn') = any (array(select public.social_connections_due(10, 25)))), 'revoked owner not polled';
  assert (select v from ids where k = 'vconn') = any (array(select public.social_connections_due(10, 25))), 'venue is due (never synced)';
  perform public.social_connection_mark((select v from ids where k = 'vconn'), null, null, true, 'v1.new.tok.en', now() + interval '60 days');
  assert not ((select v from ids where k = 'vconn') = any (array(select public.social_connections_due(10, 25)))), 'just synced -> not due';
  assert (select token_ciphertext from he_private.social_tokens where connection_id = (select v from ids where k = 'vconn')) = 'v1.new.tok.en', 'refreshed token stored';
  assert public.social_import_enqueue('facebook_page', array['2002', '9999']) = 1, 'webhook queues one connection';
  assert (select v from ids where k = 'vconn') = any (array(select public.social_connections_due(10, 25))), 'queued -> due';
end $$;
reset role;
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-b000-000000000002', 'promoter');

-- ── F. disconnect + Meta data deletion ──
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare j jsonb; r jsonb;
begin
  assert pg_temp.err(format($q$select public.social_connection_disconnect(%L, '00000000-0000-4000-b000-000000000004')$q$, (select v from ids where k = 'conn'))) = 'P0002:not_found',
    'only the owner (or an admin) disconnects';
  j := public.social_connection_disconnect((select v from ids where k = 'conn'), '00000000-0000-4000-b000-000000000002');
  assert (j->>'items_deleted')::int = 2 and jsonb_array_length(j->'storage_keys') = 2, 'non-published items deleted with their keys: ' || j;
  assert (select count(*) from public.social_import_items where connection_id = (select v from ids where k = 'conn')) = 1, 'published item kept';
  assert not exists (select 1 from he_private.social_tokens where connection_id = (select v from ids where k = 'conn')), 'token deleted';
  -- the account is free again
  execute pg_temp.up('00000000-0000-4000-b000-000000000004', 'instagram', '1001', 'meta-v') into r;
  assert r->>'id' is not null and (r->>'id')::uuid <> (select v from ids where k = 'conn'), 'after disconnect another owner may connect';
  j := public.social_import_delete_meta_user('meta-v', 'ABCDEF123456', 'data_deletion');
  assert (j->>'connections_deleted')::int = 2, 'deletion removes all of that Meta user''s connections: ' || j;
  assert (select count(*) from public.social_connections where meta_user_id = 'meta-v') = 0, 'meta user id forgotten';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert public.social_import_deletion_status('ABCDEF123456')->>'status' = 'completed', 'public deletion status';
  assert public.social_import_deletion_status('nope')->>'status' = 'unknown', 'unknown code';
  assert pg_temp.err($q$select public.social_import_delete_meta_user('x', 'ZZZZZZZZZZZZ')$q$) like '42501:%', 'anon cannot trigger deletions';
end $$;
reset role;
select 'SOCIAL FLYER IMPORT PASSED (' || (select count(*) from public.social_connections) || ' connections, ' || (select count(*) from public.social_import_items) || ' items)';
rollback;
