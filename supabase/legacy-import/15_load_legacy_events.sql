-- Legacy import: events + flyers + event_media. IDEMPOTENT (re-run skips events already imported, matched by events.legacy_id).
-- Run order: 00_legacy_schema.sql -> legacy_staging_part*.sql -> (people/venues loader) -> THIS FILE -> 16_link_legacy_events.sql.
-- Prereq: migrations/20261203000000_events_legacy_columns.sql (adds events.legacy_id etc. and the event_media table).
-- Source rows: legacy.raw tbl 'events' (+ 'venues', 'event_media', 'extra_event_genres'). Real legacy column names are used.
--
-- Mapping (legacy events -> new events):
--   id -> legacy_id | title, description, category, ticket_url, ticket_pricing_tiers, special_details, table_reservation_info,
--   flyer_designer, promoter, slug, video_url -> same names | date (timestamp, midnight) -> event_date
--   start_time/end_time ('22:00', '9:00 PM', 'TBD', '') -> 'HH:MM' or null | venue, venue_address -> same
--   city/state -> from the legacy venue row (venue_id) | event_tz -> venue timezone, else legacy.settings.default_tz
--   starts_at/ends_at -> computed in event_tz (end before start = next day) | raw_date_text -> null (the old app never stored it)
--   flyer_url -> legacy.normalize_flyer_url(flyer_url); the original path is kept in flyer_original_url
--   performers -> split names (jsonb array of {name} or text[] depending on your column type) | genre_tags <- event_genres
--   is_hidden / recurring_* / parent_event_id (-> parent_legacy_id) / created_at -> same
--   ticketing_mode: old 'in_app' becomes 'display' (no ticket history is migrated) unless settings.keep_in_app_ticketing = 'true' AND the event is upcoming
--   other old fields (labels, social post links, ticket counts ...) -> legacy_extra jsonb. scanner_pin is never copied.
-- needs_review = true when: start/end time not parseable (e.g. 'TBD'), date outside 2020-2028, no venue text, flyer URL problem.
begin;
set local search_path = public, extensions;
insert into legacy.settings (key, value) values ('keep_in_app_ticketing', 'false') on conflict (key) do nothing;

-- list column helper: jsonb column -> array of {name:..} (or plain strings); text[] column -> array of strings
create or replace function legacy.list_for_column(col text, items text[], as_objects boolean) returns jsonb language plpgsql stable as $$
declare t text;
begin
  if items is null or cardinality(items) = 0 then return null; end if;
  select format_type(a.atttypid, a.atttypmod) into t from pg_attribute a
   where a.attrelid = 'public.events'::regclass and a.attname = col and not a.attisdropped;
  if t is null then return null; end if;
  if t in ('jsonb', 'json') and as_objects then return (select jsonb_agg(jsonb_build_object('name', i)) from unnest(items) i); end if;
  return to_jsonb(items);
end $$;

do $$
declare
  r record; d jsonb; cols text; n_new int := 0; n_skip int := 0; v jsonb; tz text; ed date; st text; et text; sts timestamp; ets timestamp;
  notes text[]; flags text[]; raw_flyer text; nflyer text; genres text[]; names text[]; keep_in_app boolean;
  vstate text; vcity text; mode_old text; mode_new text; is_up boolean; perf text; promo text; parent text; eid text;
