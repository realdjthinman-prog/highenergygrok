-- IDEMPOTENT. Loads staged events that 14 still counts as will_insert (legacy_id not yet on a live row).
-- Run AFTER 27_diagnose_unloaded.sql (so you have a record of the 2 rows) and AFTER 15.
-- Rules (same as 13 / 13b):
--   * a row whose date + title start (or flyer file) already exists on a live event is a collision: skip, log, do not insert a second card
--   * a row archived in removed_event_copies is skipped (worker copies stay gone)
--   * already on legacy.skipped_events: skipped
--   * otherwise insert, renaming the slug if the live unique slug is taken
--   * if the staged venue name is empty, fill it (same rules as 15) so a NOT NULL venue column does not reject the row
-- After a successful run, 14_precheck_live_events.sql should say insert 0.
-- Safe to re-run. One text result.
create table if not exists legacy.skipped_events (
  id bigserial primary key, skipped_at timestamptz not null default now(), batch_id text,
  legacy_id text, title text, event_date text, reason text, detail text);
alter table legacy.skipped_events add column if not exists flyer text;

-- When events.venue is NOT NULL (live) but the staged row has no venue name, fill it:
-- live venues row (or live event) with the same normalized address, else the staged
-- venue name via venue_id, else the first segment of the address, else 'TBA'.
create or replace function legacy.event_venue_text(p_venue text, p_address text, p_venue_id text)
returns text
language plpgsql
stable
as $$
declare
  v text;
  naddr text;
  street text;
  has_fn boolean;
  has_col boolean;
begin
  v := nullif(btrim(p_venue), '');
  if v is not null then
    return v;
  end if;

  street := nullif(btrim(split_part(coalesce(p_address, ''), ',', 1)), '');
  has_fn := to_regprocedure('public.normalize_address(text)') is not null;
  has_col := exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'venues' and column_name = 'normalized_address');

  if has_fn then
    naddr := public.normalize_address(p_address);
  else
    naddr := nullif(btrim(lower(regexp_replace(coalesce(street, ''), '[^a-z0-9]+', ' ', 'g'))), '');
  end if;

  if to_regclass('public.venues') is not null and naddr is not null then
    if has_col then
      select nullif(btrim(nv.name), '') into v
        from public.venues nv
       where nullif(btrim(nv.name), '') is not null
         and nv.normalized_address is not distinct from naddr
       limit 1;
    elsif has_fn then
      select nullif(btrim(nv.name), '') into v
        from public.venues nv
       where nullif(btrim(nv.name), '') is not null
         and public.normalize_address(nv.address) is not distinct from naddr
       limit 1;
    else
      select nullif(btrim(nv.name), '') into v
        from public.venues nv
       where nullif(btrim(nv.name), '') is not null
         and (
           lower(btrim(nv.address)) = lower(btrim(p_address))
           or (street is not null and lower(btrim(split_part(coalesce(nv.address, ''), ',', 1))) = lower(street))
         )
       limit 1;
    end if;
    if v is not null then
      return v;
    end if;
  end if;

  if exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'events' and column_name = 'venue_address')
     and naddr is not null then
    if has_fn then
      select nullif(btrim(e.venue), '') into v
        from public.events e
       where nullif(btrim(e.venue), '') is not null
         and public.normalize_address(e.venue_address) is not distinct from naddr
       limit 1;
    else
      select nullif(btrim(e.venue), '') into v
        from public.events e
       where nullif(btrim(e.venue), '') is not null
         and (
           lower(btrim(e.venue_address)) = lower(btrim(p_address))
           or (street is not null and lower(btrim(split_part(coalesce(e.venue_address, ''), ',', 1))) = lower(street))
         )
       limit 1;
    end if;
    if v is not null then
      return v;
    end if;
  end if;

  if p_venue_id is not null and btrim(p_venue_id) <> '' then
    select nullif(btrim(legacy.pick(x.data, array['name', 'venue', 'title'])), '') into v
      from legacy.raw x
     where x.tbl = 'venues'
       and legacy.pick(x.data, array['id']) = p_venue_id
     limit 1;
    if v is not null then
      return v;
    end if;
  end if;

  if street is not null then
    return street;
  end if;
  return 'TBA';
