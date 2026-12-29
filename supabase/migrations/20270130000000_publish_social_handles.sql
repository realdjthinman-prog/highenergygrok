-- DJ / promoter / venue Instagram handles on the create / publish path (branch feat/dj-social-tags).
-- NOT APPLIED. Apply only after the owner OKs production SQL.
--
-- What changes (nothing else):
--   * publish_event_core: a signed-in (restricted) caller may fill a person's EMPTY ig_handle when p_people[].instagram is
--     given. A stored handle is never replaced, and a handle already used by another person is still skipped.
--   * publish_event_core: p_venue.instagram is saved to venues.socials.instagram, only when the venue has none stored.
--     A new venue gets it too.
--   * publish_event_gated: lets venue.instagram through for signed-in callers (person.instagram already passes).
-- Without this migration the app still works: new people get their handle, and service-role publishes (imports / sweeps)
-- already fill empty handles on existing people. Existing venues and signed-in publishes of existing people need it.

CREATE OR REPLACE FUNCTION public.publish_event_core(p_event jsonb, p_venue jsonb DEFAULT NULL::jsonb, p_people jsonb DEFAULT '[]'::jsonb, p_corrections jsonb DEFAULT '[]'::jsonb, p_restricted boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  cols text;
  v_event_id text;
  v_venue_id uuid;
  v_vm jsonb;
  v_vname text;
  v_pa record;
  v_street text;
  v_city text;
  v_state text;
  v_zip text;
  v_full text;
  item jsonb;
  ord int := 0;
  pid uuid;
  created boolean;
  role_in text;
  fname text;
  ig text;
  v_vig text;
  res_people jsonb := '[]'::jsonb;
  ncorr int := 0;
  c jsonb;
  ev jsonb;
  co jsonb := '{}'::jsonb;
  cn jsonb := '{}'::jsonb;
  cf text[] := '{}';
begin
  if p_event is null or jsonb_typeof(p_event) <> 'object' then raise exception 'publish_event: p_event must be a json object'; end if;
  perform pg_advisory_xact_lock(hashtext('publish_event'));   -- serialize publishes so two flyers can't both create the same new venue/person

  -- ── venue ──
  if p_venue is not null and jsonb_typeof(p_venue) = 'object' and coalesce(p_venue->>'name', p_venue->>'address') is not null then
    v_vname := btrim(coalesce(p_venue->>'name', ''));
    select * into v_pa from public.parse_address(p_venue->>'address');
    v_street := coalesce(v_pa.street, nullif(btrim(coalesce(p_venue->>'address', '')), ''));
    v_city   := coalesce(nullif(btrim(p_venue->>'city'), ''), v_pa.city);
    v_state  := coalesce(nullif(btrim(p_venue->>'state'), ''), v_pa.state);
    v_zip    := coalesce(nullif(btrim(p_venue->>'postal_code'), ''), v_pa.postal_code);
    -- same "street, City, ST zip" form the seeded venues use
    v_full   := nullif(concat_ws(', ', v_street, v_city, nullif(concat_ws(' ', v_state, v_zip), '')), '');

    v_venue_id := nullif(p_venue->>'venue_id', '')::uuid;
    if v_venue_id is null and not coalesce((p_venue->>'create_new')::boolean, false) then
      -- race guard: reuse an existing venue when the address (or place_id) is identical
      v_vm := public.match_venue(p_venue);
      if v_vm->>'decision' = 'link' and v_vm->>'reason' in ('address_exact', 'place_id') then
        v_venue_id := (v_vm->>'venue_id')::uuid;
      end if;
    end if;

    if v_venue_id is not null then
      if not exists (select 1 from public.venues where id = v_venue_id) then raise exception 'publish_event: venue % does not exist', v_venue_id; end if;
      if not p_restricted then   -- public callers may link to a saved venue, never edit it
      update public.venues v set
        aliases  = case when v_vname <> '' and public.normalize_name(v_vname) is distinct from v.normalized_name and not (v.aliases @> array[v_vname])
                        then v.aliases || v_vname else v.aliases end,
        address  = case when coalesce((p_venue->>'use_flyer_address')::boolean, false) and v_full is not null then v_full else coalesce(v.address, v_full) end,
        address_raw = case when coalesce((p_venue->>'use_flyer_address')::boolean, false) and v_full is not null then p_venue->>'address' else v.address_raw end,
        address_missing = case when coalesce((p_venue->>'use_flyer_address')::boolean, false) and v_full is not null then false else v.address_missing end,
        city     = coalesce(v.city, v_city),
        state    = coalesce(v.state, v_state),
        zip      = coalesce(v.zip, v_zip),
        lat      = coalesce(v.lat, nullif(p_venue->>'lat', '')::double precision),
        lng      = coalesce(v.lng, nullif(p_venue->>'lng', '')::double precision),
        timezone = coalesce(v.timezone, nullif(p_venue->>'timezone', '')),
        place_id = coalesce(v.place_id, case when exists (select 1 from public.venues o where o.id <> v.id and o.place_id = nullif(p_venue->>'place_id', ''))
                                             then null else nullif(p_venue->>'place_id', '') end)
       where v.id = v_venue_id;
      end if;
      -- Instagram given for this venue (p_venue.instagram): fill it only when the venue has none stored yet
      v_vig := public.normalize_handle(p_venue->>'instagram');
      if v_vig is not null then
        update public.venues v set socials = coalesce(v.socials, '{}'::jsonb) || jsonb_build_object('instagram', v_vig), updated_at = now()
         where v.id = v_venue_id and nullif(btrim(coalesce(v.socials->>'instagram', '')), '') is null;
      end if;
    elsif v_vname <> '' then
      v_vig := public.normalize_handle(p_venue->>'instagram');
      insert into public.venues (name, address, address_raw, city, state, zip, lat, lng, timezone, place_id, verified, address_missing, source, socials)
      values (v_vname, v_full, p_venue->>'address', v_city, v_state, v_zip,
              nullif(p_venue->>'lat', '')::double precision, nullif(p_venue->>'lng', '')::double precision,
              nullif(p_venue->>'timezone', ''),
              case when exists (select 1 from public.venues o where o.place_id = nullif(p_venue->>'place_id', '')) then null else nullif(p_venue->>'place_id', '') end,
              false, (v_street is null), 'flyer', case when v_vig is null then '{}'::jsonb else jsonb_build_object('instagram', v_vig) end)
      returning id into v_venue_id;
    end if;
  end if;

  -- ── event (dynamic: adapts to whatever columns public.events has) ──
  ev := (case when v_venue_id is not null then
            jsonb_strip_nulls(jsonb_build_object('venue', (select name from public.venues where id = v_venue_id),
                                                 'venue_address', coalesce(v_street, (select address from public.venues where id = v_venue_id)),
                                                 'city', (select city from public.venues where id = v_venue_id),
                                                 'state', (select state from public.venues where id = v_venue_id)))
          else '{}'::jsonb end) || (p_event - 'id' - 'created_at' - 'updated_at' - 'venue_id');
  select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'events' and ev ? c.column_name
     and c.column_name not in ('id', 'created_at', 'updated_at', 'venue_id') and c.is_generated = 'NEVER' and c.is_identity = 'NO';
  if cols is null then raise exception 'publish_event: p_event has no recognised events columns'; end if;
  execute format('insert into public.events (%1$s, venue_id) select %1$s, $2 from jsonb_populate_record(null::public.events, $1) returning id::text', cols)
    into v_event_id using ev, v_venue_id;

  -- ── people ──
  for item in select * from jsonb_array_elements(coalesce(p_people, '[]'::jsonb)) loop
    ord := ord + 1;
    fname := btrim(coalesce(item->>'name', ''));
    role_in := lower(coalesce(nullif(item->>'role', ''), 'entertainer'));
    if fname = '' then continue; end if;
    if role_in not in ('entertainer', 'promoter', 'host', 'sponsor') then raise exception 'publish_event: bad role % for %', role_in, fname; end if;
    created := false;
    pid := nullif(item->>'person_id', '')::uuid;
    ig := public.normalize_handle(item->>'instagram');
    -- an Instagram handle can belong to one person only (unique index): never reuse one that is taken
    if ig is not null and exists (select 1 from public.people where ig_handle = ig and (pid is null or id <> pid)) then ig := null; end if;

    if pid is null and not coalesce((item->>'force_new')::boolean, false) then
      -- race guard: identical name/alias/instagram already exists -> reuse
      declare mm jsonb := public.match_person(fname, role_in, item->>'instagram');
      begin
        if mm->>'decision' = 'link' and (mm->>'score')::numeric >= 0.999 then pid := (mm->>'person_id')::uuid; end if;
      end;
    end if;

    if pid is not null then
      if not exists (select 1 from public.people where id = pid) then raise exception 'publish_event: person % does not exist', pid; end if;
      if not p_restricted then   -- public callers may link to a saved person, never add aliases / roles / handles to it
      update public.people p set
        aliases = case when public.normalize_person_name(fname) is distinct from p.normalized_name and not (p.aliases @> array[fname])
                       then p.aliases || fname else p.aliases end,
        roles = (select array_agg(distinct r order by r) from unnest(p.roles || role_in) r),
        primary_type = coalesce(p.primary_type, public.person_type_from_flyer(item->>'type', role_in)),
        ig_handle = coalesce(p.ig_handle, ig)
       where p.id = pid;
      else
        -- restricted (signed-in) callers: still fill an EMPTY Instagram handle, never replace one that is stored
        if ig is not null then update public.people p set ig_handle = ig where p.id = pid and p.ig_handle is null; end if;
      end if;
    else
      insert into public.people (name, roles, ig_handle, primary_type, name_source, type_source, verified, source)
      values (fname, array[role_in], ig, public.person_type_from_flyer(item->>'type', role_in), 'flyer', 'flyer', false, 'flyer')
      returning id into pid;
      created := true;
    end if;

    insert into public.event_people (event_id, person_id, role, status, billing_order, raw_name)
    values (v_event_id::uuid, pid, role_in, 'confirmed', ord, fname)
    on conflict (event_id, person_id, role) where event_id is not null
      do update set billing_order = least(coalesce(public.event_people.billing_order, excluded.billing_order), excluded.billing_order);

    res_people := res_people || jsonb_build_array(jsonb_build_object('index', ord, 'person_id', pid, 'created', created));
  end loop;

  -- ── corrections (only real differences; one row per publish) ──
  for c in select * from jsonb_array_elements(coalesce(p_corrections, '[]'::jsonb)) loop
    continue when nullif(c->>'field', '') is null;
    continue when coalesce(c->>'original', '') = coalesce(c->>'corrected', '');   -- unchanged: nothing to learn (case-only edits ARE kept)
    co := co || jsonb_build_object(c->>'field', c->'original');
    cn := cn || jsonb_build_object(c->>'field', c->'corrected');
    cf := array_append(cf, c->>'field');
    ncorr := ncorr + 1;
  end loop;
  if ncorr > 0 then
    insert into public.flyer_corrections (event_id, flyer_url, original_ai_output, corrected_output, corrected_fields)
    values (v_event_id::uuid, ev->>'flyer_url', co, cn, cf);
  end if;

  return jsonb_build_object('event_id', v_event_id, 'venue_id', v_venue_id, 'people', res_people, 'corrections', ncorr);
end $function$;

CREATE OR REPLACE FUNCTION public.publish_event_gated(p_event jsonb, p_venue jsonb DEFAULT NULL::jsonb, p_people jsonb DEFAULT '[]'::jsonb, p_corrections jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  claims jsonb;
  eff text;
  v_event jsonb := '{}'::jsonb;
  v_venue jsonb := null;
  v_people jsonb := '[]'::jsonb;
  v_corr jsonb := '[]'::jsonb;
  k text;
  v jsonb;
  item jsonb;
  s text;
  lim int;
  n int := 0;
  -- text columns Create Event sends, with the max length of each
  text_cols constant jsonb := '{"title":300,"description":5000,"flyer_url":2000,"venue":200,"venue_address":300,"city":100,"state":100,
    "start_time":20,"end_time":20,"raw_date_text":500,"event_tz":64,"ticket_url":2000,"promoter":200,"age_restriction":100,
    "dress_code":200,"category":100,"event_date":40,"starts_at":40,"ends_at":40,"end_date":40}'::jsonb;
  -- list columns, with the max serialized length of each (item counts are checked below)
  list_cols constant jsonb := '{"ticket_pricing_tiers":10000,"performers":8000,"hosts":8000,"sponsors":8000,"ig_tags":4000,"genre_tags":4000,"event_dates":20000}'::jsonb;
begin
  -- who is calling? PostgREST puts the verified JWT in request.jwt.claims; a direct session (SQL editor) has none.
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then claims := null; end;
  eff := coalesce(nullif(claims->>'role', ''), nullif(current_setting('request.jwt.claim.role', true), ''), nullif(current_setting('role', true), 'none'));
  if eff is null or eff in ('service_role', 'postgres', 'supabase_admin') then
    return public.publish_event_core(p_event, p_venue, p_people, p_corrections, false);
  end if;

  -- ── restricted caller ──
  if p_event is null or jsonb_typeof(p_event) <> 'object' then raise exception 'publish_event: p_event must be a json object'; end if;

  -- 1 + 2 + 5: event columns (allowlist), forced defaults, sizes
  for k, v in select * from jsonb_each(p_event) loop
    if text_cols ? k then
      continue when jsonb_typeof(v) = 'null';
      if jsonb_typeof(v) in ('object', 'array') then raise exception 'publish_event: % must be text', k; end if;
      if length(v #>> '{}') > (text_cols->>k)::int then raise exception 'publish_event: % is too long (max % characters)', k, text_cols->>k; end if;
      v_event := v_event || jsonb_build_object(k, v);
    elsif list_cols ? k then
      continue when jsonb_typeof(v) = 'null';
      if jsonb_typeof(v) <> 'array' then raise exception 'publish_event: % must be a list', k; end if;
      lim := case k when 'ticket_pricing_tiers' then 20 when 'event_dates' then 20 else 60 end;
      if jsonb_array_length(v) > lim then raise exception 'publish_event: % has too many items (max %)', k, lim; end if;
      if length(v::text) > (list_cols->>k)::int then raise exception 'publish_event: % is too long', k; end if;
      v_event := v_event || jsonb_build_object(k, v);
    elsif k = 'ticketing_mode' then
      v_event := v_event || jsonb_build_object(k, case when v #>> '{}' = 'in_app' then 'in_app' else 'display' end);
    elsif k = 'needs_review' then
      if v #>> '{}' = 'true' then v_event := v_event || '{"needs_review":true}'::jsonb; end if;
    end if;   -- anything else (status, is_hidden, is_featured, scanner_pin, legacy_id, import_notes, slug, ...) is ignored
  end loop;
  v_event := v_event || '{"status":"active","is_hidden":false}'::jsonb;

  -- venue: link by id or create; use_flyer_address and unknown keys dropped
  if p_venue is not null and jsonb_typeof(p_venue) = 'object' then
    v_venue := '{}'::jsonb;
    for k, lim in select * from (values ('name', 200), ('address', 300), ('city', 100), ('state', 100), ('postal_code', 20),
                                        ('timezone', 64), ('place_id', 200), ('venue_id', 40), ('lat', 40), ('lng', 40), ('instagram', 100)) t(k, l) loop
      v := p_venue -> k;
      continue when v is null or jsonb_typeof(v) = 'null';
      if jsonb_typeof(v) in ('object', 'array') then raise exception 'publish_event: venue.% must be text or a number', k; end if;
      if length(v #>> '{}') > lim then raise exception 'publish_event: venue.% is too long (max % characters)', k, lim; end if;
      v_venue := v_venue || jsonb_build_object(k, v);
    end loop;
    if p_venue->>'create_new' = 'true' then v_venue := v_venue || '{"create_new":true}'::jsonb; end if;
  end if;

  -- people: link by id or create; at most 40; aliases / roles on existing people are blocked in the core
  if p_people is not null and jsonb_typeof(p_people) <> 'null' then
    if jsonb_typeof(p_people) <> 'array' then raise exception 'publish_event: p_people must be a list'; end if;
    if jsonb_array_length(p_people) > 40 then raise exception 'publish_event: too many people (max 40)'; end if;
    for item in select * from jsonb_array_elements(p_people) loop
      continue when jsonb_typeof(item) <> 'object';
      v := '{}'::jsonb;
      for k, lim in select * from (values ('name', 200), ('role', 20), ('type', 50), ('instagram', 100), ('person_id', 40)) t(k, l) loop
        continue when item -> k is null or jsonb_typeof(item -> k) = 'null';
        if jsonb_typeof(item -> k) in ('object', 'array') then raise exception 'publish_event: person.% must be text', k; end if;
        if length(item ->> k) > lim then raise exception 'publish_event: person.% is too long (max % characters)', k, lim; end if;
        v := v || jsonb_build_object(k, item -> k);
      end loop;
      if item->>'force_new' = 'true' then v := v || '{"force_new":true}'::jsonb; end if;
      v_people := v_people || jsonb_build_array(v);
    end loop;
  end if;

  -- corrections: recorded as before (at most 30, values capped)
  if p_corrections is not null and jsonb_typeof(p_corrections) <> 'null' then
    if jsonb_typeof(p_corrections) <> 'array' then raise exception 'publish_event: p_corrections must be a list'; end if;
    if jsonb_array_length(p_corrections) > 30 then raise exception 'publish_event: too many corrections (max 30)'; end if;
    for item in select * from jsonb_array_elements(p_corrections) loop
      continue when jsonb_typeof(item) <> 'object';
      if length(coalesce(item->>'field', '')) > 64 or length(coalesce((item->'original')::text, '')) > 2000
         or length(coalesce((item->'corrected')::text, '')) > 2000 then
        raise exception 'publish_event: a correction is too long';
      end if;
      v_corr := v_corr || jsonb_build_array(jsonb_build_object('field', item->'field', 'original', item->'original', 'corrected', item->'corrected',
                                                              'entity_type', item->'entity_type'));
    end loop;
  end if;

  return public.publish_event_core(v_event, v_venue, v_people, v_corr, true);
end $function$;
