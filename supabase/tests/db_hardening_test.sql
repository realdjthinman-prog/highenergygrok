-- Behaviour after 20261231220000_db_hardening.sql (run by run_db_hardening.sh after the migration, snapshot 'after' already taken).
-- Synthetic data only.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-00000000000a', 'a@example.test'), ('00000000-0000-4000-c000-00000000000b', 'b@example.test');
create or replace function pg_temp.as_user(r text, sub text default null) returns void language plpgsql as $f$
begin perform set_config('request.jwt.claims', case when r is null then '' else json_build_object('role', r, 'sub', sub)::text end, true); end $f$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $f$
declare st text;
begin execute sql; return null;
exception when others then get stacked diagnostics st = returned_sqlstate; return st; end $f$;
grant execute on function pg_temp.err(text) to anon, authenticated, service_role;
grant usage on schema hh_test to anon, authenticated;

do $$
declare bad text;
begin
  -- 1. function fingerprints: every function returns the same thing (or fails the same way) with its new search_path
  select string_agg(b.sig || ' r' || b.round || ': ' || b.res || ' -> ' || coalesce(a.res, 'missing'), E'\n') into bad
    from hh_test.snap b left join hh_test.snap a on a.tag = 'after' and a.sig = b.sig and a.round = b.round
   where b.tag = 'before' and a.res is distinct from b.res;
  if bad is not null then raise exception 'FAIL: function results changed:%', E'\n' || bad; end if;
  if (select count(distinct sig) from hh_test.snap where tag = 'after') < 25 then raise exception 'FAIL: snapshot covered too few functions'; end if;
  raise notice 'snap: % functions fingerprinted before and after, identical', (select count(distinct sig) from hh_test.snap where tag = 'after');

  -- 2. every grant except the five revoked ones is unchanged, and search_path is the only function-config change
  select string_agg(g.sig, ', ') into bad from hh_test.grants_before g join pg_proc p on p.oid = to_regprocedure(g.sig)
   where p.proacl::text is distinct from g.acl
     and g.sig not in ('badges_for_users(uuid[])', 'he_hidden_ok(boolean,uuid)', 'he_series_after_insert()', 'he_series_may_edit(uuid)', 'social_import_deletion_status(text)');
  if bad is not null then raise exception 'FAIL: unexpected grant change: %', bad; end if;
  select string_agg(g.sig, ', ') into bad from hh_test.grants_before g join pg_proc p on p.oid = to_regprocedure(g.sig)
   where p.proconfig::text is distinct from g.cfg and (g.cfg is not null or p.proconfig is distinct from array['search_path=""'] and p.proconfig is distinct from array['search_path=extensions, pg_temp']);
  if bad is not null then raise exception 'FAIL: unexpected config change: %', bad; end if;

  -- 3. policies: same command, roles, permissive and expressions once the (select ...) wrapper is ignored
  select string_agg(a.tablename || '.' || a.policyname, ', ') into bad
    from hh_test.pol_before b full join (select tablename, policyname, cmd, roles::text roles, permissive,
        regexp_replace(coalesce(qual, ''), '\( SELECT (auth\.uid\(\)|he_is_admin\(\)|public\.he_is_admin\(\)) AS \w+\)', '\1', 'g') qual,
        regexp_replace(coalesce(with_check, ''), '\( SELECT (auth\.uid\(\)|he_is_admin\(\)|public\.he_is_admin\(\)) AS \w+\)', '\1', 'g') chk
        from pg_policies where schemaname = 'public') a using (tablename, policyname)
   where (b.cmd, b.roles, b.permissive, b.qual, b.chk) is distinct from (a.cmd, a.roles, a.permissive, a.qual, a.chk);
  if bad is not null then raise exception 'FAIL: policy semantics changed: %', bad; end if;
end $$;

-- 4. anon: the 5 are closed, the 9 public ones still run
select pg_temp.as_user(null); set local role anon;
do $$
declare s text; c text; st text;
begin
  for s, c in select * from (values ('public.badges_for_users(uuid[])', 'public.badges_for_users(array[]::uuid[])'), ('public.he_hidden_ok(boolean,uuid)', 'public.he_hidden_ok(false, null)'),
      ('public.he_series_may_edit(uuid)', 'public.he_series_may_edit(gen_random_uuid())'), ('public.social_import_deletion_status(text)', 'public.social_import_deletion_status(''abc'')')) v(sig, call)
  loop
    if to_regprocedure(s) is null then raise notice 'NOTE: % is not in the local sim (covered by the prod rollback run)', s; continue; end if;
    st := pg_temp.err('select ' || c);
    if st is distinct from '42501' then raise exception 'FAIL: anon should be denied % (got %)', c, st; end if;
  end loop;
  foreach s in array array['public.alerts_unsubscribe(gen_random_uuid())', 'public.badges_for_user(gen_random_uuid())', 'public.event_primary_media(array[]::uuid[])',
      'public.event_series_info(gen_random_uuid())', 'public.event_series_occurrences(gen_random_uuid())', 'public.list_event_media(gen_random_uuid())',
      'public.public_roles_for_people(array[]::uuid[])', 'public.resolve_event_id(gen_random_uuid())', 'public.resolve_legacy_event_id(''x'')'] loop
    st := pg_temp.err('select * from ' || s);
    if st = '42501' then raise exception 'FAIL: anon lost access to %', s; end if;
  end loop;
  select count(*) into st from public.events;     -- anon feed policy still evaluates
