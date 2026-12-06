-- Phase C: every flyer posted once. submit_flyer decides, for each upload, between
--   duplicate (nothing posted) | higher-quality copy (ask: replace that flyer) | additive (auto-add promo flyer + merge)
--   | material change (ask the owner: replace main flyer / add to promo flyers / cancel) | nothing new | new event.
-- Non-owners' additions go to a pending queue (owner approves with the diff). Provenance: event_people.source_media_id and
-- events.field_sources, so deleting a promo flyer removes only the info it alone contributed.
-- Files are never deleted here: replaced files are queued in storage_cleanup for the service-role sweep.
-- Requires 20261209000000 and 20261209010000. Safe to re-run. Paste the whole file in the SQL editor.

do $$ begin
  if to_regclass('public.storage_cleanup') is null then raise exception 'Run 20261209010000_flyer_fingerprints.sql first'; end if;
  if to_regprocedure('public.normalize_person_name(text)') is null then raise exception 'Run 20261205000000_matching_on_he_schema.sql first'; end if;
end $$;

alter table public.event_people add column if not exists source_media_id uuid;  -- null = the primary flyer / the poster
create index if not exists event_people_source_media_idx on public.event_people (source_media_id) where source_media_id is not null;
alter table public.event_media add column if not exists undo_until timestamptz;
alter table public.events add column if not exists status_changed_at timestamptz;

