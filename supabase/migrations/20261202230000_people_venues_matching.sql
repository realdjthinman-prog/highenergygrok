-- !! DO NOT RUN THIS TOGETHER WITH /workspace/he-migration/migration.sql (Code Guardian's real people/venues schema): both define
-- !! public.people / public.venues with different columns. Pick one design first (see docs/people-venues-migration/PLAN.md, step 9).
-- !! The events/flyers import (migration 20261203000000 + legacy-import/15, 16) works with either, or with neither.
-- People / venues / event_people / flyer_corrections + matching helpers.
-- DRAFT: NOT applied anywhere. Review, then paste into the Supabase SQL editor (or `supabase db push`).
-- Run AFTER 20261202220000_event_date_tz.sql. Every statement is idempotent (safe to re-run).
-- Assumes public.events already exists with a primary-key `id` (any type: uuid / bigint / int are all handled).
-- Does not drop, rename, or rewrite anything: events.promoter / events.performers stay as they are.

-- ───────────────────────── extensions ─────────────────────────
create schema if not exists extensions;                       -- already exists on Supabase
create extension if not exists pg_trgm with schema extensions; -- no-op if already installed (anywhere)
set search_path = public, extensions;                          -- so gin_trgm_ops / similarity() resolve

-- ───────────────────────── normalize helpers ─────────────────────────
-- normalize_name: lower-case, strip accents/punctuation, '&' -> 'and', collapse spaces, drop a leading "the ".
create or replace function public.normalize_name(p text)
returns text language plpgsql immutable parallel safe as $$
declare s text;
begin
  if p is null then return null; end if;
  s := translate(lower(p), 'àáâãäåāçćčèéêëēėęìíîïīłñńòóôõöøōšśùúûüūýÿžźż',
                           'aaaaaaaccceeeeeeeiiiiilnnooooooossuuuuuyyzzz');
  s := regexp_replace(s, '[''’`]', '', 'g');         -- o'brien -> obrien
  s := replace(s, '&', ' and ');
  s := regexp_replace(s, '[^a-z0-9]+', ' ', 'g');
  s := btrim(regexp_replace(s, '\s+', ' ', 'g'));
  if s like 'the %' then s := substr(s, 5); end if;
  return nullif(s, '');
end $$;

-- normalize_handle: '@Some_DJ', 'https://instagram.com/some_dj/?hl=en' -> 'some_dj'
create or replace function public.normalize_handle(p text)
returns text language sql immutable parallel safe as $$
  select nullif(regexp_replace(regexp_replace(regexp_replace(lower(btrim(coalesce(p,''))),
         '^(https?://)?(www\.)?(instagram\.com|instagr\.am)/', ''), '[/?#].*$', ''), '^@+', ''), '')
$$;

-- normalize_address: street line only (text before the first comma), lower-case, no unit/suite,
-- USPS-style abbreviations (street->st, avenue->ave, north->n ...). "123 Main Street, Apt 4" -> "123 main st"
create or replace function public.normalize_address(p text)
returns text language plpgsql immutable parallel safe as $$
declare
  s text;
  pair text[];
  pairs text[][] := array[
    ['street','st'],['avenue','ave'],['boulevard','blvd'],['road','rd'],['drive','dr'],['lane','ln'],
    ['court','ct'],['place','pl'],['highway','hwy'],['parkway','pkwy'],['square','sq'],['terrace','ter'],
    ['circle','cir'],['trail','trl'],['northeast','ne'],['northwest','nw'],['southeast','se'],
    ['southwest','sw'],['north','n'],['south','s'],['east','e'],['west','w']];
begin
  if p is null then return null; end if;
  s := lower(split_part(p, ',', 1));
  s := translate(s, 'àáâãäåāçćčèéêëēėęìíîïīłñńòóôõöøōšśùúûüūýÿžźż',
                    'aaaaaaaccceeeeeeeiiiiilnnooooooossuuuuuyyzzz');
  s := regexp_replace(s, '#\s*\S+', ' ', 'g');                                          -- "#4"
  s := regexp_replace(s, '\m(suite|ste|unit|apt|apartment|floor|fl|bldg|building|rm|room)\M\.?\s*\S+', ' ', 'g');
  s := regexp_replace(s, '[.'']', '', 'g');
  s := regexp_replace(s, '[^a-z0-9]+', ' ', 'g');
  foreach pair slice 1 in array pairs loop
    s := regexp_replace(s, '\m' || pair[1] || '\M', pair[2], 'g');
  end loop;
  s := btrim(regexp_replace(s, '\s+', ' ', 'g'));
  return nullif(s, '');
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

-- ───────────────────────── people ─────────────────────────
create table if not exists public.people (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  created_at    timestamptz not null default now()
);
alter table public.people
  add column if not exists normalized_name    text,
  add column if not exists aliases            text[] not null default '{}',
  add column if not exists normalized_aliases text[] not null default '{}',
  add column if not exists alias_search       text,                           -- normalized aliases joined by ' | ' (trigram-indexed)
  add column if not exists roles              text[] not null default '{}',   -- any of: entertainer, promoter, host
  add column if not exists entertainer_types  text[] not null default '{}',   -- DJ, MC, band, host ... as printed on flyers
  add column if not exists instagram_handle   text,                           -- normalized: lower-case, no '@'
  add column if not exists socials            jsonb not null default '{}'::jsonb,
  add column if not exists bio                text,
  add column if not exists image_url          text,
  add column if not exists website            text,
  add column if not exists verified           boolean not null default false,
  add column if not exists source             text not null default 'manual',  -- legacy | flyer | manual
  add column if not exists legacy_id          text,                            -- e.g. 'artists:123'
  add column if not exists legacy_ids         text[] not null default '{}',    -- other legacy rows merged into this person
  add column if not exists legacy_data        jsonb,
  add column if not exists updated_at         timestamptz not null default now();

create or replace function public.tg_people_normalize() returns trigger language plpgsql as $$
begin
  new.name := btrim(new.name);
  new.normalized_name := public.normalize_name(new.name);
  new.aliases := coalesce((select array_agg(a order by o) from (
      select distinct on (public.normalize_name(a)) a, o
        from unnest(coalesce(new.aliases, '{}')) with ordinality t(a, o)
       where btrim(a) <> '' and public.normalize_name(a) is distinct from new.normalized_name
       order by public.normalize_name(a), o) q), '{}');
  new.normalized_aliases := coalesce((select array_agg(public.normalize_name(a)) from unnest(new.aliases) a), '{}');
  new.alias_search := nullif(array_to_string(new.normalized_aliases, ' | '), '');
  new.instagram_handle := public.normalize_handle(coalesce(new.instagram_handle, new.socials->>'instagram'));
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists people_normalize on public.people;
create trigger people_normalize before insert or update on public.people
  for each row execute function public.tg_people_normalize();

create unique index if not exists people_legacy_id_key       on public.people (legacy_id);
create index        if not exists people_normalized_name_trgm on public.people using gin (normalized_name gin_trgm_ops);
create index        if not exists people_norm_aliases_gin     on public.people using gin (normalized_aliases);
create index        if not exists people_alias_search_trgm    on public.people using gin (alias_search gin_trgm_ops);
create index        if not exists people_instagram_idx        on public.people (instagram_handle) where instagram_handle is not null;
create index        if not exists people_normalized_name_idx  on public.people (normalized_name);

-- ───────────────────────── venues ─────────────────────────
create table if not exists public.venues (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  created_at    timestamptz not null default now()
);
alter table public.venues
  add column if not exists normalized_name    text,
  add column if not exists aliases            text[] not null default '{}',
  add column if not exists normalized_aliases text[] not null default '{}',
  add column if not exists alias_search       text,                            -- normalized aliases joined by ' | ' (trigram-indexed)
  add column if not exists address            text,            -- street line as saved (e.g. "123 Main St")
  add column if not exists city               text,
  add column if not exists state              text,
  add column if not exists postal_code        text,
  add column if not exists country            text not null default 'US',
  add column if not exists normalized_address text,            -- normalize_address(address): "123 main st"
  add column if not exists street_number      text,            -- "123"
  add column if not exists street_normalized  text,            -- "main st"
  add column if not exists city_normalized    text,
  add column if not exists lat                double precision,
  add column if not exists lng                double precision,
  add column if not exists timezone           text,            -- IANA, e.g. America/Chicago
  add column if not exists place_id           text,            -- geocoder place id when known
  add column if not exists instagram_handle   text,
  add column if not exists website            text,
  add column if not exists verified           boolean not null default false,
  add column if not exists source             text not null default 'manual',
  add column if not exists legacy_id          text,            -- e.g. 'venues:42'
  add column if not exists legacy_ids         text[] not null default '{}',
  add column if not exists legacy_data        jsonb,
  add column if not exists updated_at         timestamptz not null default now();

create or replace function public.tg_venues_normalize() returns trigger language plpgsql as $$
declare pa record;
begin
  new.name := btrim(new.name);
  -- if the address column holds a full "street, city, ST zip" string, split it (only fills blanks)
  if new.address like '%,%' then
    select * into pa from public.parse_address(new.address);
    new.city        := coalesce(nullif(btrim(new.city), ''), pa.city);
    new.state       := coalesce(nullif(btrim(new.state), ''), pa.state);
    new.postal_code := coalesce(nullif(btrim(new.postal_code), ''), pa.postal_code);
    new.address     := pa.street;
  end if;
  new.normalized_name   := public.normalize_name(new.name);
  new.normalized_address:= public.normalize_address(new.address);
  new.street_number     := substring(new.normalized_address from '^(\d+)');
  new.street_normalized := case when new.street_number is null then new.normalized_address
                                else nullif(btrim(substr(new.normalized_address, length(new.street_number) + 1)), '') end;
  new.city_normalized   := public.normalize_name(new.city);
  new.aliases := coalesce((select array_agg(a order by o) from (
      select distinct on (public.normalize_name(a)) a, o
        from unnest(coalesce(new.aliases, '{}')) with ordinality t(a, o)
       where btrim(a) <> '' and public.normalize_name(a) is distinct from new.normalized_name
       order by public.normalize_name(a), o) q), '{}');
  new.normalized_aliases := coalesce((select array_agg(public.normalize_name(a)) from unnest(new.aliases) a), '{}');
  new.alias_search := nullif(array_to_string(new.normalized_aliases, ' | '), '');
  new.instagram_handle := public.normalize_handle(new.instagram_handle);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists venues_normalize on public.venues;
create trigger venues_normalize before insert or update on public.venues
  for each row execute function public.tg_venues_normalize();

create unique index if not exists venues_legacy_id_key          on public.venues (legacy_id);
create index        if not exists venues_normalized_name_trgm   on public.venues using gin (normalized_name gin_trgm_ops);
create index        if not exists venues_normalized_address_trgm on public.venues using gin (normalized_address gin_trgm_ops);
create index        if not exists venues_norm_aliases_gin       on public.venues using gin (normalized_aliases);
create index        if not exists venues_alias_search_trgm      on public.venues using gin (alias_search gin_trgm_ops);
create index        if not exists venues_street_key_idx         on public.venues (street_number, street_normalized, city_normalized);
create index        if not exists venues_place_id_idx           on public.venues (place_id) where place_id is not null;
create index        if not exists venues_latlng_idx             on public.venues (lat, lng) where lat is not null;

-- events -> venue link (events.venue text stays for display / backwards compatibility)
alter table public.events add column if not exists venue_id uuid references public.venues(id) on delete set null;
create index if not exists events_venue_id_idx on public.events (venue_id);

-- ───────────────────────── event_people + flyer_corrections ─────────────────────────
-- event_id is created with the same type as events.id, whatever it is (uuid / bigint / int).
do $$
declare idtype text;
begin
  select format_type(a.atttypid, a.atttypmod) into idtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'id' and not a.attisdropped;
  if idtype is null then raise exception 'public.events.id not found'; end if;

  execute format($f$
    create table if not exists public.event_people (
      id            uuid primary key default gen_random_uuid(),
      event_id      %1$s not null references public.events(id) on delete cascade,
      person_id     uuid not null references public.people(id) on delete restrict,
      role          text not null check (role in ('entertainer','promoter','host')),
      role_detail   text,                         -- as printed: DJ, MC, Live Band ...
      billing_order integer not null default 0,   -- order on the flyer, 1 = top billing
      flyer_name    text,                         -- exact spelling on this flyer
      source        text not null default 'manual', -- legacy_event_artists | legacy_text | auto | user | flyer | manual
      confidence    numeric(4,3),                 -- match score 0..1 when linked automatically
      created_at    timestamptz not null default now(),
      unique (event_id, person_id, role)
    )$f$, idtype);

  execute format($f$
    create table if not exists public.flyer_corrections (
      id              uuid primary key default gen_random_uuid(),
      event_id        %1$s references public.events(id) on delete set null,
      field           text not null,              -- title, venue, address, entertainers, promoters, tier_label ...
      entity_type     text,                       -- event | venue | person
      entity_id       uuid,
      original_value  text,                       -- what the AI returned
      corrected_value text,                       -- what the user published
      flyer_url       text,
      legacy_id       text,
      legacy_data     jsonb,
      created_at      timestamptz not null default now()
    )$f$, idtype);
end $$;

create index        if not exists event_people_event_idx   on public.event_people (event_id, billing_order);
create index        if not exists event_people_person_idx  on public.event_people (person_id);
create unique index if not exists flyer_corrections_legacy_id_key on public.flyer_corrections (legacy_id);
create index        if not exists flyer_corrections_recent_idx    on public.flyer_corrections (created_at desc);
create index        if not exists flyer_corrections_field_idx     on public.flyer_corrections (field);

-- ───────────────────────── RLS ─────────────────────────
-- Same stance as venue_tz_cache: RLS on everywhere. people / venues / event_people are publicly readable
-- (event pages show them); ALL writes go through publish_event() (security definer) or the service role.
-- flyer_corrections has no policies = service-role only (the analyse-flyer function reads it with the service key).
alter table public.people            enable row level security;
alter table public.venues            enable row level security;
alter table public.event_people      enable row level security;
alter table public.flyer_corrections enable row level security;

drop policy if exists people_read       on public.people;
drop policy if exists venues_read       on public.venues;
drop policy if exists event_people_read on public.event_people;
create policy people_read       on public.people       for select to anon, authenticated using (true);
create policy venues_read       on public.venues       for select to anon, authenticated using (true);
create policy event_people_read on public.event_people for select to anon, authenticated using (true);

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
  n text := public.normalize_name(p_name);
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
          when h is not null and p.instagram_handle = h then 1.0
          when p.normalized_name = n or p.normalized_aliases @> array[n] then 1.0
          else greatest(similarity(p.normalized_name, n),
                        coalesce((select max(similarity(a, n)) from unnest(p.normalized_aliases) a), 0))
        end::numeric, 3) as score,
        case
          when h is not null and p.instagram_handle = h then 'instagram'
          when p.normalized_name = n then 'exact_name'
          when p.normalized_aliases @> array[n] then 'exact_alias'
          else 'trigram'
        end as reason,
        public.role_compatible(p.roles, p_role) as role_ok,
        p.verified
      from public.people p
      where (h is not null and p.instagram_handle = h)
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
  v_num   := substring(v_addr from '^(\d+)');
  v_str   := case when v_num is null then null else nullif(btrim(substr(v_addr, length(v_num) + 1)), '') end;
  has_addr := (v_num is not null and v_str is not null);

  if v_name is null and not has_addr and v_pid is null then
    return jsonb_build_object('decision','new','venue_id',null,'score',0,'reason','empty_venue','candidates','[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.rank, q.name_sim desc, q.name), '[]') into cj from (
    select z.id, z.name, z.address, z.city, z.name_sim, z.city_ok,
      case when z.addr_exact then 'address_exact'
           when z.place_hit then 'place_id'
           when z.name_sim >= 0.6 and (coalesce(z.dist_m, 1e9) <= 150 or z.near_street) then 'name_and_near_address'
           else 'name_only' end as reason,
      case when z.addr_exact then 1 when z.place_hit then 2
           when z.name_sim >= 0.6 and (coalesce(z.dist_m, 1e9) <= 150 or z.near_street) then 3 else 4 end as rank,
      round((case when z.addr_exact then 1.0 when z.place_hit then 0.98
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
        (v_pid is not null and v.place_id = v_pid) as place_hit,
        public.haversine_m(v_lat, v_lng, v.lat, v.lng) as dist_m,
        (has_addr and v.street_normalized = v_str and v.street_number ~ '^\d+$' and v_num ~ '^\d+$'
           and abs(v.street_number::numeric - v_num::numeric) <= 2
           and (v_cityn is null or v.city_normalized is null or v.city_normalized = v_cityn)) as near_street
      from public.venues v
      where (v_name is not null and (v.normalized_name % v_name or v.normalized_aliases @> array[v_name]
                or v_name <% v.alias_search))
         or (has_addr and v.street_normalized = v_str)
         or (v_pid is not null and v.place_id = v_pid)
         or (v_lat is not null and v_lng is not null and v.lat between v_lat - 0.003 and v_lat + 0.003
                                                      and v.lng between v_lng - 0.004 and v_lng + 0.004)
    ) z
  ) q;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'address', x.address, 'city', x.city, 'score', x.score, 'reason', x.reason)), '[]') into cands
    from (select * from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean, reason text, rank int, score numeric) limit 3) x;

  -- tiers 1-3: strong address evidence -> auto-link (best name similarity wins among venues sharing the address)
  select * into top from jsonb_to_recordset(cj) as t(id uuid, name text, address text, city text, name_sim numeric, city_ok boolean, reason text, rank int, score numeric)
   where rank <= 3 limit 1;       -- cj is already ordered by rank, then name similarity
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
--   p_people      = [{person_id?, force_new?, name, role, type?, instagram?, confidence?, source?}] in flyer order (billing_order = position)
--   p_corrections = [{field, original, corrected, entity_type?}]  (client diff of AI output vs submitted form)
-- Returns {event_id, venue_id, people:[{index, person_id, created}], corrections: n}
create or replace function public.publish_event(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  idtype text;
  cols text;
  v_event_id text;
  v_venue_id uuid;
  v_vm jsonb;
  v_vname text;
  v_pa record;
  v_street text;
  v_city text;
  item jsonb;
  ord int := 0;
  pid uuid;
  created boolean;
  role_in text;
  fname text;
  res_people jsonb := '[]'::jsonb;
  ncorr int := 0;
  c jsonb;
  ev jsonb;
begin
  if p_event is null or jsonb_typeof(p_event) <> 'object' then raise exception 'publish_event: p_event must be a json object'; end if;
  perform pg_advisory_xact_lock(hashtext('publish_event'));   -- serialize publishes so two flyers can't both create the same new venue/person

  select format_type(a.atttypid, a.atttypmod) into idtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'id' and not a.attisdropped;

  -- ── venue ──
  if p_venue is not null and jsonb_typeof(p_venue) = 'object' and coalesce(p_venue->>'name', p_venue->>'address') is not null then
    v_vname := btrim(coalesce(p_venue->>'name', ''));
    select * into v_pa from public.parse_address(p_venue->>'address');
    v_street := coalesce(v_pa.street, p_venue->>'address');
    v_city   := coalesce(nullif(btrim(p_venue->>'city'), ''), v_pa.city);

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
        aliases     = case when v_vname <> '' and public.normalize_name(v_vname) is distinct from v.normalized_name
                           then v.aliases || v_vname else v.aliases end,          -- trigger de-dupes aliases
        address     = case when coalesce((p_venue->>'use_flyer_address')::boolean, false) and v_street is not null then v_street else coalesce(v.address, v_street) end,
        city        = coalesce(v.city, v_city),
        state       = coalesce(v.state, nullif(p_venue->>'state', ''), v_pa.state),
        postal_code = coalesce(v.postal_code, nullif(p_venue->>'postal_code', ''), v_pa.postal_code),
        lat         = coalesce(v.lat, nullif(p_venue->>'lat', '')::double precision),
        lng         = coalesce(v.lng, nullif(p_venue->>'lng', '')::double precision),
        timezone    = coalesce(v.timezone, nullif(p_venue->>'timezone', '')),
        place_id    = coalesce(v.place_id, nullif(p_venue->>'place_id', ''))
       where v.id = v_venue_id;
    elsif v_vname <> '' then
      insert into public.venues (name, address, city, state, postal_code, lat, lng, timezone, place_id, verified, source)
      values (v_vname, v_street, v_city, coalesce(nullif(p_venue->>'state', ''), v_pa.state), coalesce(nullif(p_venue->>'postal_code', ''), v_pa.postal_code),
              nullif(p_venue->>'lat', '')::double precision, nullif(p_venue->>'lng', '')::double precision,
              nullif(p_venue->>'timezone', ''), nullif(p_venue->>'place_id', ''), false, 'flyer')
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
    if role_in not in ('entertainer', 'promoter', 'host') then raise exception 'publish_event: bad role % for %', role_in, fname; end if;
    created := false;
    pid := nullif(item->>'person_id', '')::uuid;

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
        aliases = case when public.normalize_name(fname) is distinct from p.normalized_name then p.aliases || fname else p.aliases end,
        roles = (select array_agg(distinct r) from unnest(p.roles || role_in) r),
        entertainer_types = case when nullif(item->>'type', '') is not null and not (p.entertainer_types @> array[item->>'type'])
                                 then p.entertainer_types || (item->>'type') else p.entertainer_types end,
        instagram_handle = coalesce(p.instagram_handle, public.normalize_handle(item->>'instagram'))
       where p.id = pid;
    else
      insert into public.people (name, roles, entertainer_types, instagram_handle, verified, source)
      values (fname, array[role_in], case when nullif(item->>'type', '') is not null then array[item->>'type'] else '{}' end,
              public.normalize_handle(item->>'instagram'), false, 'flyer')
      returning id into pid;
      created := true;
    end if;

    execute format($q$insert into public.event_people (event_id, person_id, role, role_detail, billing_order, flyer_name, source, confidence)
                      values ($1::%s, $2, $3, $4, $5, $6, $7, $8)
                      on conflict (event_id, person_id, role) do update
                        set billing_order = least(public.event_people.billing_order, excluded.billing_order)$q$, idtype)
      using v_event_id, pid, role_in, nullif(item->>'type', ''), ord, fname,
            coalesce(nullif(item->>'source', ''), case when created then 'flyer' else 'auto' end),
            nullif(item->>'confidence', '')::numeric;

    res_people := res_people || jsonb_build_array(jsonb_build_object('index', ord, 'person_id', pid, 'created', created));
  end loop;

  -- ── corrections (only real differences) ──
  for c in select * from jsonb_array_elements(coalesce(p_corrections, '[]'::jsonb)) loop
    continue when nullif(c->>'field', '') is null;
    continue when coalesce(c->>'original', '') = coalesce(c->>'corrected', '');   -- unchanged: nothing to learn (case-only edits ARE kept)
    execute format($q$insert into public.flyer_corrections (event_id, field, entity_type, original_value, corrected_value, flyer_url)
                      values ($1::%s, $2, $3, $4, $5, $6)$q$, idtype)
      using v_event_id, c->>'field', nullif(c->>'entity_type', ''), c->>'original', c->>'corrected', ev->>'flyer_url';
    ncorr := ncorr + 1;
  end loop;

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