end;
$$;

do $$
declare
  r record; d jsonb; v jsonb; cols text; eid text; cand text; xid text; xleg text;
  notes text[]; ed date; st text; et text; nflyer text; raw_flyer text;
  n_ins int := 0; n_skip int := 0; n_err int := 0; n_ok int; has_slug boolean;
  err_msg text; err_detail text; err_const text; err_state text;
  v_batch text := 'unloaded-' || to_char(now() at time zone 'America/Detroit', 'YYYYMMDD"T"HH24MISS');
  tz text; vstate text; vcity text; sts timestamp; ets timestamp; flags text[];
  promo text; perf text; names text[]; genres text[]; mode_old text; mode_new text; is_up boolean; keep_in_app boolean;
begin
  perform set_config('he.importing', 'on', true);
  perform set_config('he.series_auto', 'off', true);
  select exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='slug') into has_slug;
  select coalesce((select value = 'true' from legacy.settings where key = 'keep_in_app_ticketing'), false) into keep_in_app;

  for r in
    select raw.row_no, raw.data
      from legacy.raw raw
     where raw.tbl = 'events' and legacy.pick(raw.data, array['id']) is not null
       and not exists (select 1 from public.events e where e.legacy_id = legacy.pick(raw.data, array['id']))
     order by raw.row_no
  loop
    d := r.data; eid := legacy.pick(d, array['id']);
    -- already decided by 13b / a previous run of this file
    if exists (select 1 from legacy.skipped_events k where k.legacy_id = eid) then n_skip := n_skip + 1; continue; end if;
    if exists (select 1 from public.removed_event_copies x where x.legacy_id = eid) then
      insert into legacy.skipped_events (batch_id, legacy_id, title, event_date, reason, detail)
        values (v_batch, eid, legacy.pick(d, array['title']), left(legacy.pick(d, array['date']), 10),
                'previously_removed', 'archived by remove_generated_copies');
      n_skip := n_skip + 1; continue;
    end if;
    -- collision guard: same date + title prefix, or same flyer file, as a live row
    if exists (
         select 1 from public.events e
          where left(e.event_date::text, 10) = left(legacy.pick(d, array['date','event_date']), 10)
            and left(regexp_replace(lower(coalesce(e.title, '')), '[^a-z0-9]', '', 'g'), 12)
              = left(regexp_replace(lower(coalesce(legacy.pick(d, array['title']), '')), '[^a-z0-9]', '', 'g'), 12)
            and left(regexp_replace(lower(coalesce(legacy.pick(d, array['title']), '')), '[^a-z0-9]', '', 'g'), 12) <> ''
    ) or exists (
         select 1 from public.events e
          where legacy.normalize_flyer_url(legacy.pick(d, array['flyer_url'])) is not null
            and lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(e.flyer_url), e.flyer_url, ''), '[?#].*$', ''), '^.*/', ''))
              = lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(legacy.pick(d, array['flyer_url'])), legacy.pick(d, array['flyer_url']), ''), '[?#].*$', ''), '^.*/', ''))
            and lower(regexp_replace(regexp_replace(coalesce(legacy.normalize_flyer_url(legacy.pick(d, array['flyer_url'])), legacy.pick(d, array['flyer_url']), ''), '[?#].*$', ''), '^.*/', '')) <> ''
    ) then
      insert into legacy.skipped_events (batch_id, legacy_id, title, event_date, reason, detail, flyer)
        values (v_batch, eid, legacy.pick(d, array['title']), left(legacy.pick(d, array['date','event_date']), 10),
                'collision', 'same date + title start, or same flyer, as a live row', legacy.pick(d, array['flyer_url']));
      n_skip := n_skip + 1; continue;
    end if;

    notes := '{}';
    select legacy.state_abbr(legacy.pick(x.data, array['state'])), legacy.pick(x.data, array['city']), legacy.pick(x.data, array['timezone','time_zone'])
      into vstate, vcity, tz
      from legacy.raw x where x.tbl = 'venues' and legacy.pick(x.data, array['id']) = legacy.pick(d, array['venue_id','venueid']) limit 1;
    if tz is null then tz := (select value from legacy.settings where key = 'default_tz'); end if;
    begin ed := left(legacy.pick(d, array['date','event_date']), 10)::date; exception when others then ed := null; end;
    st := legacy.parse_time(legacy.pick(d, array['start_time']));
    et := legacy.parse_time(legacy.pick(d, array['end_time']));
    raw_flyer := legacy.pick(d, array['flyer_url']);
    nflyer := legacy.normalize_flyer_url(raw_flyer);
    promo := legacy.pick(d, array['promoter']); perf := legacy.pick(d, array['performers']);
    names := legacy.split_names(perf);
    select array(select jsonb_array_elements_text(x.data->'genres')) into genres
      from legacy.raw x where x.tbl = 'extra_event_genres' and x.data->>'event_id' = eid limit 1;
    mode_old := coalesce(legacy.pick(d, array['ticketing_mode']), 'display');
    is_up := ed is not null and ed >= current_date;
    mode_new := case when mode_old = 'in_app' and keep_in_app and is_up then 'in_app' else 'display' end;
    sts := null; ets := null;
    if ed is not null and st is not null then
      sts := ed + st::time;
      if et is not null then ets := ed + et::time; if et::time <= st::time then ets := ets + interval '1 day'; end if; end if;
    end if;

    v := jsonb_strip_nulls(jsonb_build_object(
      'legacy_id', eid, 'inserted_via', 'legacy',
      'title', legacy.pick(d, array['title']), 'description', legacy.pick(d, array['description']),
      'slug', legacy.pick(d, array['slug']), 'category', legacy.pick(d, array['category']),
      'flyer_url', nflyer, 'flyer_original_url', raw_flyer, 'video_url', legacy.pick(d, array['video_url']),
      'venue', legacy.event_venue_text(legacy.pick(d, array['venue']), legacy.pick(d, array['venue_address']), legacy.pick(d, array['venue_id','venueid'])), 'venue_address', legacy.pick(d, array['venue_address']),
      'city', vcity, 'state', vstate,
      'event_date', ed, 'start_time', st, 'end_time', et,
      'event_tz', tz,
      'starts_at', case when sts is not null then (sts at time zone tz) end,
      'ends_at', case when ets is not null then (ets at time zone tz) end,
      'ticket_url', legacy.pick(d, array['ticket_url']), 'ticket_price', legacy.to_float(legacy.pick(d, array['ticket_price'])),
      'ticket_pricing_tiers', coalesce(legacy.try_jsonb(legacy.pick(d, array['ticket_pricing_tiers'])), '[]'::jsonb),
      'ticketing_mode', mode_new, 'status', 'active',
      'main_page_status', nullif(btrim(legacy.pick(d, array['main_page_status'])), ''),
      'special_details', legacy.pick(d, array['special_details']),
      'is_hidden', legacy.pick(d, array['is_hidden']) in ('t', 'true', '1'),
      'is_recurring', legacy.pick(d, array['is_recurring']) in ('t', 'true', '1'),
      'recurring_frequency', legacy.pick(d, array['recurring_frequency']),
      'parent_legacy_id', legacy.pick(d, array['parent_event_id']),
      'recurring_group_id', legacy.pick(d, array['recurring_group_id']),
      'is_discontinued', legacy.pick(d, array['is_discontinued']) in ('t', 'true', '1'),
      'promoter', promo,
      'performers', legacy.list_for_column('performers', names, true)
    ));

    select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'events' and v ? c.column_name
       and c.is_generated = 'NEVER' and c.is_identity = 'NO' and c.column_name <> 'id';

    if has_slug and v->>'slug' is not null then
      cand := legacy.unique_event_slug(v->>'slug', left(eid, 8));
      if cand is distinct from v->>'slug' then v := jsonb_set(v, '{slug}', to_jsonb(cand)); end if;
    end if;

    begin
      execute format('insert into public.events (%1$s) select %1$s from jsonb_populate_record(null::public.events, $1) on conflict (legacy_id) do nothing', cols) using v;
      get diagnostics n_ok = row_count;
      if n_ok > 0 then n_ins := n_ins + 1; else n_skip := n_skip + 1; end if;
    exception when others then
      get stacked diagnostics err_msg = MESSAGE_TEXT, err_detail = PG_EXCEPTION_DETAIL, err_const = CONSTRAINT_NAME, err_state = RETURNED_SQLSTATE;
      -- one slug retry, then log
      if has_slug and v->>'slug' is not null and (coalesce(err_const,'') ilike '%slug%' or coalesce(err_detail,'') ilike '%slug%' or coalesce(err_msg,'') ilike '%slug%') then
        begin
          v := jsonb_set(v, '{slug}', to_jsonb(legacy.unique_event_slug(v->>'slug', left(eid, 8))));
          execute format('insert into public.events (%1$s) select %1$s from jsonb_populate_record(null::public.events, $1) on conflict (legacy_id) do nothing', cols) using v;
          get diagnostics n_ok = row_count;
          if n_ok > 0 then n_ins := n_ins + 1; else n_skip := n_skip + 1; end if;
        exception when others then
          get stacked diagnostics err_msg = MESSAGE_TEXT, err_detail = PG_EXCEPTION_DETAIL, err_const = CONSTRAINT_NAME, err_state = RETURNED_SQLSTATE;
          insert into legacy.import_errors (tbl, stage, legacy_id, slug, constraint_name, sqlstate_code, message, detail, data)
            values ('events', 'insert', eid, v->>'slug', err_const, err_state, err_msg, err_detail, v);
          n_err := n_err + 1;
        end;
      else
        insert into legacy.import_errors (tbl, stage, legacy_id, slug, constraint_name, sqlstate_code, message, detail, data)
          values ('events', 'insert', eid, v->>'slug', err_const, err_state, err_msg, err_detail, v);
        n_err := n_err + 1;
      end if;
    end;
  end loop;
  raise notice 'unloaded load: inserted %, skipped %, errors % (batch %)', n_ins, n_skip, n_err, v_batch;