end $$;
reset role;

-- 5. a signed-in user still reads events (policy he_events_read_auth calls he_hidden_ok as authenticated), and the helpers work
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-00000000000a'); set local role authenticated;
do $$
declare st text;
begin
  perform count(*) from public.events;
  st := case when to_regprocedure('public.he_hidden_ok(boolean,uuid)') is null then null else pg_temp.err('select public.he_hidden_ok(false, null)') end; if st is not null then raise exception 'FAIL: authenticated he_hidden_ok (%)', st; end if;
  st := case when to_regprocedure('public.he_series_may_edit(uuid)') is null then null else pg_temp.err('select public.he_series_may_edit(gen_random_uuid())') end; if st is not null then raise exception 'FAIL: authenticated he_series_may_edit (%)', st; end if;
  st := case when to_regprocedure('public.social_import_deletion_status(text)') is null then null else pg_temp.err('select public.social_import_deletion_status(''abc'')') end;
  if st is distinct from null then raise notice 'NOTE: authenticated social_import_deletion_status -> % (server-only in practice)', st; end if;
end $$;
reset role;

-- 6. the trigger function still fires for a role that cannot EXECUTE it (a trigger only checks EXECUTE when it is created)
create table public.hh_trig_probe (id uuid default gen_random_uuid() primary key);
grant select, insert on public.hh_trig_probe to anon, authenticated;
create trigger hh_probe after insert on public.hh_trig_probe for each row execute function public.he_series_after_insert();
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-00000000000a'); set local role authenticated;
insert into public.hh_trig_probe default values;
reset role;
select pg_temp.as_user(null); set local role anon;
insert into public.hh_trig_probe default values;
reset role;

-- 7. RLS: each user sees only their own rows (and admins theirs + all), through the (select auth.uid()) form
insert into public.user_follows (user_id, kind, target_key, target_name) values
  ('00000000-0000-4000-c000-00000000000a', 'venue', 'k1', 'A venue'), ('00000000-0000-4000-c000-00000000000b', 'venue', 'k2', 'B venue');
insert into public.notifications (user_id, kind, title) values
  ('00000000-0000-4000-c000-00000000000a', 'follow_alert', 'for A'), ('00000000-0000-4000-c000-00000000000b', 'follow_alert', 'for B');
insert into public.user_badges (user_id, label) values ('00000000-0000-4000-c000-00000000000a', 'A badge'), ('00000000-0000-4000-c000-00000000000b', 'B badge');
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-c000-00000000000a', 'promoter'), ('00000000-0000-4000-c000-00000000000b', 'venue');
select pg_temp.as_user('authenticated', '00000000-0000-4000-c000-00000000000a'); set local role authenticated;
do $$
declare n int; st text;
begin
  select count(*) into n from public.user_follows; if n <> 1 then raise exception 'FAIL: user_follows read saw % rows', n; end if;
  select count(*) into n from public.notifications; if n <> 1 then raise exception 'FAIL: notifications read saw % rows', n; end if;
  select count(*) into n from public.user_roles where role in ('promoter', 'venue'); if n <> 1 then raise exception 'FAIL: user_roles read saw % rows', n; end if;
  insert into public.user_follows (user_id, kind, target_key, target_name) values ('00000000-0000-4000-c000-00000000000a', 'venue', 'k3', 'mine');
  st := pg_temp.err($q$insert into public.user_follows (user_id, kind, target_key, target_name) values ('00000000-0000-4000-c000-00000000000b', 'venue', 'k4', 'not mine')$q$);
  if st is null then raise exception 'FAIL: user_follows insert for someone else was allowed'; end if;
  update public.user_follows set target_name = 'renamed' where true; get diagnostics n = row_count; if n <> 2 then raise exception 'FAIL: user_follows update touched % rows', n; end if;
  delete from public.user_follows where true; get diagnostics n = row_count; if n <> 2 then raise exception 'FAIL: user_follows delete touched % rows', n; end if;
end $$;
reset role;
select pg_temp.as_user(null); set local role anon;
do $$ declare st text; begin
  st := pg_temp.err('select count(*) from public.user_follows'); if st is null then raise notice 'NOTE: anon may select user_follows (rls hides rows)'; end if;
end $$;
reset role;
rollback;
select 'DB HARDENING PASSED' as result;
