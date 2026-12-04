-- Legacy import: link the imported events (events.legacy_id) to venues, people and corrections. Run AFTER 15_load_legacy_events.sql
-- and after the people/venues loader. Idempotent. Every block checks that the tables/columns it needs exist and quietly skips otherwise.
--   A. venue_id from the old events.venue_id, via whichever map exists: public.venue_id_map (he-migration), legacy.map_venues (10_*),
--      venues.legacy_ids / venues.legacy_id
--   B. he-migration relink: event_people / event_venue / event_venue_links / flyer_corrections get their event_id from legacy_event_id
--   C. generic design: old event_artists rows -> event_people (empty in the real backup)
--   D. last resort for events still without a venue: the address-first matcher match_venue() when it exists (auto-link only)
begin;
select set_config('he.importing', 'on', true), set_config('he.series_auto', 'off', true);
set local search_path = public, extensions;

create or replace function pg_temp.has_col(t text, c text) returns boolean language sql as $$
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = c) $$;
-- the he-migration tables keep event_id as uuid; when events.id is another type (e.g. bigint) those links cannot be filled and are skipped with a notice
create or replace function pg_temp.id_type_ok(t text) returns boolean language sql as $$
  select coalesce((select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = ('public.' || t)::regclass and a.attname = 'event_id' and not a.attisdropped),
                  'n/a') = (select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'id' and not a.attisdropped) $$;

