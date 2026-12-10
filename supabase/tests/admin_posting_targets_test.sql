-- Admin posting targets (run by run_admin_posting_targets.sh on the live-like schema). Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000002', 'promoter@example.test'),
  ('00000000-0000-4000-b000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-b000-000000000005', 'admin2@example.test');
insert into public.app_admins (user_id) values ('00000000-0000-4000-b000-000000000003'), ('00000000-0000-4000-b000-000000000005');
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-b000-000000000002', 'promoter');

create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text; msg text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate, msg = message_text; return st || ':' || msg; end $f$;
grant execute on function pg_temp.err(text) to anon, authenticated, service_role;
create temp table ids (k text primary key, v uuid); grant all on ids to anon, authenticated, service_role;

-- connections: admin's Page (read-only import scopes), admin's IG (full posting scopes), admin2's Page (posting), promoter's Page
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare r jsonb;
begin
  r := public.social_connection_upsert('00000000-0000-4000-b000-000000000003', 'facebook_page', 'facebook_login', '9001', null, 'Brand Page', null, 'm1',
         array['pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'instagram_basic'], 'v1.aaaa.bbbb.cccc', 'page', null, now() + interval '90 days');
  insert into ids values ('fb_ro', (r->>'id')::uuid);
  r := public.social_connection_upsert('00000000-0000-4000-b000-000000000003', 'instagram', 'facebook_login', '9002', 'brand', 'Brand IG', '9001', 'm1',
         array['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish'], 'v1.aaaa.bbbb.dddd', 'page', null, now() + interval '90 days');
  insert into ids values ('ig', (r->>'id')::uuid);
  r := public.social_connection_upsert('00000000-0000-4000-b000-000000000005', 'facebook_page', 'facebook_login', '9003', null, 'Second Page', null, 'm2',
         array['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], 'v1.aaaa.bbbb.eeee', 'page', null, now() + interval '90 days');
  insert into ids values ('fb2', (r->>'id')::uuid);
  r := public.social_connection_upsert('00000000-0000-4000-b000-000000000002', 'facebook_page', 'facebook_login', '9004', null, 'Promoter Page', null, 'm3',
         array['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], 'v1.aaaa.bbbb.ffff', 'page', null, now() + interval '90 days');
  insert into ids values ('promo', (r->>'id')::uuid);
end $$;
reset role;

-- ── A. scopes ──
do $$ begin
  assert public.he_post_missing_scopes('facebook_page', 'facebook_login', array['pages_show_list', 'pages_read_engagement']) = array['pages_manage_posts'];
  assert cardinality(public.he_post_missing_scopes('facebook_page', 'facebook_login', array['pages_manage_posts', 'pages_read_engagement', 'pages_show_list'])) = 0;
  assert public.he_post_missing_scopes('instagram', 'facebook_login', array['instagram_basic']) = array['instagram_content_publish', 'pages_read_engagement'];
  assert public.he_post_missing_scopes('instagram', 'instagram_login', array['instagram_business_content_publish']) = array['facebook_login'];
end $$;

-- ── B. clients: no table access, service RPCs closed, admin RPCs admin-only ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000002'); set local role authenticated;
do $$ begin
  assert pg_temp.err('select * from he_private.social_post_targets') like '42501:%', 'no table read for clients';
  assert pg_temp.err('select * from he_private.social_post_deliveries') like '42501:%';
  assert pg_temp.err($q$select public.social_post_targets_for('facebook')$q$) like '42501:%', 'service RPC closed';
  assert pg_temp.err($q$select public.social_post_delivery_begin(gen_random_uuid(), null, '1', null)$q$) like '42501:%';
  assert pg_temp.err('select * from public.social_post_target_list()') = '42501:Admins only', 'promoter cannot list';
  assert pg_temp.err(format('select public.social_post_target_set(%L, true)', (select v from ids where k = 'promo'))) = '42501:Admins only';
end $$;
reset role;
select pg_temp.as_user('anon'); set local role anon;
do $$ begin
  assert pg_temp.err('select * from public.social_post_target_list()') like '42501:%', 'anon cannot call';
end $$;
reset role;

-- ── C. admin lists and picks targets ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003'); set local role authenticated;
do $$
declare n int; r record; j jsonb;
begin
  select count(*) into n from public.social_post_target_list();
  assert n = 3, format('admin sees the 3 admin-owned connections, not the promoter one (%s)', n);
  select * into r from public.social_post_target_list() where id = (select v from ids where k = 'fb_ro');
  assert r.can_post = false and r.missing_scopes = array['pages_manage_posts'] and r.enabled = false and r.owner_is_me and r.has_token, 'read-only page needs reconnect';
  select * into r from public.social_post_target_list() where id = (select v from ids where k = 'ig');
  assert r.can_post and cardinality(r.missing_scopes) = 0;
  select * into r from public.social_post_target_list() where id = (select v from ids where k = 'fb2');
  assert r.can_post and not r.owner_is_me, 'another admin''s page is listed';
  assert pg_temp.err(format('select public.social_post_target_set(%L, true)', (select v from ids where k = 'promo'))) like '22023:validation%', 'promoter page refused';
  assert pg_temp.err(format('select public.social_post_target_set(%L, true)', gen_random_uuid())) like 'P0002:%';
  j := public.social_post_target_set((select v from ids where k = 'fb_ro'), true);
  assert (j->>'enabled')::boolean and j->'missing_scopes' = '["pages_manage_posts"]'::jsonb, 'enable returns what is missing';
  perform public.social_post_target_set((select v from ids where k = 'ig'), true);
  perform public.social_post_target_set((select v from ids where k = 'fb2'), true);
  perform public.social_post_target_set((select v from ids where k = 'fb2'), false);
  perform public.social_post_target_set((select v from ids where k = 'fb2'), true);
  assert (select count(*) from public.social_post_target_list() where enabled) = 3;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.admin_audit_log where action = 'social_post_target') = 5, 'every toggle audited';
end $$;

-- ── D. service: targets with sealed tokens; deliveries ──
insert into public.social_sets (id, name, status) values ('5e700000-0000-4000-8000-0000000000aa', 'Test set', 'posting');
insert into public.social_posts (id, set_id, platform, kind, status, idempotency_key, claimed_at)
values ('5e700000-0000-4000-8000-0000000000b1', '5e700000-0000-4000-8000-0000000000aa', 'facebook', 'photo', 'posting', 'k1', now()),
       ('5e700000-0000-4000-8000-0000000000b2', '5e700000-0000-4000-8000-0000000000aa', 'facebook', 'photo', 'failed', 'k2', now());
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare j jsonb; d1 jsonb; d2 jsonb;
begin
  j := public.social_post_targets_for('facebook');
  assert jsonb_array_length(j) = 2, format('two enabled facebook pages (%s)', jsonb_array_length(j));
  assert (select bool_and(x ? 'token_ciphertext' and (x->>'owner_is_admin')::boolean) from jsonb_array_elements(j) x);
  assert jsonb_array_length(public.social_post_targets_for('instagram')) = 1;
  assert jsonb_array_length(public.social_post_targets_for('tiktok')) = 0;
  d1 := public.social_post_delivery_begin('5e700000-0000-4000-8000-0000000000b1', (select v from ids where k = 'fb2'), '9003', 'Second Page');
  assert not (d1->>'skip')::boolean;
  d2 := public.social_post_delivery_begin('5e700000-0000-4000-8000-0000000000b1', (select v from ids where k = 'fb2'), '9003', 'Second Page');
  assert (d2->>'skip')::boolean and d2->>'status' = 'posting', 'an in-flight attempt blocks a second one';
  perform public.social_post_delivery_finish((d1->>'id')::uuid, true, 'PAGE_1', 'https://fb/1');
  perform public.social_post_delivery_finish((d1->>'id')::uuid, false, null, null, 'late error');
  d2 := public.social_post_delivery_begin('5e700000-0000-4000-8000-0000000000b1', (select v from ids where k = 'fb2'), '9003', 'Second Page');
  assert (d2->>'skip')::boolean and d2->>'status' = 'posted' and d2->>'external_id' = 'PAGE_1', 'posted is never downgraded and blocks a repost';
  d1 := public.social_post_delivery_begin('5e700000-0000-4000-8000-0000000000b1', (select v from ids where k = 'fb_ro'), '9001', 'Brand Page');
  perform public.social_post_delivery_finish((d1->>'id')::uuid, false, null, null, 'reconnect_for_posting: x');
  d2 := public.social_post_delivery_begin('5e700000-0000-4000-8000-0000000000b1', (select v from ids where k = 'fb_ro'), '9001', 'Brand Page');
  assert not (d2->>'skip')::boolean, 'a failed account can be retried';
  assert pg_temp.err($q$select public.social_post_delivery_begin('5e700000-0000-4000-8000-0000000000b2', null, '9001', null)$q$) like '55000:conflict%', 'only posting rows';
end $$;
reset role;

-- ── E. admin results; removing admin drops targets ──
select pg_temp.as_user('authenticated', '00000000-0000-4000-b000-000000000003'); set local role authenticated;
do $$ begin
  assert jsonb_array_length(public.social_post_deliveries_for('5e700000-0000-4000-8000-0000000000aa')) = 3;
  assert not (public.social_post_deliveries_for('5e700000-0000-4000-8000-0000000000aa')::text like '%v1.%'), 'no token in results';
end $$;
reset role;
delete from public.app_admins where user_id = '00000000-0000-4000-b000-000000000005';
select pg_temp.as_user('service_role'); set local role service_role;
do $$
declare j jsonb;
begin
  j := public.social_post_targets_for('facebook');
  assert (select count(*) from jsonb_array_elements(j) x where not (x->>'owner_is_admin')::boolean) = 1, 'ex-admin page is flagged owner_is_admin=false';
end $$;
reset role;
rollback;
\echo ADMIN POSTING TARGETS PASSED
