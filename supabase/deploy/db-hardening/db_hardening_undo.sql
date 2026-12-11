-- Undo 20261231220000_db_hardening.sql. Puts back the grants, the missing search_path settings, the per-row auth.uid() policies and the duplicate index.
-- (The three foreign-key indexes are dropped; they only speed things up.)
do $$
declare s text;
begin
  -- these two were also granted to PUBLIC before
  foreach s in array array['public.he_series_after_insert()', 'public.he_series_may_edit(uuid)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to public', s); end if;
  end loop;
  foreach s in array array[
    'public.badges_for_users(uuid[])',
    'public.he_hidden_ok(boolean,uuid)',
    'public.he_series_after_insert()',
    'public.he_series_may_edit(uuid)',
    'public.social_import_deletion_status(text)'
  ] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to anon', s); end if;
  end loop;
end $$;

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
    if to_regprocedure(s) is not null then execute format('alter function %s reset search_path', s); end if;
  end loop;
end $$;

-- per-row auth.uid() / he_is_admin() as before
do $$
declare r record; stmt text;
begin
  for r in select * from (values
    ('notifications', 'notifications_own', '(user_id = auth.uid())', null),
    ('role_requests', 'role_requests_read', '((user_id = auth.uid()) OR he_is_admin())', null),
    ('social_connections', 'social_connections_read', '((owner_id = auth.uid()) OR he_is_admin())', null),
    ('social_import_items', 'social_import_items_read', '((owner_id = auth.uid()) OR he_is_admin())', null),
    ('user_badges', 'user_badges_delete', '(user_id = auth.uid())', null),
    ('user_badges', 'user_badges_insert', null, '(user_id = auth.uid())'),
    ('user_badges', 'user_badges_update', '(user_id = auth.uid())', '(user_id = auth.uid())'),
    ('user_calendar_entries', 'calendar entries: own rows delete', '(user_id = auth.uid())', null),
    ('user_calendar_entries', 'calendar entries: own rows insert', null, '(user_id = auth.uid())'),
    ('user_calendar_entries', 'calendar entries: own rows read', '(user_id = auth.uid())', null),
    ('user_calendar_entries', 'calendar entries: own rows update', '(user_id = auth.uid())', '(user_id = auth.uid())'),
    ('user_content_standing', 'user_content_standing_read', '((user_id = auth.uid()) OR he_is_admin())', null),
    ('user_follows', 'user_follows_delete', '(user_id = auth.uid())', null),
    ('user_follows', 'user_follows_insert', null, '(user_id = auth.uid())'),
    ('user_follows', 'user_follows_read', '(user_id = auth.uid())', null),
    ('user_follows', 'user_follows_update', '(user_id = auth.uid())', '(user_id = auth.uid())'),
    ('user_roles', 'user_roles_read', '((user_id = auth.uid()) OR he_is_admin())', null)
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

do $$
begin
  if to_regclass('public.events_event_date_idx') is not null and to_regclass('public.idx_events_date') is null then
    create index idx_events_date on public.events using btree (event_date);
  end if;
end $$;
drop index if exists public.event_venue_venue_id_idx;
drop index if exists public.event_venue_links_venue_id_idx;
drop index if exists public.social_import_items_event_id_idx;
