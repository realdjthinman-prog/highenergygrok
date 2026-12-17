-- Read-only check for categories.sql (rev 2). Changes no data (it only creates a session-temporary helper function).
-- Paste in Supabase > SQL Editor > Run. The LAST statement returns one row. Expected AFTER categories.sql is applied:
--   status = 'ok' | types = 14 | genres_active = 8 | occasions_active = 15 | themes_active = 10 | trigger_on = true |
--   rpc_upcoming = true | rpc_trending = true | editable_genres = true | follow_kinds = true | anon_can_read = true | untagged_categories = 0
-- BEFORE it is applied (or after categories_undo.sql): status = 'not applied', genres_active = 5, every other count null, every flag false.
create or replace function pg_temp.he_categories_check()
returns table (status text, types int, genres_active int, occasions_active int, themes_active int, trigger_on boolean, rpc_upcoming boolean,
               rpc_trending boolean, editable_genres boolean, follow_kinds boolean, anon_can_read boolean, untagged_categories int)
language plpgsql as $$
declare applied boolean := to_regclass('public.event_occasions') is not null and to_regclass('public.event_types') is not null;
begin
  genres_active := (select count(*) from public.genre_options where active);
  trigger_on := exists (select 1 from pg_trigger where tgname = 'events_categories' and tgrelid = 'public.events'::regclass);
  rpc_upcoming := to_regprocedure('public.upcoming_occasions(date)') is not null;
  rpc_trending := to_regprocedure('public.trending_events(integer,integer)') is not null;
  editable_genres := 'genres' = any (public.he_editable_columns());
  follow_kinds := coalesce((select pg_get_constraintdef(oid) like '%occasion%' from pg_constraint where conname = 'user_follows_kind_check' limit 1), false);
  anon_can_read := false;
  if not applied then status := 'not applied'; return next; return; end if;
  execute 'select count(*) from public.event_types' into types;
  execute 'select count(*) from public.event_occasions where active' into occasions_active;
  execute 'select count(*) from public.event_themes where active' into themes_active;
  execute 'select count(*) from public.events e where e.category is not null and not exists (select 1 from public.event_types x where x.slug = e.category)' into untagged_categories;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'themes') then
    anon_can_read := has_column_privilege('anon', 'public.events', 'genres', 'select') and has_column_privilege('anon', 'public.events', 'occasions', 'select')
                     and has_column_privilege('anon', 'public.events', 'themes', 'select');
  end if;
  status := case when untagged_categories > 0 then 'categories not normalized'
                 when not (trigger_on and rpc_upcoming and rpc_trending and editable_genres and follow_kinds and anon_can_read) then 'partly applied'
                 else 'ok' end;
  return next;
end $$;
select * from pg_temp.he_categories_check();
