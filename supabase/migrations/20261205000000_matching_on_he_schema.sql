-- Matching + publishing on the he-migration schema (people / venues / event_people / flyer_corrections).
-- Ports match_entities(), match_venue(), match_person() and publish_event() from the retired matching design
-- (archived in supabase/archive/) onto Code Guardian's tables. DRAFT: NOT applied anywhere. Idempotent.
--
-- Run order (see docs/people-venues-migration/PLAN.md):
--   he people/venues schema (20261203090000) -> he seed parts -> 20261203000000 events columns -> legacy staging + 15 -> 16 -> 17 -> 25 -> THIS FILE
-- It is purely additive: it adds helper functions, a few helper columns (normalized_aliases, alias_search, city_normalized,
-- normalized_address, source), two triggers that keep them filled, trigram/GIN indexes, and the four functions.
-- It never changes an existing people/venues value (normalized_name, street_number, street_normalized, ig_handle stay as seeded).
--
-- Behaviour (unchanged from the original design):
--   venues : address first (street number + street + city -> link; same number + street name with a different suffix/direction -> link;
--            then place_id; then name>=0.6 + address within ~150 m or same street +-2),
--            a usable address with no match -> 'new' (confirm=true when a same-named venue exists elsewhere), no address -> name+city only if exactly one strong match
--   people : instagram / exact name / exact alias or similarity >= 0.85 -> link; 0.60..0.85 -> link only if ONE candidate with a compatible role, else 'choose'; < 0.60 -> new
--   publish: ONE transaction (any error rolls back the venue, people, event, event_people and corrections together)

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;   -- no-op when pg_trgm is already installed (the he schema installs it)
set search_path = public, extensions;

-- ───────────────────────── preconditions (fail fast, change nothing) ─────────────────────────
do $$
declare t_ev text; t_ep text;
begin
  if to_regclass('public.people') is null or to_regclass('public.venues') is null or to_regclass('public.event_people') is null then
    raise exception 'run the he people/venues schema (20261203090000_he_people_venues_schema.sql) first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='people' and column_name='legacy_user_ids')
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='people' and column_name='ig_handle') then
    raise exception 'public.people does not have the he-migration shape (ig_handle / legacy_user_ids missing). Is the retired matching design installed instead?';
  end if;
  select format_type(a.atttypid, a.atttypmod) into t_ev from pg_attribute a where a.attrelid='public.events'::regclass and a.attname='id' and not a.attisdropped;
  select format_type(a.atttypid, a.atttypmod) into t_ep from pg_attribute a where a.attrelid='public.event_people'::regclass and a.attname='event_id' and not a.attisdropped;
  if t_ev is distinct from t_ep then
    raise exception 'events.id is % but event_people.event_id is %: they must match before publish_event can link people to new events', t_ev, t_ep;
  end if;
end $$;