begin
  select coalesce((select value = 'true' from legacy.settings where key = 'keep_in_app_ticketing'), false) into keep_in_app;
  for r in select row_no, data from legacy.raw where tbl = 'events' order by row_no loop
    d := r.data; eid := legacy.pick(d, array['id']);
    continue when eid is null;
    if exists (select 1 from public.events e where e.legacy_id = eid) then n_skip := n_skip + 1; continue; end if;
    notes := '{}';

    -- venue (legacy row) for city/state/timezone
    select legacy.state_abbr(legacy.pick(x.data, array['state'])), legacy.pick(x.data, array['city']), legacy.pick(x.data, array['timezone','time_zone'])
      into vstate, vcity, tz
      from legacy.raw x where x.tbl = 'venues' and legacy.pick(x.data, array['id']) = legacy.pick(d, array['venue_id','venueid']) limit 1;
    if tz is null then tz := (select value from legacy.settings where key = 'default_tz'); notes := array_append(notes, 'tz_default'); end if;

    -- date + times
    begin ed := left(legacy.pick(d, array['date','event_date']), 10)::date; exception when others then ed := null; end;
    if ed is null then notes := array_append(notes, 'date_missing'); elsif ed < date '2020-01-01' or ed > date '2028-12-31' then notes := array_append(notes, 'date_out_of_range'); end if;
    st := legacy.parse_time(legacy.pick(d, array['start_time']));
    et := legacy.parse_time(legacy.pick(d, array['end_time']));
    if st is null and legacy.pick(d, array['start_time']) is not null then notes := array_append(notes, 'start_time_unparseable'); end if;
    if st is null and legacy.pick(d, array['start_time']) is null then notes := array_append(notes, 'no_start_time'); end if;
    if et is null and legacy.pick(d, array['end_time']) is not null then notes := array_append(notes, 'end_time_unparseable'); end if;
    sts := null; ets := null;
    if ed is not null and st is not null then
      sts := ed + st::time;
      if et is not null then ets := ed + et::time; if et::time <= st::time then ets := ets + interval '1 day'; end if; end if;
    end if;

    -- flyer
    raw_flyer := legacy.pick(d, array['flyer_url']);
    nflyer := legacy.normalize_flyer_url(raw_flyer);
    flags := legacy.flyer_url_flags(raw_flyer);
    if raw_flyer is null then notes := array_append(notes, 'flyer_missing'); end if;
    if flags && array['signed_url', 'dev_host', 'gs_scheme'] then notes := array_append(notes, 'flyer_' || array_to_string(flags, '_')); end if;

    if legacy.pick(d, array['venue']) is null then notes := array_append(notes, 'no_venue_text'); end if;
    if legacy.pick(d, array['venue_id','venueid']) is null then notes := array_append(notes, 'no_legacy_venue_id'); end if;

    -- people text + genres
    promo := legacy.pick(d, array['promoter']); perf := legacy.pick(d, array['performers']);
    names := legacy.split_names(perf);
    select array(select jsonb_array_elements_text(x.data->'genres')) into genres
      from legacy.raw x where x.tbl = 'extra_event_genres' and x.data->>'event_id' = eid limit 1;

    -- ticketing
    mode_old := coalesce(legacy.pick(d, array['ticketing_mode']), 'display');
    is_up := ed is not null and ed >= current_date;
    mode_new := case when mode_old = 'in_app' and keep_in_app and is_up then 'in_app' else 'display' end;

    v := jsonb_strip_nulls(jsonb_build_object(
      'legacy_id', eid, 'legacy_created_by', legacy.pick(d, array['created_by_id']),
      'legacy_created_at', legacy.to_ts(legacy.pick(d, array['created_at'])),
      'created_at', legacy.to_ts(legacy.pick(d, array['created_at'])),
      'title', legacy.pick(d, array['title']), 'description', legacy.pick(d, array['description']),
      'slug', legacy.pick(d, array['slug']), 'category', legacy.pick(d, array['category']),
      'flyer_url', nflyer, 'flyer_original_url', raw_flyer, 'video_url', legacy.pick(d, array['video_url']),
      'venue', legacy.pick(d, array['venue']), 'venue_address', legacy.pick(d, array['venue_address']),
      'city', vcity, 'state', vstate,
      'event_date', ed, 'start_time', st, 'end_time', et,
      'event_tz', tz, 'starts_at', case when sts is not null then (sts at time zone tz) end, 'ends_at', case when ets is not null then (ets at time zone tz) end,
      'needs_review', notes && array['start_time_unparseable','end_time_unparseable','date_missing','date_out_of_range','no_venue_text','flyer_missing','flyer_signed_url','flyer_dev_host','flyer_gs_scheme']
                      or exists (select 1 from unnest(notes) n where n like 'flyer\_%'),
      'import_notes', to_jsonb(notes),
      'ticket_url', legacy.pick(d, array['ticket_url']), 'ticket_price', legacy.to_float(legacy.pick(d, array['ticket_price'])),
      'ticket_price_raw', legacy.pick(d, array['ticket_pricing_raw']),
      'ticket_pricing_tiers', coalesce(legacy.try_jsonb(legacy.pick(d, array['ticket_pricing_tiers'])), '[]'::jsonb),
      'ticketing_mode', mode_new, 'status', 'active',
      'special_details', legacy.pick(d, array['special_details']), 'table_reservation_info', legacy.pick(d, array['table_reservation_info']),
      'flyer_designer', legacy.pick(d, array['flyer_designer']), 'promoter', promo,
      'performers', legacy.list_for_column('performers', names, true),
      'genre_tags', legacy.list_for_column('genre_tags', genres, false),
      'is_hidden', legacy.pick(d, array['is_hidden']) in ('t', 'true', '1'),
      'is_recurring', legacy.pick(d, array['is_recurring']) in ('t', 'true', '1'),
      'recurring_frequency', legacy.pick(d, array['recurring_frequency']),
      'recurring_day_of_week', legacy.to_int(legacy.pick(d, array['recurring_day_of_week'])),
      'recurring_monthly_ordinal', legacy.to_int(legacy.pick(d, array['recurring_monthly_ordinal'])),
      'recurrence_end_date', case when legacy.pick(d, array['recurrence_end_date']) ~ '^\d{4}-\d{2}-\d{2}' then left(legacy.pick(d, array['recurrence_end_date']), 10) end,
      'parent_legacy_id', legacy.pick(d, array['parent_event_id']), 'recurring_group_id', legacy.pick(d, array['recurring_group_id']),
      'is_discontinued', legacy.pick(d, array['is_discontinued']) in ('t', 'true', '1'),
      'dominant_colors', legacy.try_jsonb(legacy.pick(d, array['dominant_colors'])),
      'blur_data_url', legacy.pick(d, array['blur_data_url']), 'visual_style', legacy.pick(d, array['visual_style']), 'layout_style', legacy.pick(d, array['layout_style']),
      'legacy_extra', jsonb_strip_nulls(jsonb_build_object(
        'legacy_ticketing_mode', mode_old, 'custom_label', legacy.pick(d, array['custom_label']), 'label_color', legacy.pick(d, array['label_color']),
        'label_effect', legacy.pick(d, array['label_effect']), 'is_featured', legacy.pick(d, array['is_featured']),
        'main_page_status', legacy.pick(d, array['main_page_status']), 'feature_on_main_page', legacy.pick(d, array['feature_on_main_page']),
        'facebook_event_url', legacy.pick(d, array['facebook_event_url']), 'instagram_post_url', legacy.pick(d, array['instagram_post_url']),
        'media_hashtag', legacy.pick(d, array['media_hashtag']), 'flyer_hash', legacy.pick(d, array['flyer_hash']), 'flyer_phash', legacy.pick(d, array['flyer_phash']),
        'total_tickets', legacy.pick(d, array['total_tickets']), 'tickets_sold', legacy.pick(d, array['tickets_sold']),
        'comp_allowance', legacy.pick(d, array['comp_allowance']), 'status_reason', legacy.pick(d, array['status_reason']),
        'legacy_venue_id', legacy.pick(d, array['venue_id','venueid']), 'legacy_status', legacy.pick(d, array['status'])))));

    -- insert only keys that are real columns of public.events (adapts to the live table)
    select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'events' and v ? c.column_name and c.is_generated = 'NEVER' and c.is_identity = 'NO' and c.column_name <> 'id';
    execute format('insert into public.events (%1$s) select %1$s from jsonb_populate_record(null::public.events, $1) on conflict (legacy_id) do nothing', cols) using v;
    n_new := n_new + 1;
  end loop;
  raise notice 'events: inserted %, already imported (skipped) %', n_new, n_skip;