-- ───────────── 1. normalising for the diff (reuses the matcher's normalisers) ─────────────
create or replace function public.he_norm_time(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when p ~ '^\s*\d{1,2}:\d{2}' then lpad(split_part(btrim(p), ':', 1), 2, '0') || ':' || substr(split_part(btrim(p), ':', 2), 1, 2) end
$$;
create or replace function public.he_norm_age(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select nullif(coalesce(substring(coalesce(p, '') from '(\d{2})'), case when coalesce(p, '') ~* 'all ages' then 'all' end), '')
$$;
-- sorted distinct prices of the ticket tiers, e.g. '0,20,40'
create or replace function public.he_norm_prices(p jsonb) returns text
language sql immutable set search_path = public, pg_temp as $$
  select nullif(string_agg(distinct (round((t->>'price')::numeric, 2))::text, ',' order by (round((t->>'price')::numeric, 2))::text), '')
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) t
   where (t->>'price') ~ '^\d+(\.\d+)?$'
$$;
-- LIVE-SCHEMA NOTE: on the live database events.performers is TEXT ("Yung D, High Energy Sound, Chike", or JSON text such as
-- '["DJ A","DJ B"]' for events posted through publish_event), and there are no hosts / sponsors / genre_tags / ig_tags / age_restriction /
-- dress_code / city / state columns. Nothing below may assume jsonb or array columns: names are read from to_jsonb(events row) through
-- he_names / he_items, and written back with he_list_edit, which follows the column's own type (or does nothing if the column is absent).
--
-- the items (strings or {name} objects) of any list-like value: a jsonb array, a text[] (as jsonb), JSON text, or comma / semicolon / | / newline text
create or replace function public.he_items(p jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text; j jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'string' then return case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end; end if;
  s := btrim(p #>> '{}');
  if s = '' then return '[]'::jsonb; end if;
  if left(s, 1) = '[' then
    begin j := s::jsonb; if jsonb_typeof(j) = 'array' then return j; end if; exception when others then null; end;   -- not JSON: plain text below
  end if;
  return coalesce((select jsonb_agg(btrim(x)) from regexp_split_to_table(s, '[,;|\n]+') x where btrim(x) <> ''), '[]'::jsonb);
end $$;
-- names of a jsonb array of strings or {name} objects, or of a string (JSON text / comma list)
create or replace function public.he_names(p jsonb) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(array_agg(n), '{}') from (
    select btrim(coalesce(x->>'name', x #>> '{}')) n from jsonb_array_elements(public.he_items(p)) x) s
   where n <> ''
$$;
-- the same for a TEXT column value (events.performers on the live database). Overload kept so he_names(e.performers) also works.
create or replace function public.he_names(p text) returns text[]
language sql immutable set search_path = public, pg_temp as $$ select public.he_names(to_jsonb(p)) $$;
grant execute on function public.he_items(jsonb), public.he_names(jsonb), public.he_names(text) to anon, authenticated, service_role;
-- Add and/or drop ONE name in an events list column, in whatever type that column has: jsonb / json array, text[], or TEXT
-- (plain comma text stays comma text, JSON text stays JSON text). A column that does not exist is skipped.
-- p_kind: how names are compared: person (normalize_person_name) | text (norm_text) | tag (lower).
create or replace function public.he_list_edit(p_event_id uuid, p_col text, p_add text default null, p_drop text default null, p_kind text default 'person') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare typ text; cur jsonb; x jsonb; k text; kv text; out jsonb := '[]'; seen text[] := '{}'; json_text boolean; nm text[];
begin
  select c.udt_name into typ from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'events' and c.column_name = p_col;
  if typ is null then return; end if;
  execute format('select to_jsonb(e) -> %L from public.events e where e.id = $1', p_col) into cur using p_event_id;
  json_text := jsonb_typeof(cur) = 'string' and left(btrim(cur #>> '{}'), 1) = '[';
  for x in select * from jsonb_array_elements(public.he_items(cur)) loop
    k := btrim(coalesce(x->>'name', x #>> '{}', ''));
    continue when k = '';
    kv := case p_kind when 'tag' then lower(k) when 'text' then public.norm_text(k) else public.normalize_person_name(k) end;
    continue when p_drop is not null and kv is not distinct from p_drop;
    out := out || jsonb_build_array(x); seen := seen || kv;
  end loop;
  if nullif(btrim(coalesce(p_add, '')), '') is not null then
    kv := case p_kind when 'tag' then lower(btrim(p_add)) when 'text' then public.norm_text(p_add) else public.normalize_person_name(p_add) end;
    if not (kv = any (seen)) then out := out || to_jsonb(btrim(p_add)); end if;
  end if;
  select coalesce(array_agg(btrim(coalesce(i->>'name', i #>> '{}'))), '{}') into nm from jsonb_array_elements(out) i;
  if typ in ('jsonb', 'json') then
    execute format('update public.events set %I = $1::%s where id = $2', p_col, typ) using out, p_event_id;
  elsif typ = '_text' then
    execute format('update public.events set %I = $1 where id = $2', p_col) using nm, p_event_id;
  elsif typ in ('text', 'varchar', 'bpchar') then
    execute format('update public.events set %I = $1 where id = $2', p_col)
      using case when json_text then out::text when cardinality(nm) = 0 then null else array_to_string(nm, ', ') end, p_event_id;
  end if;
end $$;
revoke all on function public.he_list_edit(uuid, text, text, text, text) from public, anon, authenticated;
create or replace function public.he_status_hint(p_event jsonb, p_extracted jsonb) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case
    when lower(coalesce(p_extracted->>'status', '')) in ('cancelled', 'canceled') then 'cancelled'
    when lower(coalesce(p_extracted->>'status', '')) = 'postponed' then 'postponed'
    when concat_ws(' ', p_event->>'title', p_extracted->>'title', p_extracted->>'raw_text') ~* '\m(cancell?ed|canceled)\M' then 'cancelled'
    when concat_ws(' ', p_event->>'title', p_extracted->>'title', p_extracted->>'raw_text') ~* '\mpostponed\M' then 'postponed'
  end
$$;
-- Calendar day of the incoming event json
create or replace function public.he_json_day(p_event jsonb) returns date
language sql immutable set search_path = public, pg_temp as $$
  select case when left(p_event->>'event_date', 10) ~ '^\d{4}-\d{2}-\d{2}$' then left(p_event->>'event_date', 10)::date end
$$;

-- ───────────── 2. diff: what an incoming flyer would change on an event ─────────────
-- -> {material: [{field, before, after}], additive: [{field, before?, after? | add: [...]}]}
-- Material = start/end time, venue, date, price, cancel/postpone, age (both sides known and different).
-- Additive = names / tags the event doesn't have yet, and fields the event has no value for. Title wording, category
-- and description rewording are ignored.
create or replace function public.he_diff_event(p_event_id uuid, p_event jsonb, p_people jsonb, p_venue jsonb, p_extracted jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e jsonb; mat jsonb := '[]'; add jsonb := '[]'; a text; b text; hint text; day_in date; day_ev date;
        names text[]; have text[]; v_role text; col text; nv jsonb; tags text[]; f text;
begin
  select to_jsonb(ev) into e from public.events ev where ev.id = p_event_id;
  if e is null then return null; end if;
  -- date
  day_in := public.he_json_day(p_event); day_ev := left(e->>'event_date', 10)::date;
  if day_in is not null and day_ev is not null and day_in <> day_ev then
    mat := mat || jsonb_build_object('field', 'event_date', 'before', day_ev, 'after', day_in);
  end if;
  -- times
  foreach f in array array['start_time', 'end_time'] loop
    a := public.he_norm_time(e->>f); b := public.he_norm_time(p_event->>f);
    if b is not null and a is not null and a <> b then mat := mat || jsonb_build_object('field', f, 'before', a, 'after', b);
    elsif b is not null and a is null then add := add || jsonb_build_object('field', f, 'before', null, 'after', b); end if;
  end loop;
  -- venue: the same matched venue id wins; else compare normalised name and street
  if not (p_venue ? 'venue_id' and nullif(p_venue->>'venue_id', '') is not null and (e->>'venue_id') = p_venue->>'venue_id') then
    a := public.normalize_name(e->>'venue'); b := public.normalize_name(p_event->>'venue');
    if a is not null and b is not null and a <> b then mat := mat || jsonb_build_object('field', 'venue', 'before', e->>'venue', 'after', p_event->>'venue');
    elsif a is null and b is not null then add := add || jsonb_build_object('field', 'venue', 'before', null, 'after', p_event->>'venue'); end if;
    a := public.normalize_address(e->>'venue_address'); b := public.normalize_address(p_event->>'venue_address');
    if a is not null and b is not null and a <> b then mat := mat || jsonb_build_object('field', 'venue_address', 'before', e->>'venue_address', 'after', p_event->>'venue_address');
    elsif a is null and b is not null then add := add || jsonb_build_object('field', 'venue_address', 'before', null, 'after', p_event->>'venue_address'); end if;
  end if;
  -- price
  a := public.he_norm_prices(e->'ticket_pricing_tiers'); b := public.he_norm_prices(p_event->'ticket_pricing_tiers');
  if a is not null and b is not null and a <> b and b <> '0' then mat := mat || jsonb_build_object('field', 'ticket_pricing_tiers', 'before', e->'ticket_pricing_tiers', 'after', p_event->'ticket_pricing_tiers');
  elsif (a is null or a = '0') and b is not null and b <> '0' then add := add || jsonb_build_object('field', 'ticket_pricing_tiers', 'before', e->'ticket_pricing_tiers', 'after', p_event->'ticket_pricing_tiers'); end if;
  -- cancelled / postponed
  hint := public.he_status_hint(p_event, p_extracted);
  if hint is not null and coalesce(e->>'status', 'active') <> hint then mat := mat || jsonb_build_object('field', 'status', 'before', coalesce(e->>'status', 'active'), 'after', hint); end if;
  -- age
  a := public.he_norm_age(e->>'age_restriction'); b := public.he_norm_age(p_event->>'age_restriction');
  if not (e ? 'age_restriction') then null;   -- no such column on this database: nothing to compare or fill
  elsif a is not null and b is not null and a <> b then mat := mat || jsonb_build_object('field', 'age_restriction', 'before', e->>'age_restriction', 'after', p_event->>'age_restriction');
  elsif a is null and b is not null then add := add || jsonb_build_object('field', 'age_restriction', 'before', null, 'after', p_event->>'age_restriction'); end if;
  -- fill-ins
  foreach f in array array['ticket_url', 'dress_code', 'promoter', 'city', 'state', 'description'] loop
    if e ? f and nullif(btrim(coalesce(e->>f, '')), '') is null and nullif(btrim(coalesce(p_event->>f, '')), '') is not null then   -- only columns this database has
      add := add || jsonb_build_object('field', f, 'before', null, 'after', p_event->>f);
    end if;
  end loop;
  -- people: names this event doesn't list yet (normalised like the matcher: "DJ Kay" = "Kay")
  foreach v_role in array array['entertainer', 'host', 'promoter'] loop
    col := case v_role when 'entertainer' then 'performers' when 'host' then 'hosts' else null end;
    select coalesce(array_agg(distinct public.normalize_person_name(n)), '{}') into have
      from (select unnest(public.he_names(case when col is not null then e->col end)) n
            union all select p.name from public.event_people ep join public.people p on p.id = ep.person_id where ep.event_id = p_event_id and ep.role = v_role
            union all select e->>'promoter' where v_role = 'promoter') s where n is not null;
    select coalesce(array_agg(nm order by ord), '{}') into names from (
      select distinct on (public.normalize_person_name(x->>'name')) btrim(x->>'name') nm, ord
        from jsonb_array_elements(case when jsonb_typeof(p_people) = 'array' then p_people else '[]' end) with ordinality t(x, ord)
       where lower(coalesce(x->>'role', 'entertainer')) = v_role and nullif(btrim(x->>'name'), '') is not null
         and not (public.normalize_person_name(x->>'name') = any (have))
       order by public.normalize_person_name(x->>'name'), ord) s;
    if cardinality(names) > 0 then add := add || jsonb_build_object('field', v_role, 'add', to_jsonb(names)); end if;
  end loop;
  -- sponsors (names on events.sponsors only) and tags
  select coalesce(array_agg(distinct n), '{}') into names from unnest(public.he_names(p_event->'sponsors')) n
   where e ? 'sponsors' and not (public.norm_text(n) = any (select public.norm_text(x) from unnest(public.he_names(e->'sponsors')) x));
  if cardinality(names) > 0 then add := add || jsonb_build_object('field', 'sponsors', 'add', to_jsonb(names)); end if;
  foreach f in array array['genre_tags', 'ig_tags'] loop
    select coalesce(array_agg(distinct t), '{}') into tags
      from jsonb_array_elements_text(case when jsonb_typeof(p_event->f) = 'array' then p_event->f else '[]' end) t
     where e ? f and btrim(t) <> '' and not (lower(btrim(t)) = any (select lower(x) from unnest(public.he_names(e->f)) x));
    if cardinality(tags) > 0 then add := add || jsonb_build_object('field', f, 'add', to_jsonb(tags)); end if;
  end loop;
  return jsonb_build_object('material', mat, 'additive', add);
end $$;
revoke all on function public.he_diff_event(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;

-- ───────────── 3. internal writers ─────────────
-- Dynamic update of whitelisted event columns from a json patch (types follow the table, like update_event).
create or replace function public.he_patch_event(p_event_id uuid, p_patch jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare sets text;
begin
  select string_agg(format('%1$I = r.%1$I', c.column_name), ', ') into sets
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'events' and p_patch ? c.column_name
     and c.column_name = any (public.he_editable_columns() || array['starts_at', 'ends_at', 'status_changed_at', 'flyer_url'])
     and c.column_name not in ('id', 'owner_id', 'removed_at', 'removed_by');
  if sets is null then return; end if;
  execute format('update public.events e set %s from jsonb_populate_record(null::public.events, $1) r where e.id = $2', sets) using p_patch, p_event_id;
end $$;
revoke all on function public.he_patch_event(uuid, jsonb) from public, anon, authenticated;

create or replace function public.he_set_source(p_event_id uuid, p_key text, p_src text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.events set field_sources = coalesce(field_sources, '{}') || jsonb_build_object(p_key, p_src) where id = p_event_id
$$;
revoke all on function public.he_set_source(uuid, text, text) from public, anon, authenticated;

-- Queue our own bucket objects (u/<user>/...) for the sweep. Legacy highenergy.app files are never queued.
create or replace function public.he_queue_cleanup(p_paths text[], p_reason text, p_event_id uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare p text; n int := 0;
begin
  foreach p in array coalesce(p_paths, '{}') loop
    continue when p is null or p !~ '^u/[0-9a-f-]{36}/[A-Za-z0-9._~%@+-]{1,200}$';
    insert into public.storage_cleanup (bucket, path, reason, event_id, queued_by) values ('flyers', p, p_reason, p_event_id, auth.uid())
    on conflict (bucket, path) where done_at is null do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.he_queue_cleanup(text[], text, uuid) from public, anon, authenticated;

create or replace function public.he_notify(p_user uuid, p_kind text, p_event_id uuid, p_media_id uuid, p_title text, p_body text default null) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.notifications (user_id, kind, event_id, media_id, title, body)
  select p_user, p_kind, p_event_id, p_media_id, p_title, p_body where p_user is not null and p_user is distinct from auth.uid()
$$;
revoke all on function public.he_notify(uuid, text, uuid, uuid, text, text) from public, anon, authenticated;

-- promo before / on the event day (Detroit), recap after; set once at insert, the owner can change it
create or replace function public.he_media_category(p_event_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when (now() at time zone 'America/Detroit')::date > public.he_event_day(e.event_date) then 'recap' else 'promo' end
    from public.events e where e.id = p_event_id
$$;
revoke all on function public.he_media_category(uuid) from public, anon, authenticated;

-- Link one flyer name to the event (same person resolution as publish_event), remembering which flyer said it.
create or replace function public.he_link_person(p_event_id uuid, p_name text, p_role text, p_type text, p_src uuid) returns uuid
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare pid uuid; mm jsonb; nm text := btrim(coalesce(p_name, '')); r text := lower(coalesce(nullif(p_role, ''), 'entertainer'));
begin
  if nm = '' or r not in ('entertainer', 'promoter', 'host', 'sponsor') then return null; end if;
  mm := public.match_person(nm, r, null);
  if mm->>'decision' = 'link' and (mm->>'score')::numeric >= 0.999 then pid := (mm->>'person_id')::uuid;
  else
    insert into public.people (name, roles, primary_type, name_source, type_source, verified, source)
    values (nm, array[r], public.person_type_from_flyer(p_type, r), 'flyer', 'flyer', false, 'flyer') returning id into pid;
  end if;
  insert into public.event_people (event_id, person_id, role, status, billing_order, raw_name, source_media_id)
  values (p_event_id, pid, r, 'confirmed', 1000 + (select count(*) from public.event_people where event_id = p_event_id), nm, p_src)
  on conflict (event_id, person_id, role) where event_id is not null do nothing;
  return pid;
end $$;
revoke all on function public.he_link_person(uuid, text, text, text, uuid) from public, anon, authenticated;

-- Apply the additive part of a diff. p_src = 'primary' or the promo media id.
create or replace function public.he_apply_additive(p_event_id uuid, p_diff jsonb, p_event jsonb, p_people jsonb, p_src text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare it jsonb; f text; n text; nm text; ty text; patch jsonb := '{}'; cnt int := 0; src_media uuid;
begin
  src_media := case when p_src ~ '^[0-9a-f-]{36}$' then p_src::uuid end;
  for it in select * from jsonb_array_elements(coalesce(p_diff->'additive', '[]')) loop
    f := it->>'field';
    if f in ('entertainer', 'host', 'promoter') then
      for n in select jsonb_array_elements_text(it->'add') loop
        select x->>'type' into ty from jsonb_array_elements(case when jsonb_typeof(p_people) = 'array' then p_people else '[]' end) x
         where public.normalize_person_name(x->>'name') = public.normalize_person_name(n) limit 1;
        perform public.he_link_person(p_event_id, n, f, ty, src_media);
        if f = 'entertainer' then perform public.he_list_edit(p_event_id, 'performers', n);
        elsif f = 'host' then perform public.he_list_edit(p_event_id, 'hosts', n);
        else update public.events set promoter = coalesce(promoter, n) where id = p_event_id; end if;
        perform public.he_set_source(p_event_id, f || ':' || public.normalize_person_name(n), p_src);
        cnt := cnt + 1;
      end loop;
    elsif f = 'sponsors' then
      for n in select jsonb_array_elements_text(it->'add') loop
        perform public.he_list_edit(p_event_id, 'sponsors', n, null, 'text');
        perform public.he_set_source(p_event_id, 'sponsors:' || public.norm_text(n), p_src); cnt := cnt + 1;
      end loop;
    elsif f in ('genre_tags', 'ig_tags') then
      for n in select jsonb_array_elements_text(it->'add') loop
        perform public.he_list_edit(p_event_id, f, n, null, 'tag');
        perform public.he_set_source(p_event_id, f || ':' || lower(n), p_src); cnt := cnt + 1;
      end loop;
    else
      patch := patch || jsonb_build_object(f, it->'after');
      if f in ('start_time', 'end_time') then patch := patch || jsonb_strip_nulls(jsonb_build_object('starts_at', p_event->'starts_at', 'ends_at', p_event->'ends_at')); end if;
      perform public.he_set_source(p_event_id, f, p_src); cnt := cnt + 1;
    end if;
  end loop;
  perform public.he_patch_event(p_event_id, patch);
  return cnt;
end $$;
revoke all on function public.he_apply_additive(uuid, jsonb, jsonb, jsonb, text) from public, anon, authenticated;

-- Apply the material part (owner chose "Replace main flyer (update details)" or approved it on a pending item).
create or replace function public.he_apply_material(p_event_id uuid, p_diff jsonb, p_event jsonb, p_venue jsonb, p_src text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare it jsonb; f text; patch jsonb := '{}'; cnt int := 0;
begin
  for it in select * from jsonb_array_elements(coalesce(p_diff->'material', '[]')) loop
    f := it->>'field';
    if f = 'status' then patch := patch || jsonb_build_object('status', it->'after', 'status_changed_at', now());
    elsif f = 'event_date' then patch := patch || jsonb_build_object('event_date', p_event->'event_date');
    else patch := patch || jsonb_build_object(f, coalesce(p_event->f, it->'after')); end if;
    if f in ('event_date', 'start_time', 'end_time') then patch := patch || jsonb_strip_nulls(jsonb_build_object('starts_at', p_event->'starts_at', 'ends_at', p_event->'ends_at')); end if;
    if f in ('venue', 'venue_address') and nullif(p_venue->>'venue_id', '') is not null and exists (select 1 from public.venues where id = (p_venue->>'venue_id')::uuid) then
      patch := patch || jsonb_build_object('venue_id', p_venue->>'venue_id');
    end if;
    perform public.he_set_source(p_event_id, f, p_src); cnt := cnt + 1;
  end loop;
  perform public.he_patch_event(p_event_id, patch);
  return cnt;
end $$;
revoke all on function public.he_apply_material(uuid, jsonb, jsonb, jsonb, text) from public, anon, authenticated;

-- New primary flyer file (old one queued for the sweep; it's deleted only if nothing else references it)
create or replace function public.he_replace_primary_file(p_event_id uuid, p_event jsonb, p_fp jsonb, p_extracted jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare old text[];
begin
  select flyer_storage_paths into old from public.events where id = p_event_id;
  update public.events set flyer_url = p_event->>'flyer_url', flyer_hash = null, flyer_phash = null, flyer_width = null, flyer_height = null,
         flyer_bytes = null, flyer_mime = null, flyer_fp_verified = false, flyer_storage_paths = '{}', primary_extracted = p_extracted
   where id = p_event_id;
  perform public.he_apply_flyer_media(p_event_id, coalesce(p_fp, '{}'::jsonb) || jsonb_build_object('flyer_media_type', coalesce(p_fp->>'flyer_media_type', 'image')));
  perform public.he_store_primary_fp(p_event_id, p_fp);
  perform public.he_queue_cleanup(old, 'primary flyer replaced', p_event_id);
end $$;
revoke all on function public.he_replace_primary_file(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;

-- A promo flyer row. Status approved (trusted) or pending (owner reviews it with the diff).
create or replace function public.he_insert_promo(p_event_id uuid, p_event jsonb, p_fp jsonb, p_extracted jsonb, p_diff jsonb, p_status text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare mid uuid; fp jsonb := case when public.he_fp_verified(p_fp) then public.he_fp_clean(p_fp) end; uid text := coalesce(auth.uid()::text, '');
        mtype text := coalesce(p_fp->>'flyer_media_type', 'image'); paths text[];
begin
  select coalesce(array_agg(x), '{}') into paths
    from jsonb_array_elements_text(case when jsonb_typeof(p_fp->'storage_paths') = 'array' then p_fp->'storage_paths' else '[]' end) x
   where uid <> '' and x ~ ('^u/' || uid || '/[A-Za-z0-9._~%@+-]{1,200}$');
  if fp is not null and (p_fp->>'url') is distinct from coalesce(nullif(p_fp->>'flyer_media_url', ''), p_event->>'flyer_url') then fp := null; end if;
  insert into public.event_media (event_id, media_type, url, poster_url, category, status, sort_order, is_flyer, source, extracted, diff,
                                  uploaded_by, sha256, phash, width, height, bytes, mime, fp_version, fp_verified, storage_paths, undo_until)
  values (p_event_id, case when mtype = 'video' then 'video' else 'image' end,
          coalesce(nullif(p_fp->>'flyer_media_url', ''), p_event->>'flyer_url'), case when mtype in ('video', 'gif') then p_event->>'flyer_url' end,
          public.he_media_category(p_event_id), p_status,
          coalesce((select max(sort_order) + 1 from public.event_media where event_id = p_event_id), 1), true, 'upload', p_extracted, p_diff,
          auth.uid(), fp->>'sha256', fp->>'phash', (fp->>'width')::int, (fp->>'height')::int, (fp->>'bytes')::bigint, fp->>'mime',
          (fp->>'v')::int, fp is not null, paths, case when p_status = 'approved' then now() + interval '24 hours' end)
  returning id into mid;
  return mid;
end $$;
revoke all on function public.he_insert_promo(uuid, jsonb, jsonb, jsonb, jsonb, text) from public, anon, authenticated;

-- ───────────── 4. finding the event a flyer belongs to ─────────────
-- -> {kind: exact|picture|content|none, event_id, day_gap, flyer: {kind, media_id, distance, width, height, bytes}}
create or replace function public.he_find_candidate(p_event jsonb, p_people jsonb, p_venue jsonb, p_fp jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare day date := public.he_json_day(p_event); win int := public.he_dedup_value('date_window_days', 1)::int;
        thr int := public.he_dedup_value('dhash_threshold', 10)::int; r record;
        sha text := p_fp->>'sha256'; ph text := p_fp->>'phash';
        vname text := public.normalize_name(p_event->>'venue'); vid text := nullif(p_venue->>'venue_id', '');
        tnorm text := public.norm_text(p_event->>'title');
        names text[];
begin
  if day is null then return jsonb_build_object('kind', 'none'); end if;
  -- 1. the exact file (any of the event's flyers), same day or within the window
  if sha is not null then
    select e.id, abs(public.he_event_day(e.event_date) - day) gap, f.kind fk, f.media_id into r
      from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and public.he_event_day(e.event_date) between day - win and day + win and f.sha256 = sha
     order by abs(public.he_event_day(e.event_date) - day), (f.kind = 'primary') desc limit 1;
    if found then return jsonb_build_object('kind', 'exact', 'event_id', r.id, 'day_gap', r.gap, 'flyer', jsonb_build_object('kind', r.fk, 'media_id', r.media_id, 'distance', 0)); end if;
  end if;
  -- 2. the same picture (dHash within the threshold) of any of the event's flyers
  if ph is not null then
    select e.id, abs(public.he_event_day(e.event_date) - day) gap, f.kind fk, f.media_id, public.he_hamming(f.phash, ph) d, f.width, f.height, f.bytes into r
      from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and public.he_event_day(e.event_date) between day - win and day + win
       and public.he_hamming(f.phash, ph) <= thr
     order by public.he_hamming(f.phash, ph), abs(public.he_event_day(e.event_date) - day) limit 1;
    if found then return jsonb_build_object('kind', 'picture', 'event_id', r.id, 'day_gap', r.gap,
      'flyer', jsonb_build_object('kind', r.fk, 'media_id', r.media_id, 'distance', r.d, 'width', r.width, 'height', r.height, 'bytes', r.bytes)); end if;
  end if;
  -- 3. the same event on a different flyer: same day, same venue, and the same title or a shared name
  select coalesce(array_agg(public.normalize_person_name(x->>'name')), '{}') into names
    from jsonb_array_elements(case when jsonb_typeof(p_people) = 'array' then p_people else '[]' end) x where nullif(btrim(x->>'name'), '') is not null;
  select e.id into r
    from public.events e
   where e.removed_at is null and public.he_event_day(e.event_date) = day
     and ((vid is not null and e.venue_id::text = vid) or (vname is not null and public.normalize_name(e.venue) = vname))
     and ((tnorm is not null and public.norm_text(e.title) = tnorm)
          or exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id
                      where ep.event_id = e.id and public.normalize_person_name(p.name) = any (names))
          or exists (select 1 from unnest(public.he_names(to_jsonb(e) -> 'performers') || public.he_names(to_jsonb(e) -> 'hosts')) n where public.normalize_person_name(n) = any (names)))
   order by (public.norm_text(e.title) = tnorm) desc nulls last, e.created_at limit 1;
  if found then return jsonb_build_object('kind', 'content', 'event_id', r.id, 'day_gap', 0); end if;
  return jsonb_build_object('kind', 'none');
end $$;
revoke all on function public.he_find_candidate(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.he_log_match(p_fp jsonb, p_event_id uuid, p_cand jsonb, p_action text, p_detail jsonb default null) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.flyer_match_log (user_id, sha256, phash, event_id, candidate_event_id, distance, score, action, detail)
  values (auth.uid(), p_fp->>'sha256', p_fp->>'phash', p_event_id, nullif(p_cand->>'event_id', '')::uuid,
          (p_cand->'flyer'->>'distance')::int, case when p_cand->'flyer' ? 'distance' then greatest(0, round(100 * (1 - (p_cand->'flyer'->>'distance')::int / 32.0)))::int end,
          p_action, p_detail)
$$;
revoke all on function public.he_log_match(jsonb, uuid, jsonb, text, jsonb) from public, anon, authenticated;

create or replace function public.he_event_brief(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('event_id', e.id, 'title', e.title, 'event_date', public.he_event_day(e.event_date), 'venue', e.venue,
                            'flyer_url', e.flyer_url, 'mine', e.owner_id = auth.uid(), 'can_manage', public.he_can_manage(e.id))
    from public.events e where e.id = p_event_id
$$;
revoke all on function public.he_event_brief(uuid) from public, anon, authenticated;

-- ───────────── 5. submit_flyer: attach-or-create ─────────────
-- p_choice (the user's answer to an "ask"): {action: replace_primary | replace_flyer | add_promo | new_event, event_id, media_id?}
-- -> {action, event_id?, media_id?, diff?, options?, preselect?, flyer?, event?, message}
--   created | duplicate | nothing_new | added_promo (undo) | pending | ask (kind: material | higher_quality | updated_version | near_date)
--   | replaced | replaced_flyer
create or replace function public.submit_flyer(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb,
  p_fp jsonb default null, p_extracted jsonb default null, p_choice jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid; fp jsonb; cand jsonb; eid uuid; diff jsonb; manage boolean; trusted boolean; mid uuid; v jsonb; act text;
        has_mat boolean; has_add boolean; fl jsonb; bigger boolean; brief jsonb; day date;
begin
  uid := public.he_require_user();
  if p_event is null or jsonb_typeof(p_event) <> 'object' then raise exception 'submit_flyer: p_event must be an object'; end if;
  -- trust only a server-signed fingerprint of the file being posted
  fp := case when public.he_fp_verified(p_fp) and (p_fp->>'url') is not distinct from coalesce(nullif(p_fp->>'flyer_media_url', ''), p_event->>'flyer_url')
             then public.he_fp_clean(p_fp) end;
  day := public.he_json_day(p_event);
  -- serialise uploads of the same file and of the same day (stops two people creating the same event at once)
  if fp is not null then perform pg_advisory_xact_lock(hashtext('he_flyer_sha:' || (fp->>'sha256'))); end if;
  if day is not null then perform pg_advisory_xact_lock(hashtext('he_flyer_day:' || day::text)); end if;

  begin
    act := coalesce(p_choice->>'action', '');
    if act <> '' and act <> 'new_event' then
      eid := nullif(p_choice->>'event_id', '')::uuid;
      if eid is null or not exists (select 1 from public.events where id = eid and removed_at is null) then raise exception 'That event no longer exists'; end if;
    end if;
    manage := eid is not null and public.he_can_manage(eid);
    trusted := eid is not null and public.he_is_trusted(eid);

    if act in ('replace_primary', 'replace_flyer') then
      if not manage then raise exception 'Only the event''s owner can replace its flyer' using errcode = '42501'; end if;
      diff := public.he_diff_event(eid, p_event, p_people, p_venue, p_extracted);
      mid := nullif(p_choice->>'media_id', '')::uuid;
      if act = 'replace_flyer' and mid is not null then
        -- a promo flyer gets the new file (quality upgrade / updated version); its details merge into the event
        perform public.he_queue_cleanup((select storage_paths from public.event_media where id = mid and event_id = eid), 'promo flyer replaced', eid);
        update public.event_media m set url = coalesce(nullif(p_fp->>'flyer_media_url', ''), p_event->>'flyer_url'),
               poster_url = case when coalesce(p_fp->>'flyer_media_type', 'image') in ('video', 'gif') then p_event->>'flyer_url' end,
               sha256 = fp->>'sha256', phash = fp->>'phash', width = (fp->>'width')::int, height = (fp->>'height')::int, bytes = (fp->>'bytes')::bigint,
               mime = fp->>'mime', fp_verified = fp is not null, extracted = coalesce(p_extracted, m.extracted),
               storage_paths = coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p_fp->'storage_paths') = 'array' then p_fp->'storage_paths' else '[]' end) x
                                          where x ~ ('^u/' || uid::text || '/')), '{}')
         where m.id = mid and m.event_id = eid;
        perform public.he_apply_additive(eid, diff, p_event, p_people, mid::text);
        perform public.he_apply_material(eid, diff, p_event, p_venue, mid::text);
        perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'replaced_flyer');
        return jsonb_build_object('action', 'replaced_flyer', 'event_id', eid, 'media_id', mid, 'diff', diff, 'message', 'Flyer replaced.');
      end if;
      perform public.he_replace_primary_file(eid, p_event, p_fp, p_extracted);
      perform public.he_apply_material(eid, diff, p_event, p_venue, 'primary');
      perform public.he_apply_additive(eid, diff, p_event, p_people, 'primary');
      perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'replaced');
      return jsonb_build_object('action', 'replaced', 'event_id', eid, 'diff', diff, 'message', 'Main flyer replaced and details updated.');
    end if;

    if act = 'add_promo' then
      diff := public.he_diff_event(eid, p_event, p_people, p_venue, p_extracted);
      if trusted then
        mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'approved');
        perform public.he_apply_additive(eid, diff, p_event, p_people, mid::text);
        perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'added_promo');
        return jsonb_build_object('action', 'added_promo', 'event_id', eid, 'media_id', mid, 'diff', diff, 'undo', true, 'message', 'Added to the promo flyers.');
      end if;
      mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'pending');
      perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'New flyer waiting for your OK', p_event->>'title');
      perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'pending');
      return jsonb_build_object('action', 'pending', 'event_id', eid, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
    end if;

    if act = '' then
      cand := public.he_find_candidate(p_event, p_people, p_venue, fp);
      if cand->>'kind' <> 'none' then
        eid := (cand->>'event_id')::uuid;
        manage := public.he_can_manage(eid); trusted := public.he_is_trusted(eid);
        brief := public.he_event_brief(eid);
        diff := public.he_diff_event(eid, p_event, p_people, p_venue, p_extracted);
        has_mat := jsonb_array_length(diff->'material') > 0; has_add := jsonb_array_length(diff->'additive') > 0;
        fl := cand->'flyer';

        if cand->>'kind' = 'exact' and (cand->>'day_gap')::int = 0 then
          perform public.he_log_match(fp, eid, cand, 'duplicate');
          return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', brief, 'flyer', fl, 'diff', diff,
            'options', case when manage then '["open","reread","replace_primary"]'::jsonb else '["open"]'::jsonb end,
            'message', 'Already posted. Nothing was added.');
        end if;
        if (cand->>'day_gap')::int > 0 then
          -- same file / picture a day off: probably a date fix or the next night. Ask; a new event is a click away.
          perform public.he_log_match(fp, eid, cand, 'ask_near_date');
          return jsonb_build_object('action', 'ask', 'kind', 'near_date', 'event_id', eid, 'event', brief, 'flyer', fl, 'diff', diff,
            'options', case when manage then '["replace_primary","add_promo","new_event","cancel"]'::jsonb else '["add_promo","new_event","cancel"]'::jsonb end,
            'preselect', 'new_event', 'message', 'This looks like the flyer of an event the day before or after.');
        end if;
        if cand->>'kind' = 'picture' then
          -- a version of one of the event's flyers
          -- more pixels (by 10%+), or the same pixels in a much bigger (less compressed) file
          bigger := coalesce((fp->>'width')::bigint * (fp->>'height')::bigint > coalesce((fl->>'width')::bigint * (fl->>'height')::bigint, 0) * 1.1, false)
                    or (coalesce((fp->>'width')::bigint * (fp->>'height')::bigint, 0) = coalesce((fl->>'width')::bigint * (fl->>'height')::bigint, -1)
                        and coalesce((fp->>'bytes')::bigint > coalesce((fl->>'bytes')::bigint, 0) * 1.25, false));
          if has_mat or has_add then
            if not manage then
              mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff || jsonb_build_object('replaces', fl), 'pending');
              perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'Updated flyer waiting for your OK', p_event->>'title');
              perform public.he_log_match(fp, eid, cand, 'pending_version');
              return jsonb_build_object('action', 'pending', 'event_id', eid, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
            end if;
            perform public.he_log_match(fp, eid, cand, 'ask_version');
            return jsonb_build_object('action', 'ask', 'kind', 'updated_version', 'event_id', eid, 'event', brief, 'flyer', fl, 'diff', diff,
              'options', '["replace_flyer","add_promo","cancel"]'::jsonb, 'preselect', 'replace_flyer',
              'message', 'An updated version of a flyer on this event.');
          end if;
          if bigger then
            if not manage then
              perform public.he_log_match(fp, eid, cand, 'duplicate_quality_non_owner');
              return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', brief, 'flyer', fl, 'quality', 'higher', 'options', '["open"]'::jsonb,
                'message', 'Already posted (your copy is sharper; the owner can swap it in).');
            end if;
            perform public.he_log_match(fp, eid, cand, 'ask_quality');
            return jsonb_build_object('action', 'ask', 'kind', 'higher_quality', 'event_id', eid, 'event', brief, 'flyer', fl, 'quality', 'higher',
              'options', '["replace_flyer","cancel"]'::jsonb, 'preselect', 'replace_flyer', 'message', 'This looks like a higher-quality version. Replace?');
          end if;
          perform public.he_log_match(fp, eid, cand, 'duplicate_picture');
          return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', brief, 'flyer', fl, 'quality', 'same_or_lower',
            'options', case when manage then '["open","replace_flyer"]'::jsonb else '["open"]'::jsonb end, 'message', 'Already posted. Nothing was added.');
        end if;
        -- content match: a different flyer of the same event
        if not has_mat and not has_add then
          perform public.he_log_match(fp, eid, cand, 'nothing_new');
          return jsonb_build_object('action', 'nothing_new', 'event_id', eid, 'event', brief, 'diff', diff,
            'options', '["open","add_promo"]'::jsonb, 'message', 'This event already has everything on this flyer. Nothing was added.');
        end if;
        if not has_mat then
          if trusted then
            mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'approved');
            perform public.he_apply_additive(eid, diff, p_event, p_people, mid::text);
            if not manage then perform public.he_notify((select owner_id from public.events where id = eid), 'media_added', eid, mid, 'A flyer was added to your event', p_event->>'title'); end if;
            perform public.he_log_match(fp, eid, cand, 'added_promo');
            return jsonb_build_object('action', 'added_promo', 'event_id', eid, 'event', brief, 'media_id', mid, 'diff', diff, 'undo', true,
              'message', 'Added to the promo flyers and merged the new details.');
          end if;
          mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'pending');
          perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'New flyer waiting for your OK', p_event->>'title');
          perform public.he_log_match(fp, eid, cand, 'pending');
          return jsonb_build_object('action', 'pending', 'event_id', eid, 'event', brief, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
        end if;
        -- material change
        if manage then
          perform public.he_log_match(fp, eid, cand, 'ask_material');
          return jsonb_build_object('action', 'ask', 'kind', 'material', 'event_id', eid, 'event', brief, 'diff', diff,
            'options', '["replace_primary","add_promo","cancel"]'::jsonb, 'preselect', 'replace_primary',
            'message', 'This flyer changes details of an event that''s already posted.');
        end if;
        mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'pending');
        perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'A flyer with changed details is waiting for your OK', p_event->>'title');
        perform public.he_log_match(fp, eid, cand, 'pending_material');
        return jsonb_build_object('action', 'pending', 'event_id', eid, 'event', brief, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
      end if;
    end if;

    -- new event
    v := public.publish_event(p_event, p_venue, p_people, p_corrections);
    eid := (v->>'event_id')::uuid;
    update public.events set owner_id = uid, primary_extracted = p_extracted where id = eid and owner_id is null;
    perform public.he_apply_flyer_media(eid, p_fp);
    perform public.he_store_primary_fp(eid, p_fp);
    perform public.he_log_match(fp, eid, coalesce(cand, '{}'::jsonb), 'created');
    return v || jsonb_build_object('action', 'created', 'event_id', eid, 'message', 'Posted.');
  exception when unique_violation then
    -- lost a race (or the same file is already on that day / that event): report the existing one, post nothing
    select e.id into eid from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and f.sha256 = fp->>'sha256' and (day is null or public.he_event_day(e.event_date) = day) limit 1;
    return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', case when eid is not null then public.he_event_brief(eid) end,
                              'options', '["open"]'::jsonb, 'message', 'Already posted. Nothing was added.');
  end;
end $$;
revoke all on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated, service_role;

-- ───────────── 6. promo flyers: remove (and undo), review, reorder, category ─────────────
-- p_extracted / event_media.extracted = {event: <the event json as submitted>, people: [...], venue: {...}, ai: <raw analysis>}
-- Removes a promo flyer and the details only it contributed (names, tags, filled-in fields). A detail another flyer
-- also has is re-attributed to that flyer instead. Material changes it made revert to the value before it.
create or replace function public.he_remove_media_info(p_event_id uuid, p_media_id uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare k text; src text := p_media_id::text; other uuid; fld text; val text; n int := 0; it jsonb; d jsonb;
begin
  select diff into d from public.event_media where id = p_media_id;
  for k in select key from jsonb_each_text((select field_sources from public.events where id = p_event_id)) where value = src loop
    fld := split_part(k, ':', 1); val := nullif(substr(k, length(fld) + 2), '');
    -- another approved flyer (or the primary) that has the same detail keeps it
    select m.id into other from public.event_media m
     where m.event_id = p_event_id and m.id <> p_media_id and m.status = 'approved' and m.is_flyer and m.extracted is not null
       and case when fld in ('entertainer', 'host', 'promoter') then exists (select 1 from jsonb_array_elements(coalesce(m.extracted->'people', '[]')) x where public.normalize_person_name(x->>'name') = val)
                when fld in ('genre_tags', 'ig_tags') then exists (select 1 from jsonb_array_elements_text(coalesce(m.extracted->'event'->fld, '[]')) x where lower(x) = val)
                when fld = 'sponsors' then exists (select 1 from unnest(public.he_names(m.extracted->'event'->'sponsors')) x where public.norm_text(x) = val)
                else nullif(m.extracted->'event'->>fld, '') is not null end
     order by m.sort_order limit 1;
    if other is not null then
      perform public.he_set_source(p_event_id, k, other::text);
      update public.event_people set source_media_id = other where event_id = p_event_id and source_media_id = p_media_id
         and role = fld and public.normalize_person_name(raw_name) = val;
      continue;
    end if;
    if fld in ('entertainer', 'host', 'promoter') then
      delete from public.event_people where event_id = p_event_id and source_media_id = p_media_id and role = fld and public.normalize_person_name(raw_name) = val;
      if fld = 'entertainer' then perform public.he_list_edit(p_event_id, 'performers', null, val);
      elsif fld = 'host' then perform public.he_list_edit(p_event_id, 'hosts', null, val);
      else update public.events set promoter = null where id = p_event_id and public.normalize_person_name(promoter) = val; end if;
    elsif fld = 'sponsors' then perform public.he_list_edit(p_event_id, 'sponsors', null, val, 'text');
    elsif fld in ('genre_tags', 'ig_tags') then perform public.he_list_edit(p_event_id, fld, null, val, 'tag');
    else
      -- a field it filled in or changed: back to the value before it (null for fill-ins)
      select x into it from jsonb_array_elements(coalesce(d->'material', '[]') || coalesce(d->'additive', '[]')) x where x->>'field' = fld limit 1;
      perform public.he_patch_event(p_event_id, jsonb_build_object(fld, it->'before'));
    end if;
    update public.events set field_sources = field_sources - k where id = p_event_id;
    n := n + 1;
  end loop;
  delete from public.event_people where event_id = p_event_id and source_media_id = p_media_id; -- anything left from it
  return n;
end $$;
revoke all on function public.he_remove_media_info(uuid, uuid) from public, anon, authenticated;

-- Owner / admin: remove a promo flyer. Its uploader may also take back (undo) their own within 24 h or while pending.
create or replace function public.remove_event_media(p_media_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; n int;
begin
  perform public.he_require_actor();
  select * into m from public.event_media where id = p_media_id;
  if not found or m.status = 'rejected' then raise exception 'That flyer is already gone'; end if;
  if not (public.he_can_manage(m.event_id)
          or (m.uploaded_by = auth.uid() and (m.status = 'pending' or coalesce(m.undo_until, '-infinity') > now()))) then
    raise exception 'Only the event''s owner can remove this' using errcode = '42501';
  end if;
  n := case when m.status = 'approved' then public.he_remove_media_info(m.event_id, p_media_id) else 0 end;
  update public.event_media set status = 'rejected', rejected_reason = 'removed', reviewed_by = auth.uid(), reviewed_at = now() where id = p_media_id;
  perform public.he_queue_cleanup(m.storage_paths, 'promo flyer removed', m.event_id);
  return jsonb_build_object('removed', true, 'details_removed', n);
end $$;
revoke all on function public.remove_event_media(uuid) from public, anon;
grant execute on function public.remove_event_media(uuid) to authenticated, service_role;

-- Owner / admin: approve (optionally applying its material changes, shown as the diff) or reject a pending item.
create or replace function public.review_event_media(p_media_id uuid, p_approve boolean, p_apply_changes boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; d jsonb; ev jsonb; ppl jsonb;
begin
  perform public.he_require_actor();
  select * into m from public.event_media where id = p_media_id;
  if not found or m.status <> 'pending' then raise exception 'Nothing to review'; end if;
  if not public.he_can_manage(m.event_id) then raise exception 'Only the event''s owner can review this' using errcode = '42501'; end if;
  if not p_approve then
    update public.event_media set status = 'rejected', rejected_reason = 'declined', reviewed_by = auth.uid(), reviewed_at = now() where id = p_media_id;
    perform public.he_queue_cleanup(m.storage_paths, 'pending flyer declined', m.event_id);
    perform public.he_notify(m.uploaded_by, 'media_declined', m.event_id, p_media_id, 'Your flyer wasn''t added');
    return jsonb_build_object('status', 'rejected');
  end if;
  -- recompute against the event as it is now (it may have changed since the upload)
  ev := coalesce(m.extracted->'event', m.extracted, '{}'::jsonb);
  ppl := coalesce(m.extracted->'people', '[]'::jsonb);
  d := public.he_diff_event(m.event_id, ev, ppl, m.extracted->'venue', m.extracted);
  update public.event_media set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), diff = d where id = p_media_id;
  perform public.he_apply_additive(m.event_id, d, ev, ppl, p_media_id::text);
  if p_apply_changes then perform public.he_apply_material(m.event_id, d, ev, m.extracted->'venue', p_media_id::text); end if;
  perform public.he_notify(m.uploaded_by, 'media_approved', m.event_id, p_media_id, 'Your flyer was added');
  return jsonb_build_object('status', 'approved', 'diff', d, 'applied_changes', p_apply_changes);
end $$;
revoke all on function public.review_event_media(uuid, boolean, boolean) from public, anon;
grant execute on function public.review_event_media(uuid, boolean, boolean) to authenticated, service_role;

create or replace function public.reorder_event_media(p_event_id uuid, p_media_ids uuid[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can reorder its flyers' using errcode = '42501'; end if;
  update public.event_media m set sort_order = o.ord from unnest(p_media_ids) with ordinality o(id, ord)
   where m.id = o.id and m.event_id = p_event_id;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.reorder_event_media(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_event_media(uuid, uuid[]) to authenticated, service_role;

create or replace function public.set_event_media_category(p_media_id uuid, p_category text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e uuid;
begin
  perform public.he_require_actor();
  if p_category not in ('promo', 'recap', 'live') then raise exception 'category must be promo, recap or live'; end if;
  select event_id into e from public.event_media where id = p_media_id;
  if e is null or not public.he_can_manage(e) then raise exception 'Only the event''s owner can change this' using errcode = '42501'; end if;
  update public.event_media set category = p_category where id = p_media_id;
end $$;
revoke all on function public.set_event_media_category(uuid, text) from public, anon;
grant execute on function public.set_event_media_category(uuid, text) to authenticated, service_role;

-- Pending items the caller can review: their events' (or, for admins with p_all, everyone's: the global queue).
create or replace function public.list_pending_media(p_event_id uuid default null, p_all boolean default false)
returns table (media_id uuid, event_id uuid, event_title text, event_day date, url text, poster_url text, media_type text,
               uploaded_by uuid, created_at timestamptz, diff jsonb, replaces jsonb)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_actor();
  return query
    select m.id, m.event_id, e.title, public.he_event_day(e.event_date), m.url, m.poster_url, m.media_type, m.uploaded_by, m.created_at,
           m.diff - 'replaces', m.diff->'replaces'
      from public.event_media m join public.events e on e.id = m.event_id
     where m.status = 'pending' and e.removed_at is null
       and (p_event_id is null or m.event_id = p_event_id)
       and (e.owner_id = auth.uid() or (p_all and public.he_session_is_admin()) or (p_event_id is not null and public.he_can_manage(p_event_id)))
     order by m.created_at;
end $$;
revoke all on function public.list_pending_media(uuid, boolean) from public, anon;
grant execute on function public.list_pending_media(uuid, boolean) to authenticated, service_role;

-- "Re-read this flyer": the app re-analyses the current main flyer and sends the result. Preview (p_apply false) returns
-- the diff; apply (owner) writes it, like a replace with the same file. Replaces the old "delete and post again".
create or replace function public.reread_flyer(p_event_id uuid, p_event jsonb, p_people jsonb default '[]'::jsonb, p_extracted jsonb default null,
                                               p_apply boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d jsonb;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can re-read its flyer' using errcode = '42501'; end if;
  d := public.he_diff_event(p_event_id, p_event, p_people, null, p_extracted);
  if p_apply then
    perform public.he_apply_material(p_event_id, d, p_event, null, 'primary');
    perform public.he_apply_additive(p_event_id, d, p_event, p_people, 'primary');
    update public.events set primary_extracted = coalesce(p_extracted, primary_extracted) where id = p_event_id;
  end if;
  return jsonb_build_object('diff', d, 'applied', p_apply);
end $$;
revoke all on function public.reread_flyer(uuid, jsonb, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.reread_flyer(uuid, jsonb, jsonb, jsonb, boolean) to authenticated, service_role;

-- Event sheet: primary flyer + promo rollout (sort order = upload order, or the owner's order) + other media.
drop function if exists public.list_event_media(uuid);
create function public.list_event_media(p_event_id uuid)
returns table (id uuid, media_type text, category text, url text, poster_url text, thumbnail_url text, caption text, title text,
               sort_order integer, duration integer, gated boolean, is_flyer boolean, width integer, height integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- approved media only, urls for everyone (videos are public by decision 2026-12-05); pending / rejected never leave here
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then return; end if;
  return query
    select m.id, m.media_type, m.category,
           m.url,
           m.poster_url, m.thumbnail_url, m.caption, m.title, m.sort_order, m.duration,
           public.he_media_gated(m.media_type, m.category) and not m.is_flyer, m.is_flyer, m.width, m.height, m.created_at
      from public.event_media m
     where m.event_id = p_event_id and m.status = 'approved'
     order by m.is_flyer desc, m.sort_order, m.created_at;
end $$;
revoke all on function public.list_event_media(uuid) from public;
grant execute on function public.list_event_media(uuid) to anon, authenticated, service_role;

-- ───────────── 7. storage sweep (service role only; api/storage-sweep.js) ─────────────
-- Is a bucket object still used anywhere? (events flyer / media / paths, event_media url / poster / paths)
create or replace function public.he_storage_referenced(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.events e where e.flyer_url like '%/flyers/' || p_path or e.flyer_media_url like '%/flyers/' || p_path
                                                  or p_path = any (e.flyer_storage_paths))
      or exists (select 1 from public.event_media m where m.status <> 'rejected'
                   and (m.url like '%/flyers/' || p_path or m.poster_url like '%/flyers/' || p_path or p_path = any (m.storage_paths)))
$$;
revoke all on function public.he_storage_referenced(text) from public, anon, authenticated;

-- -> due, unreferenced paths (referenced ones are closed with kept_reason)
create or replace function public.storage_cleanup_due(p_limit integer default 100)
returns table (id bigint, bucket text, path text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  update public.storage_cleanup c set done_at = now(), kept_reason = 'still referenced'
   where c.done_at is null and c.not_before <= now() and public.he_storage_referenced(c.path);
  return query
    update public.storage_cleanup c set attempts = c.attempts + 1
     where c.id in (select c2.id from public.storage_cleanup c2 where c2.done_at is null and c2.not_before <= now() and c2.attempts < 5
                     order by c2.id limit greatest(1, least(p_limit, 500)))
    returning c.id, c.bucket, c.path;
end $$;
revoke all on function public.storage_cleanup_due(integer) from public, anon, authenticated;
grant execute on function public.storage_cleanup_due(integer) to service_role;

create or replace function public.storage_cleanup_done(p_ids bigint[], p_error text default null) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  if p_error is null then update public.storage_cleanup set done_at = now() where id = any (p_ids) and done_at is null;
  else update public.storage_cleanup set last_error = left(p_error, 500) where id = any (p_ids); end if;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.storage_cleanup_done(bigint[], text) from public, anon, authenticated;
grant execute on function public.storage_cleanup_done(bigint[], text) to service_role;

-- The app gives back files it uploaded but didn't use (duplicate, nothing new, cancelled): queued, the sweep deletes
-- them after 24 h if nothing references them. Only the caller's own u/<user id>/ files.
create or replace function public.discard_uploads(p_paths text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid text := public.he_require_user()::text;
begin
  return public.he_queue_cleanup(array(select p from unnest(coalesce(p_paths, '{}')) p where p like 'u/' || uid || '/%'), 'unused upload', null);
end $$;
revoke all on function public.discard_uploads(text[]) from public, anon;
grant execute on function public.discard_uploads(text[]) to authenticated, service_role;