end $$;

select 'inserted ' || (select count(*) from public.events e join legacy.raw r on r.tbl='events' and e.legacy_id = legacy.pick(r.data, array['id']))
    || ' of ' || (select count(*) from legacy.raw r where r.tbl='events' and legacy.pick(r.data, array['id']) is not null)
    || ' staged (already live + just loaded). still unloaded: '
    || (select count(*) from legacy.raw r where r.tbl='events' and legacy.pick(r.data, array['id']) is not null
          and not exists (select 1 from public.events e where e.legacy_id = legacy.pick(r.data, array['id']))
          and not exists (select 1 from legacy.skipped_events k where k.legacy_id = legacy.pick(r.data, array['id'])))
    || '. skipped as collisions/removed: '
    || (select count(*) from legacy.raw r where r.tbl='events' and exists (select 1 from legacy.skipped_events k where k.legacy_id = legacy.pick(r.data, array['id'])))
    || case when (select count(*) from legacy.raw r where r.tbl='events' and legacy.pick(r.data, array['id']) is not null
                    and not exists (select 1 from public.events e where e.legacy_id = legacy.pick(r.data, array['id']))
                    and not exists (select 1 from legacy.skipped_events k where k.legacy_id = legacy.pick(r.data, array['id']))) = 0
            then E'\n14_precheck_live_events.sql should now say insert 0 (after the 14 change that ignores skipped_events).'
            else E'\nStill unloaded — run 27_diagnose_unloaded.sql again and send the result.' end
  as result;