-- ───────────────────────── normalization (mirrors transform.py so new rows compare equal to the seeded ones) ─────────────────────────
-- norm_text = transform.py norm_text: lower-case, accents stripped, "&" -> "and", every non-alphanumeric run -> one space.
create or replace function public.norm_text(p text)
returns text language sql immutable parallel safe as $$
  select nullif(btrim(regexp_replace(regexp_replace(
    replace(translate(lower(replace(coalesce(p, ''), '’', '''')), 'àáâãäåāçćčèéêëēėęìíîïīłñńòóôõöøōšśùúûüūýÿžźż', 'aaaaaaaccceeeeeeeiiiiilnnooooooossuuuuuyyzzz'), '&', ' and '),
    '[^a-z0-9]+', ' ', 'g'), '\s+', ' ', 'g')), '')
$$;

-- normalize_name = venue rule: norm_text, then a leading "the " is dropped (also used for cities).
create or replace function public.normalize_name(p text)
returns text language sql immutable parallel safe as $$
  select nullif(regexp_replace(public.norm_text(p), '^the\s+', ''), '')
$$;

-- normalize_person_name = transform.py person_norm: a leading DJ / VDJ / MC is dropped ("DJ Kay Slay" = "Kay Slay"), glued camel-case too ("DjUpTown").
create or replace function public.normalize_person_name(p text)
returns text language plpgsql immutable parallel safe as $$
declare s text; cand text;
begin
  if p is null then return null; end if;
  s := btrim(regexp_replace(p, '\s+', ' ', 'g'));
  cand := regexp_replace(s, '^(vdj|dj|mc)\M[\s.\-_]*', '', 'i');
  if cand = s then cand := regexp_replace(s, '^(VDJ|Vdj|DJ|Dj|MC|Mc)(?=[A-Z][a-z0-9])', ''); end if;
  return coalesce(public.norm_text(cand), public.norm_text(s));
end $$;

-- normalize_handle: '@Some_DJ', 'https://instagram.com/some_dj/?hl=en' -> 'some_dj'   (people.ig_handle is stored lower-case without '@')
create or replace function public.normalize_handle(p text)
returns text language sql immutable parallel safe as $$
  select nullif(regexp_replace(regexp_replace(regexp_replace(lower(btrim(coalesce(p,''))),
         '^(https?://)?(www\.)?(instagram\.com|instagr\.am)/', ''), '[/?#].*$', ''), '^@+', ''), '')
$$;

-- normalize_address: street line only (text before the first comma). Faithful port of transform.py parse_street, so a flyer address
-- normalizes exactly like the seeded venues.street_number + street_normalized:
--   unit/suite dropped; number = leading digits; a leading direction is kept ("W Vernon Highway" -> "w vernon hwy");
--   a trailing direction after a street suffix moves to the front ("Erie St. S" -> "s erie st"); only the LAST word is abbreviated as a suffix.
-- Returns "<number> <street_normalized>" (or just the street when it has no number).
create or replace function public.normalize_address(p text)
returns text language plpgsql immutable parallel safe as $$
declare
  s text; m text[]; num text; rest text;
  toks text[]; d text; d2 text; suf text; base text;
  dirs jsonb := '{"north":"n","n":"n","south":"s","s":"s","east":"e","e":"e","west":"w","w":"w","northeast":"ne","ne":"ne","northwest":"nw","nw":"nw","southeast":"se","se":"se","southwest":"sw","sw":"sw"}';
  sfx  jsonb := '{"street":"st","st":"st","str":"st","avenue":"ave","ave":"ave","av":"ave","road":"rd","rd":"rd","boulevard":"blvd","blvd":"blvd","highway":"hwy","hwy":"hwy","drive":"dr","dr":"dr","freeway":"fwy","fwy":"fwy","expressway":"expy","expy":"expy","lane":"ln","ln":"ln","court":"ct","ct":"ct","place":"pl","pl":"pl","parkway":"pkwy","pkwy":"pkwy","circle":"cir","cir":"cir","terrace":"ter","ter":"ter","trail":"trl","trl":"trl","square":"sq","sq":"sq"}';
  norm text;
begin
  if p is null then return null; end if;
  s := btrim(split_part(p, ',', 1));
  s := translate(s, 'àáâãäåāçćčèéêëēėęìíîïīłñńòóôõöøōšśùúûüūýÿžźż', 'aaaaaaaccceeeeeeeiiiiilnnooooooossuuuuuyyzzz');
  s := regexp_replace(s, '\s*(#\s*\w+|suite\M.*|ste\.?\s*\w+|apt\.?\s*\w+|unit\M.*|(floor|fl)\.?\s*\w+)\s*$', '', 'i');
  m := regexp_match(s, '^(\d+)(?=\s|$)\s*(.*)$');
  if m is not null then num := m[1]; rest := m[2]; else num := null; rest := s; end if;
  select coalesce(array_agg(t), '{}') into toks from unnest(regexp_split_to_array(btrim(regexp_replace(lower(rest), '[.,]', ' ', 'g')), '\s+')) t where t <> '';
  if cardinality(toks) > 1 and dirs ? toks[1] then d := dirs->>toks[1]; toks := toks[2:]; end if;
  if cardinality(toks) > 2 and dirs ? toks[cardinality(toks)] and sfx ? toks[cardinality(toks) - 1] then
    d2 := dirs->>toks[cardinality(toks)]; toks := toks[1:cardinality(toks) - 1]; d := coalesce(d, d2);
  end if;
  if cardinality(toks) > 1 and sfx ? toks[cardinality(toks)] then suf := sfx->>toks[cardinality(toks)]; toks := toks[1:cardinality(toks) - 1]; end if;
  base := array_to_string(toks, ' ');
  norm := nullif(btrim(concat_ws(' ', d, nullif(base, ''), suf)), '');
  if norm is null and num is null then return null; end if;
  return nullif(btrim(concat_ws(' ', num, norm)), '');
end $$;

-- parse_address: split "123 Main St, Atlanta, GA 30303" into street / city / state / postal_code (best effort).
create or replace function public.parse_address(p text)
returns table(street text, city text, state text, postal_code text)
language plpgsql immutable parallel safe as $$
declare
  segs text[];
  n int;
  last_seg text;
  m text[];
begin
  if p is null or btrim(p) = '' then return; end if;
  select array_agg(btrim(x)) into segs
    from unnest(string_to_array(p, ',')) x where btrim(x) <> '' and lower(btrim(x)) not in ('usa','us','united states');
  n := coalesce(array_length(segs, 1), 0);
  if n = 0 then return; end if;
  street := segs[1];
  if n >= 2 then
    last_seg := segs[n];
    m := regexp_match(last_seg, '^([A-Za-z]{2})(?:\s+(\d{5})(?:-\d{4})?)?$');
    if m is not null then
      state := upper(m[1]); postal_code := m[2];
      if n >= 3 then city := segs[n-1]; end if;
    elsif last_seg ~ '^\d{5}(-\d{4})?$' then
      postal_code := substr(last_seg, 1, 5);
      if n >= 3 then city := segs[n-1]; end if;
    else
      city := last_seg;
    end if;
  end if;
  return next;
end $$;

-- street_base: street name without a leading direction or the trailing suffix ("w vernon hwy" -> "vernon", "fenkell st" = "fenkell ave" -> "fenkell").
-- Used for the relaxed address tier, which mirrors how he-migration merged venues (same number + same street name + same city).
create or replace function public.street_base(p text)
returns text language plpgsql immutable parallel safe as $$
declare
  toks text[];
  dirs text[] := array['n','s','e','w','ne','nw','se','sw'];
  sfx  text[] := array['st','ave','rd','blvd','hwy','dr','fwy','expy','ln','ct','pl','pkwy','cir','ter','trl','sq'];
begin
  if p is null then return null; end if;
  toks := regexp_split_to_array(btrim(p), '\s+');
  if cardinality(toks) > 1 and toks[1] = any (dirs) then toks := toks[2:]; end if;
  if cardinality(toks) > 1 and toks[cardinality(toks)] = any (sfx) then toks := toks[1:cardinality(toks) - 1]; end if;
  return nullif(array_to_string(toks, ' '), '');
end $$;

-- person_type_from_flyer: flyer "type" text + role -> people.primary_type (allowed values of people_primary_type_check)
create or replace function public.person_type_from_flyer(p_type text, p_role text)
returns text language sql immutable parallel safe as $$
  select case
    when lower(btrim(coalesce(p_type, ''))) in ('dj', 'vdj') then 'dj'
    when lower(btrim(coalesce(p_type, ''))) = 'mc' then 'mc'
    when lower(btrim(coalesce(p_type, ''))) = 'singer' then 'singer'
    when lower(btrim(coalesce(p_type, ''))) = 'rapper' then 'rapper'
    when lower(btrim(coalesce(p_type, ''))) in ('live band', 'live_band', 'band') then 'live_band'
    when lower(btrim(coalesce(p_type, ''))) in ('sound system', 'sound_system', 'soundsystem') then 'sound_system'
    when p_role = 'promoter' then 'promoter'
    when p_role = 'host' then 'host'
    when p_role = 'sponsor' then 'sponsor'
    else 'artist' end
$$;

-- ───────────────────────── helper columns (additive) ─────────────────────────
alter table public.people
  add column if not exists normalized_aliases text[] not null default '{}',   -- person-normalized aliases (filled by trigger)
  add column if not exists alias_search       text,                           -- normalized aliases joined by ' | ' (trigram-indexed)
  add column if not exists source             text;                           -- null = legacy seed, 'flyer' = created by publish_event
alter table public.venues
  add column if not exists normalized_aliases text[] not null default '{}',
  add column if not exists alias_search       text,
  add column if not exists normalized_address text,                           -- normalize_address(address)
  add column if not exists city_normalized    text,
  add column if not exists source             text;

-- events -> venue link (events.venue text stays for display). 16_link_legacy_events.sql adds it too; both are no-ops when present.
alter table public.events add column if not exists venue_id uuid references public.venues(id) on delete set null;
create index if not exists events_venue_id_idx on public.events (venue_id);

create or replace function public.tg_people_normalize() returns trigger language plpgsql as $$
begin
  new.name := btrim(new.name);
  if (new.normalized_name is null and new.name_source is distinct from 'placeholder')
     or (tg_op = 'UPDATE' and new.name is distinct from old.name and new.normalized_name is not distinct from old.normalized_name) then
    new.normalized_name := public.normalize_person_name(new.name);
  end if;
  new.normalized_aliases := coalesce((select array_agg(distinct x) from (
      select public.normalize_person_name(a) as x from unnest(coalesce(new.aliases, '{}')) a) q
     where x is not null and x is distinct from new.normalized_name), '{}');
  new.alias_search := nullif(array_to_string(new.normalized_aliases, ' | '), '');
  new.ig_handle := public.normalize_handle(new.ig_handle);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists people_normalize on public.people;
create trigger people_normalize before insert or update on public.people
  for each row execute function public.tg_people_normalize();

create or replace function public.tg_venues_normalize() returns trigger language plpgsql as $$
declare addr_changed boolean;
begin
  new.name := btrim(new.name);
  if new.normalized_name is null or (tg_op = 'UPDATE' and new.name is distinct from old.name and new.normalized_name is not distinct from old.normalized_name) then
    new.normalized_name := public.normalize_name(new.name);
  end if;
  addr_changed := (tg_op = 'INSERT') or new.address is distinct from old.address;
  new.normalized_address := public.normalize_address(new.address);
  -- fill the street key only when the caller did not set it (seeded rows keep their values)
  if addr_changed and (new.street_number is null and new.street_normalized is null
                       or (tg_op = 'UPDATE' and new.street_number is not distinct from old.street_number and new.street_normalized is not distinct from old.street_normalized)) then
    new.street_number     := substring(new.normalized_address from '^(\d+)(?= |$)');
    new.street_normalized := case when new.street_number is null then new.normalized_address
                                  else nullif(btrim(substr(new.normalized_address, length(new.street_number) + 1)), '') end;
  end if;
  new.city_normalized := public.normalize_name(new.city);
  new.normalized_aliases := coalesce((select array_agg(distinct x) from (
      select public.normalize_name(a) as x from unnest(coalesce(new.aliases, '{}')) a) q
     where x is not null and x is distinct from new.normalized_name), '{}');
  new.alias_search := nullif(array_to_string(new.normalized_aliases, ' | '), '');
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists venues_normalize on public.venues;
create trigger venues_normalize before insert or update on public.venues
  for each row execute function public.tg_venues_normalize();

-- backfill the helper columns for the seeded rows (the triggers recompute them; existing values are not changed)
update public.people set name = name where normalized_aliases = '{}' or alias_search is null;
update public.venues set name = name where normalized_address is null or city_normalized is null;

create index if not exists people_norm_aliases_gin    on public.people using gin (normalized_aliases);
create index if not exists people_alias_search_trgm   on public.people using gin (alias_search gin_trgm_ops);
create index if not exists venues_norm_aliases_gin    on public.venues using gin (normalized_aliases);
create index if not exists venues_alias_search_trgm   on public.venues using gin (alias_search gin_trgm_ops);
create index if not exists venues_normalized_address_trgm on public.venues using gin (normalized_address gin_trgm_ops);
create index if not exists venues_street_key_idx2     on public.venues (street_number, street_normalized, city_normalized);
create index if not exists venues_latlng_idx          on public.venues (lat, lng) where lat is not null;
-- (people.normalized_name / venues.normalized_name trigram indexes, venues.place_id unique index and people.ig_handle unique index come from the he schema)

-- ═════════════════════════ matching (read-only) ═════════════════════════
-- Thresholds (change here if tuning is needed):
--   people: >= 0.85 auto-link | 0.60-0.85 link only if the single candidate has a compatible role, else 'choose' | < 0.60 new
--   venues: address first (street number + street + city, then place_id, then name + nearby address), name+city only without an address

create or replace function public.role_compatible(p_roles text[], p_role text)
returns boolean language sql immutable parallel safe as $$
  select p_role is null or coalesce(cardinality(p_roles), 0) = 0 or p_roles @> array[p_role]
$$;

create or replace function public.haversine_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable parallel safe as $$
  select case when lat1 is null or lng1 is null or lat2 is null or lng2 is null then null
    else 2 * 6371000 * asin(sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2) +
      cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))) end
$$;

-- match_person: one person -> {decision: link|new|choose, person_id, score, reason, default, options, candidates[]}
-- (no temp tables: must work in read-only transactions, e.g. supabase.rpc over GET)
create or replace function public.match_person(p_name text, p_role text default null, p_instagram text default null)
returns jsonb language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  n text := public.normalize_person_name(p_name);
  h text := public.normalize_handle(p_instagram);
  cj jsonb;
  top record;
  n_high int; n_high_ok int; n_mid int;
  opts jsonb;
  cands jsonb;
begin
  if n is null then
    return jsonb_build_object('decision','new','person_id',null,'score',0,'reason','empty_name','candidates','[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.score desc, q.role_ok desc, q.verified desc, q.name), '[]') into cj from (
    select * from (
      select p.id, p.name,
        round(case
          when h is not null and p.ig_handle = h then 1.0
          when p.normalized_name = n or p.normalized_aliases @> array[n] then 1.0
          else greatest(similarity(p.normalized_name, n),
                        coalesce((select max(similarity(a, n)) from unnest(p.normalized_aliases) a), 0))
        end::numeric, 3) as score,
        case
          when h is not null and p.ig_handle = h then 'instagram'
          when p.normalized_name = n then 'exact_name'
          when p.normalized_aliases @> array[n] then 'exact_alias'
          else 'trigram'
        end as reason,
        public.role_compatible(p.roles, p_role) as role_ok,
        p.verified
      from public.people p
      where (h is not null and p.ig_handle = h)
         or p.normalized_name = n
         or p.normalized_aliases @> array[n]
         or p.normalized_name % n
         or n <% p.alias_search          -- index-friendly prefilter for fuzzy alias hits
    ) z where z.score >= 0.4
    order by z.score desc, z.role_ok desc, z.verified desc, z.name limit 8
  ) q;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'score', x.score, 'reason', x.reason)), '[]') into cands
    from (select * from jsonb_to_recordset(cj) as t(id uuid, name text, score numeric, reason text, role_ok boolean, verified boolean) limit 3) x;

  select * into top from jsonb_to_recordset(cj) as t(id uuid, name text, score numeric, reason text, role_ok boolean, verified boolean) limit 1;
  if top.id is null or top.score < 0.6 then
    return jsonb_build_object('decision','new','person_id',null,'score',coalesce(top.score,0),'reason','no_match','candidates',cands);
  end if;

  if top.score >= 0.85 then
    -- several equally strong people (e.g. two "DJ Mike")? use role to break the tie, else ask.
    select count(*), count(*) filter (where role_ok) into n_high, n_high_ok
      from jsonb_to_recordset(cj) as t(id uuid, score numeric, role_ok boolean) where score >= top.score - 0.02 and score >= 0.85;
    if n_high > 1 then
      if n_high_ok = 1 then
        select * into top from jsonb_to_recordset(cj) as t(id uuid, name text, score numeric, reason text, role_ok boolean, verified boolean)
         where score >= top.score - 0.02 and score >= 0.85 and role_ok limit 1;
      else
        select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'score', score)) into opts from (
          select * from jsonb_to_recordset(cj) as t(id uuid, name text, score numeric, reason text, role_ok boolean, verified boolean)
           where score >= 0.85 limit 2) z;
        return jsonb_build_object('decision','choose','person_id',null,'score',top.score,'reason','tie','default',top.id,'options',opts,'candidates',cands);
      end if;
    end if;
    return jsonb_build_object('decision','link','person_id',top.id,'score',top.score,'reason',top.reason,'candidates',cands);
  end if;

  -- 0.60 .. 0.85
  select count(*) into n_mid from jsonb_to_recordset(cj) as t(score numeric) where score >= 0.6;
  if n_mid = 1 and top.role_ok then
    return jsonb_build_object('decision','link','person_id',top.id,'score',top.score,'reason','single_candidate_role_match','candidates',cands);
  end if;
  select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'score', score)) into opts from (
    select * from jsonb_to_recordset(cj) as t(id uuid, name text, score numeric, reason text, role_ok boolean, verified boolean)
     where score >= 0.6 limit 2) z;
  return jsonb_build_object('decision','choose','person_id',null,'score',top.score,
    'reason', case when n_mid = 1 then 'role_mismatch' else 'tie' end,
    'default', case when n_mid = 1 then null else top.id end, 'options', opts, 'candidates', cands);
end $$;

-- match_venue: address-first. p_venue = {name, address, city, state, postal_code, lat, lng, place_id}
--   1 same street number + street + city -> link (even if the flyer uses a nickname; nickname becomes an alias at publish)
--   2 same place_id -> link
--   3 name >= 0.6 and address within ~150 m / same street +-2 numbers -> link (saved address kept; address_conflict returned)
--   4 usable address but nothing matched: name >= 0.8 elsewhere -> 'new' with confirm=true (different location)
--   5 no usable address: name + city, link only if exactly one strong candidate
create or replace function public.match_venue(p_venue jsonb)
returns jsonb language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  pa record;
  v_name  text := public.normalize_name(p_venue->>'name');
  v_street_raw text;
  v_city  text;
  v_cityn text;
  v_addr  text;
  v_num   text;
  v_str   text;
  v_lat double precision := nullif(p_venue->>'lat','')::double precision;
  v_lng double precision := nullif(p_venue->>'lng','')::double precision;
  v_pid text := nullif(p_venue->>'place_id','');
  has_addr boolean;
  cj jsonb;
  cands jsonb;
  top record;
  n_name int;
  out jsonb;
  opts jsonb;
begin
  select * into pa from public.parse_address(p_venue->>'address');
  v_street_raw := coalesce(pa.street, p_venue->>'address');
  v_city  := coalesce(nullif(btrim(p_venue->>'city'), ''), pa.city);
  v_cityn := public.normalize_name(v_city);
  v_addr  := public.normalize_address(v_street_raw);
  v_num   := substring(v_addr from '^(\d+)(?= |$)');
  v_str   := case when v_num is null then null else nullif(btrim(substr(v_addr, length(v_num) + 1)), '') end;
  has_addr := (v_num is not null and v_str is not null);

  if v_name is null and not has_addr and v_pid is null then
    return jsonb_build_object('decision','new','venue_id',null,'score',0,'reason','empty_venue','candidates','[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.rank, q.name_sim desc, q.name), '[]') into cj from (
    select z.id, z.name, z.address, z.city, z.name_sim, z.city_ok,
      case when z.addr_exact then 'address_exact'
           when z.addr_relaxed then 'address_relaxed'
           when z.place_hit then 'place_id'
           when z.name_sim >= 0.6 and (coalesce(z.dist_m, 1e9) <= 150 or z.near_street) then 'name_and_near_address'
           else 'name_only' end as reason,
      case when z.addr_exact then 1 when z.addr_relaxed then 2 when z.place_hit then 3
           when z.name_sim >= 0.6 and (coalesce(z.dist_m, 1e9) <= 150 or z.near_street) then 4 else 5 end as rank,
      round((case when z.addr_exact then 1.0 when z.addr_relaxed then 0.95 when z.place_hit then 0.98
           when z.name_sim >= 0.6 and (coalesce(z.dist_m, 1e9) <= 150 or z.near_street) then 0.9 else z.name_sim end)::numeric, 3) as score
    from (
      select v.id, v.name, v.address, v.city,
        round((case when v_name is null then 0 else
          greatest(similarity(v.normalized_name, v_name),
                   case when v.normalized_aliases @> array[v_name] or v.normalized_name = v_name then 1 else 0 end,
                   coalesce((select max(similarity(a, v_name)) from unnest(v.normalized_aliases) a), 0)) end)::numeric, 3) as name_sim,
        (v_cityn is null or v.city_normalized is null or v.city_normalized = v_cityn) as city_ok,
        (has_addr and v.street_number = v_num and v.street_normalized = v_str
           and (v_cityn is null or v.city_normalized is null or v.city_normalized = v_cityn)) as addr_exact,
        (has_addr and not (v.street_number = v_num and v.street_normalized = v_str) and v.street_number = v_num
           and public.street_base(v.street_normalized) = public.street_base(v_str)
           and (v_cityn is null or v.city_normalized is null or v.city_normalized = v_cityn)) as addr_relaxed,
        (v_pid is not null and v.place_id = v_pid) as place_hit,
        public.haversine_m(v_lat, v_lng, v.lat, v.lng) as dist_m,
        (has_addr and v.street_normalized = v_str and v.street_number ~ '^\d+$' and v_num ~ '^\d+$'
           and abs(v.street_number::numeric - v_num::numeric) <= 2
           and (v_cityn is null or v.city_normalized is null or v.city_normalized = v_cityn)) as near_street
      from public.venues v
      where (v_name is not null and (v.normalized_name % v_name or v.normalized_aliases @> array[v_name]
                or v_name <% v.alias_search))
         or (has_addr and (v.street_normalized = v_str or v.street_number = v_num))
         or (v_pid is not null and v.place_id = v_pid)
         or (v_lat is not null and v_lng is not null and v.lat between v_lat - 0.003 and v_lat + 0.003
                                                      and v.lng between v_lng - 0.004 and v_lng + 0.004)
    ) z
  ) q;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'address', x.address, 'city', x.city, 'score', x.score, 'reason', x.reason)), '[]') into cands
    from (select * from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean, reason text, rank int, score numeric) limit 3) x;

  -- tiers 1-3: strong address evidence -> auto-link (best name similarity wins among venues sharing the address)
  select * into top from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean, reason text, rank int, score numeric)
   where rank <= 4 limit 1;       -- cj is already ordered by rank, then name similarity
  if top.id is not null then
    out := jsonb_build_object('decision','link','venue_id',top.id,'score',top.score,'reason',top.reason,'candidates',cands);
    if top.reason <> 'address_exact' and v_addr is not null and public.normalize_address(top.address) is distinct from v_addr then
      out := out || jsonb_build_object('address_conflict', jsonb_build_object('saved', top.address, 'flyer', v_street_raw));
    end if;
    return out;
  end if;

  if has_addr then
    select * into top from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean, reason text, rank int, score numeric)
     where name_sim >= 0.8 order by name_sim desc limit 1;
    return jsonb_build_object('decision','new','venue_id',null,'score',coalesce(top.name_sim,0),
      'reason', case when top.id is not null then 'name_match_different_address' else 'no_match' end,
      'confirm', top.id is not null,      -- UI: checkbox "Create new venue" (checked); unchecking links `closest`
      'closest', top.id, 'candidates', cands);
  end if;

  select count(*) into n_name from jsonb_to_recordset(cj) as t(id uuid, name_sim numeric, city_ok boolean) where name_sim >= 0.8 and city_ok;
  select * into top from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean, reason text, rank int, score numeric)
   where name_sim >= 0.8 and city_ok order by name_sim desc limit 1;
  if n_name = 1 then
    return jsonb_build_object('decision','link','venue_id',top.id,'score',top.name_sim,'reason','name_city','candidates',cands);
  elsif n_name > 1 then
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'address', address, 'city', city)) into opts from (
      select * from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean) where name_sim >= 0.8 and city_ok limit 2) z;
    return jsonb_build_object('decision','choose','venue_id',null,'score',top.name_sim,'reason','tie','default',top.id,'options',opts,'candidates',cands);
  end if;
  return jsonb_build_object('decision','new','venue_id',null,'score',0,'reason','no_match','candidates',cands);
end $$;

-- match_entities: READ-ONLY. Called by analyse-flyer (service role) after the AI call.
--   p_venue  = {name, address, city, state, postal_code, lat, lng, place_id}
--   p_people = [{name, role: entertainer|promoter|host, type?: "DJ", instagram?: "@handle"}, ...]  (flyer order)
-- returns { venue: {...}, people: [{index, name, role, decision, person_id, score, reason, ...}] }
create or replace function public.match_entities(p_venue jsonb default null, p_people jsonb default '[]'::jsonb)
returns jsonb language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v jsonb := null;
  res jsonb := '[]'::jsonb;
  item jsonb;
  ord int := 0;
  m jsonb;
begin
  if p_venue is not null and jsonb_typeof(p_venue) = 'object' then
    v := public.match_venue(p_venue);
  end if;
  for item in select * from jsonb_array_elements(coalesce(p_people, '[]'::jsonb)) loop
    ord := ord + 1;
    m := public.match_person(item->>'name', item->>'role', item->>'instagram');
    res := res || jsonb_build_array(jsonb_build_object('index', ord, 'name', item->>'name', 'role', item->>'role', 'type', item->>'type') || m);
  end loop;
  return jsonb_build_object('venue', v, 'people', res);
end $$;

-- ═════════════════════════ publish_event (one transaction) ═════════════════════════
-- Called from CreateEvent.jsx on Submit. The client sends back the decisions from match_entities (possibly changed by
-- the user's radio/checkbox choices):
--   p_event       = columns of public.events (only keys that exist as columns are inserted; id/created_at are never taken)
--   p_venue       = {venue_id?, create_new?, use_flyer_address?, name, address, city, state, postal_code, lat, lng, timezone, place_id}
--   p_people      = [{person_id?, force_new?, name, role: entertainer|promoter|host|sponsor, type?, instagram?, confidence?, source?}]
--                   in flyer order (billing_order = position)
--   p_corrections = [{field, original, corrected, entity_type?}]  (client diff of AI output vs submitted form)
-- Returns {event_id, venue_id, people:[{index, person_id, created}], corrections: n}
-- he shapes: venues.address is the full "street, City, ST zip" string, venues.zip, people.ig_handle / primary_type / roles,
-- event_people(status 'confirmed', raw_name = spelling on this flyer), one flyer_corrections row per publish
-- (original_ai_output = the AI values that were changed, corrected_output = the published values, corrected_fields = field names).
create or replace function public.publish_event(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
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
    elsif v_vname <> '' then
      insert into public.venues (name, address, address_raw, city, state, zip, lat, lng, timezone, place_id, verified, address_missing, source)
      values (v_vname, v_full, p_venue->>'address', v_city, v_state, v_zip,
              nullif(p_venue->>'lat', '')::double precision, nullif(p_venue->>'lng', '')::double precision,
              nullif(p_venue->>'timezone', ''),
              case when exists (select 1 from public.venues o where o.place_id = nullif(p_venue->>'place_id', '')) then null else nullif(p_venue->>'place_id', '') end,
              false, (v_street is null), 'flyer')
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
      update public.people p set
        aliases = case when public.normalize_person_name(fname) is distinct from p.normalized_name and not (p.aliases @> array[fname])
                       then p.aliases || fname else p.aliases end,
        roles = (select array_agg(distinct r order by r) from unnest(p.roles || role_in) r),
        primary_type = coalesce(p.primary_type, public.person_type_from_flyer(item->>'type', role_in)),
        ig_handle = coalesce(p.ig_handle, ig)
       where p.id = pid;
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
end $$;

-- ───────────────────────── privileges ─────────────────────────
revoke all on function public.publish_event(jsonb, jsonb, jsonb, jsonb) from public;
revoke all on function public.match_entities(jsonb, jsonb) from public;
revoke all on function public.match_venue(jsonb) from public;
revoke all on function public.match_person(text, text, text) from public;
grant execute on function public.match_entities(jsonb, jsonb) to anon, authenticated, service_role;
grant execute on function public.match_venue(jsonb) to anon, authenticated, service_role;
grant execute on function public.match_person(text, text, text) to anon, authenticated, service_role;
-- The app currently has no login (it inserts events with the anon key), so publish_event is callable by anon too.
-- When auth is added, drop `anon` from this grant.
grant execute on function public.publish_event(jsonb, jsonb, jsonb, jsonb) to anon, authenticated, service_role;
