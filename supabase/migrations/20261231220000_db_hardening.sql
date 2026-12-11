-- Database hardening (security + performance advisor cleanup). Nothing here changes what a signed-in or signed-out visitor can do on the site.
--
--  1. Five SECURITY DEFINER functions stop being callable by anon / PUBLIC. The 9 that signed-out pages really use keep anon access.
--       badges_for_users(uuid[])               unused by the app (the single-user badges_for_user is the public one)
--       he_hidden_ok(boolean,uuid)             only evaluated inside a policy that is `to authenticated` and inside definer functions
--       he_series_after_insert()               trigger function (a trigger does not need EXECUTE at fire time)
--       he_series_may_edit(uuid)               only called from definer functions (link/unlink_event_series)
--       social_import_deletion_status(text)    only called by the server (api/social-import) with the service role
--     authenticated and service_role keep exactly what they had. The 112 authenticated-callable functions are NOT touched.
--  2. 55 functions with a mutable search_path get one. 54 become `search_path = ''` (their bodies already qualify every table, function and
--     extension call; checked by a before/after run of each one). legacy.plan_event_adoptions() calls pg_trgm's similarity() unqualified,
--     so it gets `extensions, pg_temp`.
--  3. 17 RLS policies re-evaluated auth.uid() per row; they now use (select auth.uid()). Same rule, same roles, evaluated once per query.
--  4. Drops the duplicate events index idx_events_date (events_event_date_idx is identical and stays).
--  5. Indexes for three foreign keys on tables that will grow. The other 19 unindexed FKs are on tables with 0-27 rows and are left alone.
--
-- Safe to run twice. Check: supabase/deploy/db-hardening/check_db_hardening.sql   Undo: supabase/deploy/db-hardening/db_hardening_undo.sql

-- 1. anon / PUBLIC execute
do $$
declare s text;
begin
  foreach s in array array[
    'public.badges_for_users(uuid[])',
    'public.he_hidden_ok(boolean,uuid)',
    'public.he_series_after_insert()',
    'public.he_series_may_edit(uuid)',
    'public.social_import_deletion_status(text)'
  ] loop
    if to_regprocedure(s) is not null then
      execute format('revoke execute on function %s from public, anon', s);
    end if;
  end loop;
  -- what stays: signed-in clients (policy / definer callers) and the server
  if to_regprocedure('public.he_hidden_ok(boolean,uuid)') is not null then
    grant execute on function public.he_hidden_ok(boolean, uuid) to authenticated, service_role;
  end if;
  if to_regprocedure('public.he_series_may_edit(uuid)') is not null then
    grant execute on function public.he_series_may_edit(uuid) to authenticated, service_role;
  end if;
  if to_regprocedure('public.social_import_deletion_status(text)') is not null then
    grant execute on function public.social_import_deletion_status(text) to service_role;
  end if;
end $$;

-- 2. search_path on the helper / legacy / trigger functions
do $$
declare s text;
begin
  foreach s in array array[
    'public.events_default_main_page_status()',
    'public.haversine_m(double precision,double precision,double precision,double precision)',
    'public.he_daily_event_cap()',
    'public.he_new_account_pending_limit()',
    'public.he_parse_time(text)',
    'he_private.alert_is_placeholder(text)',
    'he_private.he_event_guard(jsonb)',
    'he_private.he_time_real(jsonb)',
    'he_private.he_title_junk(text)',
    'he_private.he_val_empty(jsonb)',
    'public.he_series_band(real,real,real,real,real,real,boolean,boolean)',
    'public.he_series_cadence(date,date[])',
    'public.he_series_compact(text)',
    'public.he_series_day(timestamp with time zone)',
    'public.he_series_fits(date,date,text)',
    'public.he_series_infer(date[])',
    'public.he_series_is_admin()',
    'public.he_series_is_junk_title(text)',
    'public.he_series_names(text[])',
    'public.he_series_norm_title(text)',
    'public.he_series_score(real,real,real,real,real)',
    'public.he_series_stamp_source()',
    'public.he_series_strict_eq(text,text)',
    'public.he_series_strict_title(text)',
    'public.he_series_time(text)',
    'public.he_series_title_sim(text,text)',
    'public.he_series_venue_key(text)',
    'public.he_trust_role_holders()',
    'legacy.event_venue_text(text,text,text)',
    'legacy.flyer_url_flags(text)',
    'legacy.incremental_plan()',
    'legacy.list_for_column(text,text[],boolean)',
    'legacy.normalize_flyer_url(text)',
    'legacy.parse_time(text)',
    'legacy.pick(jsonb,text[])',
    'legacy.plan_event_adoptions()',
    'legacy.role_from_text(text)',
    'legacy.split_names(text)',
    'legacy.state_abbr(text)',
    'legacy.to_float(text)',
    'legacy.to_int(text)',
    'legacy.to_ts(text)',
    'legacy.try_jsonb(text)',
    'legacy.unique_event_slug(text,text)',
    'public.norm_text(text)',
    'public.normalize_address(text)',
    'public.normalize_handle(text)',
    'public.normalize_name(text)',
    'public.normalize_person_name(text)',
    'public.parse_address(text)',
    'public.person_type_from_flyer(text,text)',
    'public.role_compatible(text[],text)',
    'public.street_base(text)',
    'public.tg_people_normalize()',
    'public.tg_venues_normalize()'
  ] loop
    if to_regprocedure(s) is not null then
      execute format('alter function %s set search_path = %s', s,
        case when s = 'legacy.plan_event_adoptions()' then 'extensions, pg_temp' else '''''' end);
    end if;
  end loop;