do $$
declare n int; rep text := ''; vt text;
begin
  -- events.venue_id is created by the people/venues matching migration; with the he-migration schema it does not exist yet, so add it here
  -- (typed like venues.id) and index it.
  if not pg_temp.has_col('events', 'venue_id') and to_regclass('public.venues') is not null then
    select format_type(a.atttypid, a.atttypmod) into vt from pg_attribute a where a.attrelid = 'public.venues'::regclass and a.attname = 'id';
    execute format('alter table public.events add column venue_id %s references public.venues(id) on delete set null', vt);
    execute 'create index if not exists events_venue_id_idx on public.events (venue_id)';
    rep := rep || 'added events.venue_id; ';
  end if;
  -- ── A. venue_id ──
  if pg_temp.has_col('events', 'venue_id') then
    if to_regclass('public.venue_id_map') is not null then
      update public.events e set venue_id = m.venue_id from public.venue_id_map m
       where e.venue_id is null and e.legacy_extra->>'legacy_venue_id' = m.legacy_venue_id;
      get diagnostics n = row_count; rep := rep || format('A venue_id via venue_id_map: %s; ', n);
    end if;
    if to_regclass('legacy.map_venues') is not null then
      update public.events e set venue_id = m.venue_id from legacy.map_venues m
       where e.venue_id is null and m.legacy_key = 'venues:' || (e.legacy_extra->>'legacy_venue_id');
      get diagnostics n = row_count; rep := rep || format('A venue_id via legacy.map_venues: %s; ', n);
    end if;
    if pg_temp.has_col('venues', 'legacy_ids') then
      update public.events e set venue_id = v.id from public.venues v
       where e.venue_id is null and e.legacy_extra->>'legacy_venue_id' is not null and v.legacy_ids @> array[e.legacy_extra->>'legacy_venue_id'];
      get diagnostics n = row_count; rep := rep || format('A venue_id via venues.legacy_ids: %s; ', n);
    end if;
    -- adopted live rows have no legacy_extra; take the dump's venue_id from staging
    if to_regclass('legacy.raw') is not null and to_regclass('public.venue_id_map') is not null then
      update public.events e set venue_id = m.venue_id
        from legacy.raw r
        join public.venue_id_map m on m.legacy_venue_id = legacy.pick(r.data, array['venue_id','venueid'])
       where e.venue_id is null and e.legacy_id is not null
         and r.tbl = 'events' and legacy.pick(r.data, array['id']) = e.legacy_id;
      get diagnostics n = row_count; rep := rep || format('A venue_id via dump+venue_id_map: %s; ', n);
    end if;
    if to_regclass('legacy.raw') is not null and pg_temp.has_col('venues', 'legacy_ids') then
      update public.events e set venue_id = v.id
        from legacy.raw r
        join public.venues v on v.legacy_ids @> array[legacy.pick(r.data, array['venue_id','venueid'])]
       where e.venue_id is null and e.legacy_id is not null
         and r.tbl = 'events' and legacy.pick(r.data, array['id']) = e.legacy_id
         and legacy.pick(r.data, array['venue_id','venueid']) is not null;
      get diagnostics n = row_count; rep := rep || format('A venue_id via dump+venues.legacy_ids: %s; ', n);
    end if;
  end if;

  -- ── B. he-migration relink ──
  if to_regclass('public.event_people') is not null and pg_temp.has_col('event_people', 'legacy_event_id') and pg_temp.id_type_ok('event_people') then
    update public.event_people ep set event_id = e.id from public.events e where e.legacy_id = ep.legacy_event_id and ep.event_id is null;
    get diagnostics n = row_count; rep := rep || format('B event_people: %s; ', n);
  end if;
  if to_regclass('public.event_venue') is not null and pg_temp.id_type_ok('event_venue') then
    update public.event_venue ev set event_id = e.id from public.events e where e.legacy_id = ev.legacy_event_id and ev.event_id is null;
    get diagnostics n = row_count; rep := rep || format('B event_venue: %s; ', n);
    if pg_temp.has_col('events', 'venue_id') then
      update public.events e set venue_id = ev.venue_id from public.event_venue ev where ev.event_id = e.id and ev.venue_id is not null and e.venue_id is null;
      get diagnostics n = row_count; rep := rep || format('B events.venue_id via event_venue: %s; ', n);
    end if;
  end if;
  if to_regclass('public.event_venue_links') is not null and pg_temp.id_type_ok('event_venue_links') then
    update public.event_venue_links l set event_id = e.id from public.events e where e.legacy_id = l.legacy_event_id and l.event_id is null;
    get diagnostics n = row_count; rep := rep || format('B event_venue_links: %s; ', n);
  end if;
  if to_regclass('public.flyer_corrections') is not null and pg_temp.has_col('flyer_corrections', 'legacy_event_id') and pg_temp.id_type_ok('flyer_corrections') then
    update public.flyer_corrections fc set event_id = e.id from public.events e where e.legacy_id = fc.legacy_event_id and fc.event_id is null;
    get diagnostics n = row_count; rep := rep || format('B flyer_corrections via legacy_event_id: %s; ', n);
  end if;
  -- matching-schema loader stores the old event id in legacy_data, not in a legacy_event_id column
  if to_regclass('public.flyer_corrections') is not null and pg_temp.has_col('flyer_corrections', 'legacy_data') and pg_temp.id_type_ok('flyer_corrections') then
    update public.flyer_corrections fc set event_id = e.id from public.events e
     where fc.event_id is null and e.legacy_id = fc.legacy_data->>'event_id';
    get diagnostics n = row_count; rep := rep || format('B flyer_corrections via legacy_data: %s; ', n);
  end if;

  -- ── C. generic event_artists -> event_people ──
  if exists (select 1 from legacy.raw where tbl = 'event_artists') and to_regclass('legacy.map_people') is not null
     and pg_temp.has_col('event_people', 'billing_order') and pg_temp.has_col('event_people', 'flyer_name') then
    insert into public.event_people (event_id, person_id, role, role_detail, billing_order, flyer_name, source, confidence)
    select e.id, mp.person_id, coalesce(legacy.role_from_text(legacy.pick(r.data, array['role','type'])), 'entertainer'),
           legacy.pick(r.data, array['role','type']),
           coalesce(legacy.to_int(legacy.pick(r.data, array['position','sort_order','order','billing_order','display_order','sequence'])),
                    row_number() over (partition by legacy.pick(r.data, array['event_id','eventid']) order by r.row_no)),
           p.name, 'legacy_event_artists', 1.0
      from legacy.raw r
      join legacy.map_people mp on mp.legacy_key = 'artists:' || legacy.pick(r.data, array['artist_id','artistid','entertainer_id','person_id'])
      join public.people p on p.id = mp.person_id
      join public.events e on e.legacy_id = legacy.pick(r.data, array['event_id','eventid'])
     where r.tbl = 'event_artists'
    on conflict (event_id, person_id, role) do nothing;
    get diagnostics n = row_count; rep := rep || format('C event_artists -> event_people: %s; ', n);
  end if;

  -- ── D. matcher fallback ──
  if pg_temp.has_col('events', 'venue_id') and to_regprocedure('public.match_venue(jsonb)') is not null then
    declare e record; m jsonb; k int := 0;
    begin
      for e in select ev.id, to_jsonb(ev) as j from public.events ev where ev.venue_id is null and ev.legacy_id is not null loop
        m := public.match_venue(jsonb_build_object('name', e.j->>'venue', 'address', e.j->>'venue_address', 'city', e.j->>'city', 'state', e.j->>'state'));
        if m->>'decision' = 'link' then update public.events set venue_id = (m->>'venue_id')::uuid where id = e.id; k := k + 1; end if;
      end loop;
      rep := rep || format('D match_venue fallback: %s; ', k);
    end;
  end if;
  raise notice 'link report: %', rep;
end $$;
commit;

select count(*) filter (where venue_id is not null) as imported_events_with_venue,
       count(*) filter (where venue_id is null) as imported_events_without_venue
  from public.events where legacy_id is not null and exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='venue_id');
