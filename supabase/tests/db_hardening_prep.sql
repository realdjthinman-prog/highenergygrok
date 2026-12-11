-- Prod-like starting point for the db-hardening test: Supabase's default privileges (anon / authenticated / service_role can EXECUTE every
-- function in public), a duplicate events index, and a snapshot of grants and policies. Scratch databases only.
\set ON_ERROR_STOP on
create schema if not exists hh_test;
do $$
declare s text;
begin
  foreach s in array array['public.alerts_unsubscribe(uuid)', 'public.badges_for_user(uuid)', 'public.badges_for_users(uuid[])', 'public.event_primary_media(uuid[])',
    'public.event_series_info(uuid)', 'public.event_series_occurrences(uuid)', 'public.he_hidden_ok(boolean,uuid)', 'public.he_series_after_insert()',
    'public.he_series_may_edit(uuid)', 'public.list_event_media(uuid)', 'public.public_roles_for_people(uuid[])', 'public.resolve_event_id(uuid)',
    'public.resolve_legacy_event_id(text)', 'public.social_import_deletion_status(text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to anon, authenticated, service_role', s); end if;
  end loop;
  grant execute on function public.he_series_after_insert() to public;
  grant execute on function public.he_series_may_edit(uuid) to public;
end $$;
drop table if exists hh_test.grants_before, hh_test.pol_before, hh_test.snap;
create table hh_test.grants_before as select p.oid::regprocedure::text sig, p.proacl::text acl, p.proconfig::text cfg
  from pg_proc p where p.pronamespace in (select oid from pg_namespace where nspname in ('public', 'he_private', 'legacy'));
create table hh_test.pol_before as select tablename, policyname, cmd, roles::text roles, permissive,
  regexp_replace(coalesce(qual, ''), '\( SELECT (auth\.uid\(\)|he_is_admin\(\)|public\.he_is_admin\(\)) AS \w+\)', '\1', 'g') qual,
  regexp_replace(coalesce(with_check, ''), '\( SELECT (auth\.uid\(\)|he_is_admin\(\)|public\.he_is_admin\(\)) AS \w+\)', '\1', 'g') chk
  from pg_policies where schemaname = 'public';
create index if not exists idx_events_date on public.events (event_date);
do $$ begin if to_regclass('public.events_event_date_idx') is null then create index events_event_date_idx on public.events (event_date); end if; end $$;