end $$;

-- ═══ event_media (live videos / audio / promo) ═══
insert into public.event_media (event_id, legacy_id, media_type, url, original_url, thumbnail_url, caption, title, category, status, sort_order, duration, url_flags, created_at)
select e.id, 'event_media:' || legacy.pick(r.data, array['id']),
       case lower(legacy.pick(r.data, array['media_type'])) when 'video' then 'video' when 'audio' then 'audio' else 'image' end,
       legacy.normalize_flyer_url(legacy.pick(r.data, array['url'])), legacy.pick(r.data, array['url']),
       legacy.normalize_flyer_url(legacy.pick(r.data, array['thumbnail_url'])),
       legacy.pick(r.data, array['caption']), legacy.pick(r.data, array['title']),
       coalesce(legacy.pick(r.data, array['category']), 'live'), coalesce(legacy.pick(r.data, array['status']), 'pending'),
       coalesce(legacy.to_int(legacy.pick(r.data, array['sort_order'])), 0), legacy.to_int(legacy.pick(r.data, array['duration'])),
       legacy.flyer_url_flags(legacy.pick(r.data, array['url'])),
       coalesce(legacy.to_ts(legacy.pick(r.data, array['created_at'])), now())
  from legacy.raw r join public.events e on e.legacy_id = legacy.pick(r.data, array['event_id'])
 where r.tbl = 'event_media' and legacy.pick(r.data, array['url']) is not null
on conflict (legacy_id) do nothing;

commit;

-- ═══ report ═══
select 'events imported (legacy_id not null)' as what, count(*) as n from public.events where legacy_id is not null
union all select 'events flagged needs_review', count(*) from public.events where legacy_id is not null and needs_review
union all select 'events with starts_at', count(*) from public.events where legacy_id is not null and starts_at is not null
union all select 'events with a flyer_url', count(*) from public.events where legacy_id is not null and flyer_url is not null
union all select 'events hidden (is_hidden)', count(*) from public.events where legacy_id is not null and is_hidden
union all select 'event_media rows', count(*) from public.event_media where legacy_id is not null
union all select 'staged events not imported', count(*) from legacy.raw r where r.tbl = 'events' and not exists (select 1 from public.events e where e.legacy_id = legacy.pick(r.data, array['id']));
select n as import_note, count(*) as events from public.events e, unnest(e.import_notes) n where e.legacy_id is not null group by n order by 2 desc;

-- If the old site moves, re-point every imported flyer in one statement (edit the address, then run):
--   update public.events set flyer_url = regexp_replace(flyer_url, '^https://highenergy\.app', 'https://NEW-ADDRESS') where legacy_id is not null;