end $$;

-- 3. RLS: auth.uid() / he_is_admin() evaluated once per query instead of once per row
do $$
declare r record; stmt text;
begin
  for r in select * from (values
    ('notifications', 'notifications_own', '(user_id = (select auth.uid()))', null),
    ('role_requests', 'role_requests_read', '((user_id = (select auth.uid())) OR (select public.he_is_admin()))', null),
    ('social_connections', 'social_connections_read', '((owner_id = (select auth.uid())) OR (select public.he_is_admin()))', null),
    ('social_import_items', 'social_import_items_read', '((owner_id = (select auth.uid())) OR (select public.he_is_admin()))', null),
    ('user_badges', 'user_badges_delete', '(user_id = (select auth.uid()))', null),
    ('user_badges', 'user_badges_insert', null, '(user_id = (select auth.uid()))'),
    ('user_badges', 'user_badges_update', '(user_id = (select auth.uid()))', '(user_id = (select auth.uid()))'),
    ('user_calendar_entries', 'calendar entries: own rows delete', '(user_id = (select auth.uid()))', null),
    ('user_calendar_entries', 'calendar entries: own rows insert', null, '(user_id = (select auth.uid()))'),
    ('user_calendar_entries', 'calendar entries: own rows read', '(user_id = (select auth.uid()))', null),
    ('user_calendar_entries', 'calendar entries: own rows update', '(user_id = (select auth.uid()))', '(user_id = (select auth.uid()))'),
    ('user_content_standing', 'user_content_standing_read', '((user_id = (select auth.uid())) OR (select public.he_is_admin()))', null),
    ('user_follows', 'user_follows_delete', '(user_id = (select auth.uid()))', null),
    ('user_follows', 'user_follows_insert', null, '(user_id = (select auth.uid()))'),
    ('user_follows', 'user_follows_read', '(user_id = (select auth.uid()))', null),
    ('user_follows', 'user_follows_update', '(user_id = (select auth.uid()))', '(user_id = (select auth.uid()))'),
    ('user_roles', 'user_roles_read', '((user_id = (select auth.uid())) OR (select public.he_is_admin()))', null)
  ) as v(tbl, pol, using_expr, check_expr)
  loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tbl and policyname = r.pol) then
      stmt := format('alter policy %I on public.%I', r.pol, r.tbl)
        || coalesce(' using (' || r.using_expr || ')', '')
        || coalesce(' with check (' || r.check_expr || ')', '');
      execute stmt;
    end if;
  end loop;
end $$;

-- 4. duplicate index (only when its twin is there and identical, so the column never loses its index)
do $$
begin
  if to_regclass('public.idx_events_date') is not null and to_regclass('public.events_event_date_idx') is not null then
    if replace(pg_get_indexdef('public.idx_events_date'::regclass), 'idx_events_date', 'events_event_date_idx')
       = pg_get_indexdef('public.events_event_date_idx'::regclass) then
      drop index public.idx_events_date;
    end if;
  end if;
end $$;

-- 5. foreign-key indexes (tables are small, so a plain build takes milliseconds)
do $$
begin
  if to_regclass('public.event_venue') is not null then
    create index if not exists event_venue_venue_id_idx on public.event_venue (venue_id);
  end if;
  if to_regclass('public.event_venue_links') is not null then
    create index if not exists event_venue_links_venue_id_idx on public.event_venue_links (venue_id);
  end if;
  if to_regclass('public.social_import_items') is not null then
    create index if not exists social_import_items_event_id_idx on public.social_import_items (event_id);
  end if;
end $$;
