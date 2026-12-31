-- City filter for admin share tools (/admin/share: Build a post + Weekly roundup).
-- Adds an optional "cities" list of metro slugs to the set filter, e.g. {"cities": ["detroit"]}.
-- Missing / empty list = every city, so existing sets keep matching exactly as before.
-- The metro an event belongs to follows the site's city picker (src/lib/categoryLanding.js cityResolver +
-- src/lib/cityPages.js slug), including suburb grouping: Toledo, Farmington Hills, Redford, Windsor and
-- Leamington ON -> Detroit; Laurel MD -> Baltimore; Takoma Park MD -> Washington; Chicago stays separate.
-- NOT applied to prod yet: needs the owner's OK.

-- ───────────── 1. text helpers (mirror the JS helpers) ─────────────
create or replace function public.he_city_clean(v text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(coalesce(v, ''), '\s+', ' ', 'g'))
$$;

create or replace function public.he_city_title(v text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text := lower(public.he_city_clean(v)); out text := ''; i int; c text; prev text := '';
begin
  for i in 1..length(s) loop
    c := substr(s, i, 1);
    if c ~ '[a-z]' and (prev = '' or prev !~ '[a-z0-9_]') then c := upper(c); end if;
    out := out || c;
    prev := c;
    -- prev must be the ORIGINAL character for the word-boundary test
    prev := substr(s, i, 1);
  end loop;
  return out;
end $$;

create or replace function public.he_city_state_code(v text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text := regexp_replace(public.he_city_clean(v), '\.$', '');
  codes text[] := array['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','ON','QC'];
  names text[] := array['alabama','alaska','arizona','arkansas','california','colorado','connecticut','delaware','district of columbia','florida','georgia','hawaii','idaho','illinois','indiana','iowa','kansas','kentucky','louisiana','maine','maryland','massachusetts','michigan','minnesota','mississippi','missouri','montana','nebraska','nevada','new hampshire','new jersey','new mexico','new york','north carolina','north dakota','ohio','oklahoma','oregon','pennsylvania','rhode island','south carolina','south dakota','tennessee','texas','utah','vermont','virginia','washington','west virginia','wisconsin','wyoming','ontario','quebec'];
  idx int;
begin
  if s = '' then return ''; end if;
  if s ~ '^[A-Za-z]{2}$' and upper(s) = any (codes) then return upper(s); end if;
  idx := array_position(names, lower(s));
  if idx is null then return ''; end if;
  return codes[idx];
end $$;

create or replace function public.he_city_key(v text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(regexp_replace(replace(lower(public.he_city_clean(v)), '.', ''), '\mtwp\M', 'township', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function public.he_city_slug(v text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select regexp_replace(regexp_replace(regexp_replace(lower(btrim(coalesce(v, ''))), '[.]', '', 'g'), '[^a-z0-9]+', '-', 'g'), '^-+|-+$', '', 'g')
$$;

-- Known city named anywhere in a text (address, venue name, title), first in list order.
create or replace function public.he_city_known_in(t text) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare low text := lower(public.he_city_clean(t));
  names text[] := array['detroit','farmington hills','redford township','redford','chicago','toledo','atlanta','toronto','windsor','miami','houston','new york','brooklyn','los angeles','cleveland','columbus','flint','lansing','grand rapids','ann arbor','ypsilanti','kalamazoo','indianapolis','milwaukee'];
  sts text[] := array['MI','MI','MI','MI','IL','OH','GA','ON','ON','FL','TX','NY','NY','CA','OH','OH','MI','MI','MI','MI','MI','MI','IN','WI'];
  i int;
begin
  if low = '' then return null; end if;
  for i in 1..array_length(names, 1) loop
    if low ~ ('\m' || names[i] || '\M') then
      return jsonb_build_object('city', public.he_city_title(names[i]), 'state', sts[i]);
    end if;
  end loop;
  return null;
end $$;

-- ", City, ST [ZIP]" at the end of an address, else a known city named in it. -> {city, state}
create or replace function public.he_city_parse_address(addr text) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare stripped text; m text[]; city_part text; hit jsonb;
  states text := '(MI|IL|OH|GA|FL|TX|NY|CA|IN|WI|ON|QC|PA|NJ|MD|VA|NC|SC|TN|KY|MN|MO|CO|AZ|WA|OR|NV|MA|CT|DC|Michigan|Illinois|Ohio|Georgia|Florida|Texas|New York|California|Indiana|Wisconsin|Ontario)';
begin
  if coalesce(addr, '') = '' then return jsonb_build_object('city', '', 'state', ''); end if;
  stripped := regexp_replace(addr, ',\s*(usa|united states|us|canada)\s*$', '', 'i');
  m := regexp_match(stripped, '(?:,|•|\||-|[A-Za-z]\.)\s*([A-Za-z][A-Za-z .''-]{1,36}?)\s*,?\s+' || states || '\M(?:\s+\d{5}(?:-\d{4})?)?\s*$', 'i');
  if m is not null then
    city_part := btrim(regexp_replace(regexp_replace(public.he_city_clean(m[1]), '^[•|,\-\s]+', ''), '[•|,\-\s]+$', ''));
    if position(',' in city_part) > 0 then city_part := public.he_city_clean((string_to_array(city_part, ','))[array_length(string_to_array(city_part, ','), 1)]); end if;
    if position('•' in city_part) > 0 then city_part := public.he_city_clean((string_to_array(city_part, '•'))[array_length(string_to_array(city_part, '•'), 1)]); end if;
    hit := to_jsonb(regexp_match(city_part, '\m(?:ave|avenue|st|street|rd|road|blvd|boulevard|dr|drive|hwy|highway|ln|lane|ct|court|pl|place|pkwy|parkway|way|mile)\.?\s+([A-Za-z][A-Za-z .''-]+)$', 'i'));
    if hit is not null and jsonb_typeof(hit) = 'array' then city_part := public.he_city_clean(hit->>0); end if;
    if city_part <> '' and city_part !~ '^\d' then
      return jsonb_build_object('city', public.he_city_title(city_part), 'state', public.he_city_state_code(m[2]));
    end if;
  end if;
  hit := public.he_city_known_in(addr);
  if hit is not null then return hit; end if;
  return jsonb_build_object('city', '', 'state', '');
end $$;

-- "..., Leamington" / "..., Redford Twp." with no state printed.
create or replace function public.he_city_trailing(addr text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text; parts text[]; last text;
begin
  s := regexp_replace(public.he_city_clean(addr), ',\s*(usa|united states|us|canada)\s*$', '', 'i');
  s := regexp_replace(s, '\s*[•·|;]\s*', ', ', 'g');
  select array_agg(public.he_city_clean(p)) into parts from unnest(string_to_array(s, ',')) p where public.he_city_clean(p) <> '';
  if parts is null or array_length(parts, 1) < 2 then return ''; end if;
  last := regexp_replace(parts[array_length(parts, 1)], '\s+\d{5}(?:-\d{4})?$', '');
  if last = '' or last ~ '\d' then return ''; end if;
  if last ~* '\m(?:ave|avenue|st|street|rd|road|blvd|boulevard|dr|drive|hwy|highway|ln|lane|ct|court|pl|place|pkwy|parkway|way|mile|fwy|freeway|suite|ste|unit|floor|fl|bldg|usa|canada|tbd|tbc)\M\.?$' then return ''; end if;
  if public.he_city_state_code(last) <> '' then return ''; end if;
  if last !~ '^[A-Za-z][A-Za-z .''-]{1,36}$' then return ''; end if;
  if length(regexp_replace(last, '[^A-Za-z]', '', 'g')) < 3 then return ''; end if;
  return public.he_city_title(last);
end $$;

create or replace function public.he_city_extracted(p jsonb, k text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select public.he_city_clean(coalesce(
    nullif(p->>k, ''),
    nullif(p->'ai'->>k, ''),
    nullif(p->'event'->>k, ''),
    nullif(p->'venue'->>(case when k = 'venue_address' then 'address' else k end), ''),
    ''))
$$;

-- City printed on this event itself (address, then the flyer extraction). -> {city, state}
create or replace function public.he_city_own(p_addr text, p_ex jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare direct jsonb; ext_city text := ''; ext_state text := ''; ext_addr text := ''; from_ext jsonb; tail text; has_ex boolean;
begin
  direct := public.he_city_parse_address(public.he_city_clean(p_addr));
  if direct->>'city' <> '' then return direct; end if;
  has_ex := p_ex is not null and jsonb_typeof(p_ex) = 'object';
  if has_ex then
    ext_city := public.he_city_extracted(p_ex, 'city');
    ext_state := public.he_city_state_code(public.he_city_extracted(p_ex, 'state'));
    ext_addr := public.he_city_extracted(p_ex, 'venue_address');
  end if;
  if ext_city <> '' and public.he_city_state_code(ext_city) = '' then
    return jsonb_build_object('city', public.he_city_title(ext_city), 'state', ext_state);
  end if;
  if ext_addr <> '' and ext_addr <> public.he_city_clean(p_addr) then
    from_ext := public.he_city_parse_address(ext_addr);
    if from_ext->>'city' <> '' then return from_ext; end if;
  end if;
  tail := coalesce(nullif(public.he_city_trailing(p_addr), ''), nullif(public.he_city_trailing(ext_addr), ''), '');
  if tail <> '' then return jsonb_build_object('city', tail, 'state', ext_state); end if;
  return jsonb_build_object('city', '', 'state', ext_state);
end $$;

create or replace function public.he_city_venue_key(name text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(replace(lower(public.he_city_clean(name)), '&', ' '), '[^a-z0-9]+', ' ', 'g'), '\mthe\M', ' ', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function public.he_city_street_key(addr text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select coalesce((regexp_match(lower(public.he_city_clean(addr)), '^(\d+[a-z]?)\s+([a-z]+)'))[1] || ' ' || (regexp_match(lower(public.he_city_clean(addr)), '^(\d+[a-z]?)\s+([a-z]+)'))[2], '')
$$;

-- Group a raw {city, state} into its picker metro. -> {city, state}
create or replace function public.he_city_bucket(p_city text, p_state text) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare low text := public.he_city_key(p_city); st text := coalesce(p_state, '');
  detroit text[] := array['detroit','farmington hills','farmington','redford township','redford','redford charter township','southfield','royal oak','ferndale','dearborn','dearborn heights','oak park','warren','livonia','pontiac','hamtramck','highland park','troy','novi','westland','taylor','inkster','canton','sterling heights','harper woods','eastpointe','roseville','st clair shores','st. clair shores','grosse pointe','grosse pointe park','grosse pointe woods','grosse pointe farms','bloomfield hills','bloomfield township','west bloomfield','madison heights','hazel park','berkley','birmingham','clawson','garden city','lincoln park','allen park','wyandotte','romulus','wayne','melvindale','river rouge','ecorse','lathrup village','beverly hills','fraser','mount clemens','clinton township','shelby township','rochester','rochester hills','auburn hills','waterford','toledo'];
  g record;
begin
  if low = '' then
    if st = '' or st = 'MI' then return jsonb_build_object('city', 'Detroit', 'state', 'MI'); end if;
    return jsonb_build_object('city', st, 'state', st);
  end if;
  if low = any (detroit) and (st = '' or st = 'MI' or st = 'OH') then
    if not (low = 'toledo' and st <> '' and st <> 'OH') and not (low <> 'toledo' and st <> '' and st <> 'MI') then
      return jsonb_build_object('city', 'Detroit', 'state', 'MI');
    end if;
  end if;
  -- Regional groups, in the JS order. A member only groups when its state is missing or matches.
  for g in select * from (values
      ('upper darby', 'PA', 'Philadelphia', 'PA'), ('upper darby township', 'PA', 'Philadelphia', 'PA'),
      ('cleveland heights', 'OH', 'Cleveland', 'OH'),
      ('parkville', 'MD', 'Baltimore', 'MD'), ('randallstown', 'MD', 'Baltimore', 'MD'), ('towson', 'MD', 'Baltimore', 'MD'),
      ('owings mills', 'MD', 'Baltimore', 'MD'), ('catonsville', 'MD', 'Baltimore', 'MD'), ('jessup', 'MD', 'Baltimore', 'MD'),
      ('columbia', 'MD', 'Baltimore', 'MD'), ('glen burnie', 'MD', 'Baltimore', 'MD'), ('pikesville', 'MD', 'Baltimore', 'MD'),
      ('essex', 'MD', 'Baltimore', 'MD'), ('dundalk', 'MD', 'Baltimore', 'MD'), ('ellicott city', 'MD', 'Baltimore', 'MD'),
      ('laurel', 'MD', 'Baltimore', 'MD'),
      ('takoma park', 'MD', 'Washington', 'DC'), ('silver spring', 'MD', 'Washington', 'DC'), ('hyattsville', 'MD', 'Washington', 'DC'),
      ('college park', 'MD', 'Washington', 'DC'), ('arlington', 'VA', 'Washington', 'DC'), ('alexandria', 'VA', 'Washington', 'DC'),
      ('bowie', 'MD', 'Washington', 'DC'), ('largo', 'MD', 'Washington', 'DC'), ('landover', 'MD', 'Washington', 'DC'),
      ('upper marlboro', 'MD', 'Washington', 'DC'), ('oxon hill', 'MD', 'Washington', 'DC'), ('bethesda', 'MD', 'Washington', 'DC'),
      ('waldorf', 'MD', 'Washington', 'DC'),
      ('windsor', 'ON', 'Detroit', 'MI'), ('leamington', 'ON', 'Detroit', 'MI'),
      ('grandville', 'MI', 'Grand Rapids', 'MI'), ('wyoming', 'MI', 'Grand Rapids', 'MI'), ('kentwood', 'MI', 'Grand Rapids', 'MI')
    ) v(member, member_state, metro, metro_state)
  loop
    if g.member = low and (st = '' or st = g.member_state) then
      return jsonb_build_object('city', g.metro, 'state', g.metro_state);
    end if;
  end loop;
  return jsonb_build_object('city', public.he_city_title(p_city), 'state', st);
end $$;

create or replace function public.he_city_metro_slug(p_city text, p_state text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when public.he_city_slug(p_city) in ('washington', 'washington-dc', 'dc') and (coalesce(p_state, '') = '' or p_state = 'DC' or public.he_city_slug(p_city) <> 'washington')
              then 'washington-dc' else public.he_city_slug(p_city) end
$$;

-- Every event's metro, as the city picker resolves it over all saved events.
-- Missing city is filled from other events at the same venue (id, name or street), then owner-placed venues,
-- a city in the venue name, a city in the title, else the Detroit default.
create or replace function public.he_event_metros()
returns table (event_id uuid, slug text, name text)
language sql stable security definer set search_path = public, pg_temp as $$
  with src as (
    select e.id, e.title, e.venue, e.venue_id, e.venue_address, public.he_city_own(e.venue_address, e.primary_extracted) own
      from public.events e
  ), known as (
    select s.id, s.own->>'city' city, s.own->>'state' state,
           s.venue_id::text kid,
           nullif(public.he_city_venue_key(s.venue), '') nkey,
           nullif(public.he_city_street_key(s.venue_address), '') skey
      from src s where s.own->>'city' <> ''
  ), by_id as (
    select kid k, count(distinct public.he_city_key(city)) nc,
           (array_agg(city order by (state <> '') desc))[1] city, (array_agg(state order by (state <> '') desc))[1] state
      from known where kid is not null group by kid
  ), by_name as (
    select nkey k, count(distinct public.he_city_key(city)) nc,
           (array_agg(city order by (state <> '') desc))[1] city, (array_agg(state order by (state <> '') desc))[1] state
      from known where nkey is not null group by nkey
  ), by_street as (
    select skey k, count(distinct public.he_city_key(city)) nc,
           (array_agg(city order by (state <> '') desc))[1] city, (array_agg(state order by (state <> '') desc))[1] state
      from known where skey is not null group by skey
  ), resolved as (
    select s.id, s.own,
      case when i.nc = 1 then jsonb_build_object('city', i.city, 'state', i.state) end ci,
      case when n.nc = 1 then jsonb_build_object('city', n.city, 'state', n.state) end cn,
      case when st.nc = 1 then jsonb_build_object('city', st.city, 'state', st.state) end cs,
      case when public.he_city_venue_key(s.venue) = 'park bar grill' then jsonb_build_object('city', 'Chicago', 'state', 'IL') end placed,
      public.he_city_known_in(s.venue) in_venue,
      public.he_city_known_in(s.title) in_title
    from src s
    left join by_id i on i.k = s.venue_id::text
    left join by_name n on n.k = nullif(public.he_city_venue_key(s.venue), '')
    left join by_street st on st.k = nullif(public.he_city_street_key(s.venue_address), '')
  ), raw as (
    select r.id,
      case when r.own->>'city' <> '' then r.own
           else coalesce(
             case when r.ci is not null then jsonb_build_object('city', r.ci->>'city', 'state', coalesce(nullif(r.ci->>'state', ''), r.own->>'state')) end,
             case when r.cn is not null then jsonb_build_object('city', r.cn->>'city', 'state', coalesce(nullif(r.cn->>'state', ''), r.own->>'state')) end,
             case when r.cs is not null then jsonb_build_object('city', r.cs->>'city', 'state', coalesce(nullif(r.cs->>'state', ''), r.own->>'state')) end,
             r.placed, r.in_venue, r.in_title,
             jsonb_build_object('city', '', 'state', r.own->>'state'))
      end raw
    from resolved r
  ), b as (
    select r.id, public.he_city_bucket(r.raw->>'city', r.raw->>'state') bk from raw r
  )
  select b.id, public.he_city_metro_slug(b.bk->>'city', b.bk->>'state'), b.bk->>'city' from b
$$;

-- The metro slug of one event.
create or replace function public.he_event_metro_slug(p_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select m.slug from public.he_event_metros() m where m.event_id = p_id
$$;

-- ───────────── 2. the cities filter ─────────────
-- filter->'cities' as metro slugs. Not an array / missing -> empty (= every city). Suburb slugs are folded into
-- their metro ("toledo" -> "detroit", "laurel" -> "baltimore"), like the site's city pages.
create or replace function public.he_social_cities(p jsonb) returns text[]
language plpgsql immutable set search_path = public, pg_temp as $$
declare out text[] := '{}'; x text; s text; b jsonb; m text;
begin
  if p is null or jsonb_typeof(p->'cities') is distinct from 'array' then return out; end if;
  for x in select jsonb_array_elements_text(p->'cities') loop
    s := public.he_city_slug(x);
    if s = '' then continue; end if;
    b := public.he_city_bucket(replace(s, '-', ' '), '');
    m := public.he_city_metro_slug(b->>'city', b->>'state');
    -- Only fold when the slug names a grouped suburb; otherwise keep the slug as given.
    if m is null or m = '' then m := s; end if;
    if not m = any (out) then out := out || m; end if;
  end loop;
  return out;
end $$;

-- Shareable event ids matching the filter. Same as 20261223000000_abuse_protection.sql plus the cities dimension.
-- p_skip = one dimension to ignore ('venue' | 'promoter' | 'dj' | 'city'), for facet counts.
-- AND across dimensions, OR within one. No dates -> today (Detroit) onward. No cities / empty -> every city.
create or replace function public.he_social_match(p_filter jsonb, p_skip text default null) returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v uuid[] := public.he_social_uuids(p_filter, 'venue_ids');
  pr uuid[] := public.he_social_uuids(p_filter, 'promoter_ids');
  dj uuid[] := public.he_social_uuids(p_filter, 'dj_ids');
  c text[] := public.he_social_cities(p_filter);
  d_from date := public.he_social_day(p_filter, 'date_from');
  d_to date := public.he_social_day(p_filter, 'date_to');
  metros jsonb;
begin
  if d_from is not null and d_to is not null and d_from > d_to then
    raise exception 'validation: date_from is after date_to' using errcode = '22023';
  end if;
  if d_from is null then d_from := public.he_social_today(); end if;
  if p_skip is distinct from 'city' and cardinality(c) > 0 then
    select coalesce(jsonb_object_agg(m.event_id::text, m.slug), '{}'::jsonb) into metros from public.he_event_metros() m;
  end if;
  return query
    select e.id from public.events e
     where e.removed_at is null and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
       and e.moderation_status = 'approved'
       and coalesce(e.status, 'active') not in ('cancelled', 'postponed', 'removed')
       and nullif(btrim(coalesce(e.flyer_url, '')), '') is not null
       and e.event_date is not null
       and public.he_event_day(e.event_date) >= d_from
       and (d_to is null or public.he_event_day(e.event_date) <= d_to)
       and (p_skip = 'venue' or cardinality(v) = 0 or e.venue_id = any (v))
       and (p_skip = 'promoter' or cardinality(pr) = 0 or exists (
             select 1 from public.event_people ep where ep.event_id = e.id and ep.role = 'promoter' and ep.status = 'confirmed' and ep.person_id = any (pr)))
       and (p_skip = 'dj' or cardinality(dj) = 0 or exists (
             select 1 from public.event_people ep where ep.event_id = e.id and ep.role = 'entertainer' and ep.status = 'confirmed' and ep.person_id = any (dj)))
       and (p_skip = 'city' or cardinality(c) = 0 or (metros->>e.id::text) = any (c));
end $$;

-- Adds "cities": [{id: slug, name, count}] to the venue / promoter / DJ options. Counts respect the other filters.
-- Cities with no matching upcoming flyer are left out, except Detroit and any city currently selected.
create or replace function public.social_filter_options(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare f jsonb := coalesce(p_filter, '{}'::jsonb); sel text[] := public.he_social_cities(coalesce(p_filter, '{}'::jsonb));
begin
  perform public.he_require_admin();
  return jsonb_build_object(
    'venues', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'count', v.n) order by lower(v.name), v.id)
                          from (select vn.id, vn.name, count(*) n from public.he_social_match(f, 'venue') m(id)
                                  join public.events e on e.id = m.id join public.venues vn on vn.id = e.venue_id
                                 group by vn.id, vn.name) v), '[]'::jsonb),
    'promoters', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'count', x.n) order by lower(x.name), x.id)
                             from (select p.id, p.name, count(distinct m.id) n from public.he_social_match(f, 'promoter') m(id)
                                     join public.event_people ep on ep.event_id = m.id and ep.role = 'promoter' and ep.status = 'confirmed'
                                     join public.people p on p.id = ep.person_id
                                    group by p.id, p.name) x), '[]'::jsonb),
    'djs', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'count', x.n) order by lower(x.name), x.id)
                       from (select p.id, p.name, count(distinct m.id) n from public.he_social_match(f, 'dj') m(id)
                               join public.event_people ep on ep.event_id = m.id and ep.role = 'entertainer' and ep.status = 'confirmed'
                               join public.people p on p.id = ep.person_id
                              group by p.id, p.name) x), '[]'::jsonb),
    'cities', coalesce((select jsonb_agg(jsonb_build_object('id', y.slug, 'name', y.name, 'count', y.n)
                                         order by (y.slug = 'detroit') desc, y.n desc, lower(y.name))
                          from (select s.slug, s.name, coalesce(cnt.n, 0) n
                                  from (select distinct em.slug, em.name from public.he_event_metros() em) s
                                  left join (select em.slug, count(*) n from public.he_social_match(f, 'city') m(id)
                                               join public.he_event_metros() em on em.event_id = m.id
                                              group by em.slug) cnt on cnt.slug = s.slug
                                 where coalesce(cnt.n, 0) > 0 or s.slug = 'detroit' or s.slug = any (sel)) y), '[]'::jsonb));
end $$;

-- ───────────── 3. weekly roundup defaults to Detroit ─────────────
create or replace function public.social_roundup_ensure(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  local timestamp := p_now at time zone 'America/Detroit';
  today date := local::date;
  dow integer := extract(isodow from local);   -- 1 = Monday .. 7 = Sunday
  thu date; first_start time; ids uuid[]; sid uuid; total integer;
begin
  perform public.he_social_require_service();
  if dow = 2 and local::time >= time '09:00' then null;
  elsif dow = 3 then null;
  elsif dow = 4 then
    -- catch-up only before the first shareable Thursday event starts; all day Thursday if none have a start time
    select min(e.start_time) into first_start
      from public.he_social_match(jsonb_build_object('date_from', today, 'date_to', today)) m(id)
      join public.events e on e.id = m.id
     where e.start_time is not null;
    if first_start is not null and local::time >= first_start then
      return jsonb_build_object('roundup', 'skipped');
    end if;
  else
    return jsonb_build_object('roundup', 'skipped');
  end if;
  thu := today + (4 - dow);
  select id into sid from public.social_sets where kind = 'roundup' and weekend_start = thu;
  if sid is not null then return jsonb_build_object('roundup', 'exists', 'id', sid); end if;
  select count(*) into total from public.he_social_match(jsonb_build_object('date_from', thu, 'date_to', thu + 3, 'cities', jsonb_build_array('detroit')));
  select coalesce(array_agg(x.id order by x.d, x.st nulls last, x.t, x.id), '{}') into ids
    from (select e.id, public.he_event_day(e.event_date) d, e.start_time st, lower(coalesce(e.title, '')) t
            from public.he_social_match(jsonb_build_object('date_from', thu, 'date_to', thu + 3, 'cities', jsonb_build_array('detroit'))) m(id) join public.events e on e.id = m.id
           order by 2, 3 nulls last, 4, e.id limit 10) x;
  if cardinality(ids) = 0 then return jsonb_build_object('roundup', 'empty', 'weekend_start', thu, 'weekend_end', thu + 3); end if;
  insert into public.social_sets (kind, name, filter, weekend_start)
  values ('roundup', 'This weekend, ' || trim(to_char(thu, 'Mon')) || ' ' || extract(day from thu)::int,
          jsonb_build_object('venue_ids', '[]'::jsonb, 'promoter_ids', '[]'::jsonb, 'dj_ids', '[]'::jsonb, 'cities', jsonb_build_array('detroit'), 'date_from', thu, 'date_to', thu + 3), thu)
  on conflict do nothing
  returning id into sid;
  if sid is null then
    select id into sid from public.social_sets where kind = 'roundup' and weekend_start = thu;
    return jsonb_build_object('roundup', 'exists', 'id', sid);
  end if;
  perform public.he_social_write_items(sid, ids);
  update public.social_sets set content_hash = public.he_social_hash(sid) where id = sid;
  insert into public.notifications (user_id, kind, title, body)
  select a.user_id, 'social_roundup', 'This weekend is ready to review',
         cardinality(ids) || ' events for ' || to_char(thu, 'Mon DD') || '–' || to_char(thu + 3, 'Mon DD')
         || case when total > 10 then ' (first 10 of ' || total || ')' else '' end || '. Approve it before it posts.'
    from public.app_admins a;
  perform public.he_social_audit('social_roundup_create', sid, jsonb_build_object('weekend_start', thu, 'weekend_end', thu + 3, 'event_ids', to_jsonb(ids), 'matched', total));
  return jsonb_build_object('roundup', 'created', 'id', sid, 'weekend_start', thu, 'weekend_end', thu + 3, 'events', cardinality(ids), 'matched', total);
end $$;


-- ───────────── 4. keep story placement when the filter is replaced ─────────────

-- An admin edit that replaces the filter keeps the reserved story keys (_he_placement, _he_stories) already stored.
create or replace function public.social_update_set(p_id uuid, p_name text default null, p_caption text default null,
                                                     p_include_hashtags boolean default null, p_event_ids uuid[] default null,
                                                     p_filter jsonb default null, p_caption_auto boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets; nf jsonb;
begin
  perform public.he_require_admin();
  s := public.he_social_lock_set(p_id);
  if s.status = 'scheduled' and p_event_ids is not null then
    raise exception 'conflict: cancel the schedule before changing the events' using errcode = '55000';
  end if;
  if p_event_ids is not null then
    perform public.he_social_check_events(p_event_ids);
    perform public.he_social_write_items(p_id, p_event_ids);
  end if;
  nf := p_filter;
  if nf is not null and jsonb_typeof(nf) = 'object' and jsonb_typeof(s.filter) = 'object' then
    if s.filter ? '_he_placement' and not nf ? '_he_placement' then nf := nf || jsonb_build_object('_he_placement', s.filter->'_he_placement'); end if;
    if s.filter ? '_he_stories' and not nf ? '_he_stories' then nf := nf || jsonb_build_object('_he_stories', s.filter->'_he_stories'); end if;
  end if;
  update public.social_sets set
    name = coalesce(left(nullif(btrim(p_name), ''), 120), name),
    caption = case when coalesce(p_caption_auto, false) then null when p_caption is not null then nullif(btrim(p_caption), '') else caption end,
    caption_edited = case when coalesce(p_caption_auto, false) then false
                          when p_caption is not null then nullif(btrim(p_caption), '') is not null
                          else caption_edited end,
    include_hashtags = coalesce(p_include_hashtags, include_hashtags),
    filter = coalesce(nf, filter),
    content_hash = public.he_social_hash(p_id),
    needs_review = false,
    updated_at = now()
  where id = p_id;
  perform public.he_social_audit('social_update', p_id, jsonb_strip_nulls(jsonb_build_object('name', p_name, 'caption_changed', p_caption is not null or p_caption_auto,
    'include_hashtags', p_include_hashtags, 'event_ids', to_jsonb(p_event_ids))));
  return public.he_social_set_json(p_id);
end $$;

revoke all on function public.he_city_clean(text), public.he_city_title(text), public.he_city_state_code(text), public.he_city_key(text),
  public.he_city_slug(text), public.he_city_known_in(text), public.he_city_parse_address(text), public.he_city_trailing(text),
  public.he_city_extracted(jsonb, text), public.he_city_own(text, jsonb), public.he_city_venue_key(text), public.he_city_street_key(text),
  public.he_city_bucket(text, text), public.he_city_metro_slug(text, text), public.he_event_metros(), public.he_event_metro_slug(uuid),
  public.he_social_cities(jsonb)
  from public, anon, authenticated;
