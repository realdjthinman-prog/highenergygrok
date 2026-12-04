-- Automatic series detection (branch feat/series-auto-detect).
--
-- When an event row is inserted, find the series it belongs to (same venue, similar name, compatible date cadence,
-- overlapping promoters/hosts, similar start time) and put it in that series by setting recurring_group_id. Every
-- occurrence stays its own row with its own flyer and details; the series is only the shared recurring_group_id.
--
-- Bands (see he_series_band):
--   auto      -> linked automatically                                  series_match_method = 'auto'
--   suggest   -> NOT linked; stored in series_match_details.suggestion  (the create form offers a one-tap "link it")
--   duplicate -> NOT linked; the series already has an occurrence that day (likely the same event uploaded twice)
--   none      -> no link
-- Overrides: series_opt_out = true keeps the matcher away from a row; link_event_series / unlink_event_series record
-- 'manual'. Rows linked by the legacy backfill are tagged 'legacy'.
--
-- Idempotent. Needs pg_trgm (installed in schema "extensions", as Supabase does). Independent of the events_feed
-- migration on fix/series-collapse-visibility: both only read/write recurring_group_id (uuid stored as text).

create extension if not exists pg_trgm with schema extensions;

do $$ begin
  if to_regclass('public.people') is null or to_regclass('public.event_people') is null then
    raise exception 'run the he people/venues schema (20261203090000_he_people_venues_schema.sql) first: the matcher reads promoters/hosts from event_people';
  end if;
end $$;

-- 1. Columns -----------------------------------------------------------------------------------------------------
alter table public.events
  add column if not exists venue_id                  uuid,         -- exists on live (he people/venues schema); no-op there
  add column if not exists is_recurring              boolean not null default false,
  add column if not exists recurring_group_id        text,
  add column if not exists recurring_frequency       text,
  add column if not exists recurring_day_of_week     integer,
  add column if not exists recurring_monthly_ordinal integer,
  add column if not exists series_match_score        real,         -- 0..1 score of the link that put the row in its series
  add column if not exists series_match_method       text,         -- auto | manual | legacy (NULL = never matched / standalone)
  add column if not exists series_match_details      jsonb,        -- matcher output: reasons, suggestion, duplicate_of
  add column if not exists series_matched_at         timestamptz,
  add column if not exists series_opt_out            boolean not null default false;  -- "not part of a series": matcher skips it

do $$ begin
  alter table public.events add constraint events_series_match_method_chk
    check (series_match_method is null or series_match_method in ('auto', 'manual', 'legacy'));
exception when duplicate_object then null; end $$;

comment on column public.events.series_match_score   is 'Matcher score (0..1) of the link into recurring_group_id. NULL for manual/legacy links.';
comment on column public.events.series_match_method  is 'How the row joined its series: auto (matcher), manual (a person chose), legacy (backfilled from the old site).';
comment on column public.events.series_match_details is 'Matcher audit: best candidate, component scores, suggestion / duplicate_of when not auto-linked.';
comment on column public.events.series_opt_out       is 'Someone said this event is not part of a series; the matcher never auto-links it.';

-- Rows the legacy backfill already grouped.
update public.events set series_match_method = 'legacy'
 where recurring_group_id is not null and series_match_method is null;

-- 2. Normalizers -------------------------------------------------------------------------------------------------
-- Title -> comparable words: lowercase, punctuation/emoji out, '&'/'+' unified, years, ordinals ("22nd"), dates,
-- month names and filler words ("presents", "the", "annual", "official") removed.
create or replace function public.he_series_norm_title(t text) returns text
language plpgsql immutable parallel safe as $$
declare s text;
begin
  s := lower(coalesce(t, ''));
  s := regexp_replace(s, '[''’`]', '', 'g');                              -- brownin's -> brownins
  s := regexp_replace(s, '[^a-z0-9]+', ' ', 'g');                         -- punctuation, emoji, '&', '+'
  s := regexp_replace(s, '\m(19|20)\d{2}\M', ' ', 'g');                   -- years
  s := regexp_replace(s, '\m\d+(st|nd|rd|th)\M', ' ', 'g');               -- ordinals: 22nd, 3rd
  s := regexp_replace(s, '\m(january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\M', ' ', 'g');
  s := regexp_replace(s, '\m\d{1,2}\M', ' ', 'g');                        -- day numbers, 12/25 leftovers
  s := regexp_replace(s, '\m(presents?|presented|featuring|feat|ft|the|and|plus|n|a|an|of|at|in|on|with|official|annual|edition|vol|volume|part|pt|live)\M', ' ', 'g');
  s := btrim(regexp_replace(s, '\s+', ' ', 'g'));
  return s;
end $$;

-- Same, spaces removed, for trigram comparison ("dance hall" = "dancehall").
create or replace function public.he_series_compact(t text) returns text
language sql immutable parallel safe as $$ select replace(public.he_series_norm_title(t), ' ', '') $$;

-- Titles that are upload file names or ids, not names: "img 1845", "2e9ab6c4 f768 4ccd ...", "20240101123", "".
create or replace function public.he_series_is_junk_title(t text) returns boolean
language sql immutable parallel safe as $$
  select coalesce(btrim(t), '') = ''
      or btrim(t) ~* '^(img|image|photo|pxl|dsc|screenshot|whatsapp image|untitled)[\s_-]*[\d\s_-]*(copy)?$'
      or btrim(t) ~* '^[0-9a-f]{8}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}[\s-][0-9a-f]{6,12}$'
      or btrim(t) ~ '^\d{6,}$'
      or length(public.he_series_compact(t)) < 3
$$;

-- Venue name/address -> key, used when venue_id is missing on either side.
create or replace function public.he_series_venue_key(v text) returns text
language sql immutable parallel safe as $$
  select nullif(btrim(regexp_replace(regexp_replace(lower(coalesce(v, '')), '[''’`]', '', 'g'),
                '[^a-z0-9]+|\m(the|bar|grill|lounge|club|restaurant|and)\M', '', 'g')), '')
$$;

-- '22:00', '9:00 PM', '10pm', 'noon' -> time; NULL when unparseable.
create or replace function public.he_series_time(t text) returns time
language plpgsql immutable parallel safe as $$
declare m text[]; h int; mi int;
begin
  if t is null then return null; end if;
  t := lower(btrim(t));
  if t = 'noon' then return time '12:00'; end if;
  if t = 'midnight' then return time '00:00'; end if;
  m := regexp_match(t, '^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$');
  if m is null then return null; end if;
  h := m[1]::int; mi := coalesce(m[2], '0')::int;
  if mi > 59 then return null; end if;
  if m[3] is not null then
    if h < 1 or h > 12 then return null; end if;
    h := case when m[3] = 'a' then (case when h = 12 then 0 else h end) else (case when h = 12 then 12 else h + 12 end) end;
  else
    if m[2] is null or h > 24 then return null; end if;
    if h = 24 then h := 0; end if;
  end if;
  return make_time(h, mi, 0);
end $$;

-- Promoter/host names -> normalized set.
create or replace function public.he_series_names(names text[]) returns text[]
language sql immutable parallel safe as $$
  select coalesce(array_agg(distinct k) filter (where k <> ''), '{}')
    from (select btrim(regexp_replace(lower(n), '[^a-z0-9]+', '', 'g')) k
            from unnest(coalesce(names, '{}')) raw,
                 regexp_split_to_table(raw, '\s*(,|&|/|\+|\mand\M|\mx\M)\s*') n) s
$$;

-- Calendar day of an event row (event_date is a UTC-midnight timestamptz on live; date/timestamp/text elsewhere).
do $$
declare dtype text; expr text;
begin
  select format_type(a.atttypid, a.atttypmod) into dtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'event_date' and not a.attisdropped;
  expr := case
    when dtype = 'date' then 'd'
    when dtype like 'timestamp with time zone%' then '(d at time zone ''UTC'')::date'
    when dtype like 'timestamp%' then 'd::date'
    else 'left(d::text, 10)::date' end;
  execute format('create or replace function public.he_series_day(d %s) returns date language sql immutable parallel safe as %L',
                 dtype, 'select ' || expr);
end $$;

-- 3. Cadence -----------------------------------------------------------------------------------------------------
-- Does date d repeat date x under a frequency?
create or replace function public.he_series_fits(d date, x date, freq text) returns boolean
language sql immutable parallel safe as $$
  select d <> x and case freq
    when 'weekly'       then (d - x) % 7 = 0
    when 'biweekly'     then (d - x) % 14 = 0
    when 'monthly_nth'  then extract(dow from d) = extract(dow from x)
                         and ceil(extract(day from d) / 7.0) = ceil(extract(day from x) / 7.0)
    when 'monthly_last' then extract(dow from d) = extract(dow from x)
                         and (d + 7)::date - date_trunc('month', d)::date >= extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int
                         and (x + 7)::date - date_trunc('month', x)::date >= extract(day from (date_trunc('month', x) + interval '1 month - 1 day'))::int
                         and extract(month from d) <> extract(month from x)
    when 'monthly_dom'  then extract(day from d) = extract(day from x)
    when 'annual'       then extract(year from d) <> extract(year from x)
                         and abs(extract(doy from d) - extract(doy from x)) <= 7
    else false end
$$;

-- Frequency a set of dates follows: the pattern most consecutive gaps fit (>= 60%), else 'irregular'.
-- Ties go to the more specific pattern (weekly < biweekly < monthly nth weekday < last weekday < day of month < annual).
create or replace function public.he_series_infer(dates date[], out frequency text, out day_of_week int, out monthly_ordinal int, out fit real)
language plpgsql immutable parallel safe as $$
declare ds date[]; n int; f text; share real; best real := 0; i int; ok int;
begin
  select array_agg(distinct x order by x) into ds from unnest(dates) x where x is not null;
  n := coalesce(array_length(ds, 1), 0);
  frequency := null; fit := null;
  if n < 2 then return; end if;
  foreach f in array array['weekly','biweekly','monthly_nth','monthly_last','monthly_dom','annual'] loop
    ok := 0;
    for i in 1 .. n - 1 loop
      if public.he_series_fits(ds[i + 1], ds[i], f)
         and (ds[i + 1] - ds[i]) <= (case f when 'weekly' then 35 when 'biweekly' then 70 when 'annual' then 800 else 200 end)
      then ok := ok + 1; end if;
    end loop;
    share := ok::real / (n - 1);
    -- later patterns are more specific, so they win ties (a first-Thursday series also has 28/35-day gaps)
    if f = 'biweekly' and exists (select 1 from generate_series(1, n - 1) j where ds[j + 1] - ds[j] < 14) then continue; end if;
    if share > 0 and share >= best then best := share; frequency := f; end if;
  end loop;
  fit := best;
  if best < 0.6 then frequency := 'irregular'; end if;
  -- most common weekday / ordinal
  select extract(dow from x)::int into day_of_week from unnest(ds) x group by 1 order by count(*) desc, 1 limit 1;
  if frequency = 'monthly_nth' then
    select ceil(extract(day from x) / 7.0)::int into monthly_ordinal from unnest(ds) x group by 1 order by count(*) desc, 1 limit 1;
  elsif frequency = 'monthly_last' then monthly_ordinal := -1;
  elsif frequency = 'monthly_dom' then
    select extract(day from x)::int into monthly_ordinal from unnest(ds) x group by 1 order by count(*) desc, 1 limit 1;
    day_of_week := null;
  elsif frequency in ('annual', 'irregular') then monthly_ordinal := null;
  end if;
end $$;

-- How well date d continues a series with dates g: 1 = fits its cadence, 0.8 = fits a common cadence (2-date or
-- loose series), 0.6 = same weekday, 0.3 = nothing, 0 = the series already has that day (duplicate),
-- NULL = too far away (no occurrence within 400 days).
create or replace function public.he_series_cadence(d date, g date[]) returns real
language plpgsql immutable parallel safe as $$
declare inf record; near int; f text;
begin
  if d is null or g is null or array_length(g, 1) is null then return null; end if;
  if d = any (g) then return 0; end if;
  select min(abs(d - x)) into near from unnest(g) x;
  if near > 400 then return null; end if;
  inf := public.he_series_infer(g);
  if inf.frequency is not null and inf.frequency <> 'irregular' then
    if exists (select 1 from unnest(g) x where abs(d - x) <= case inf.frequency when 'annual' then 400 when 'weekly' then 63 else 200 end
                                          and public.he_series_fits(d, x, inf.frequency)) then return 1; end if;
  end if;
  foreach f in array array['weekly','biweekly','monthly_nth','monthly_last','monthly_dom','annual'] loop
    if exists (select 1 from unnest(g) x where abs(d - x) <= case f when 'annual' then 400 when 'weekly' then 63 else 200 end
                                          and public.he_series_fits(d, x, f)) then return 0.8; end if;
  end loop;
  if exists (select 1 from unnest(g) x where extract(dow from x) = extract(dow from d)) then return 0.6; end if;
  return 0.3;
end $$;

-- 4. Scoring -----------------------------------------------------------------------------------------------------
-- Title similarity 0..1 (NULL when either title is junk): trigram similarity of the compact titles, or token
-- containment ("jerk x jollof" in "jerk x jollof detroit") scaled by how much of the longer title is covered.
create or replace function public.he_series_title_sim(a text, b text) returns real
language plpgsql immutable parallel safe as $$
declare ta text[]; tb text[]; ca text; cb text; tri real; cont real := 0; short int; long int;
begin
  if public.he_series_is_junk_title(a) or public.he_series_is_junk_title(b) then return null; end if;
  ca := public.he_series_compact(a); cb := public.he_series_compact(b);
  if ca = cb then return 1; end if;
  tri := extensions.similarity(ca, cb);
  ta := string_to_array(public.he_series_norm_title(a), ' ');
  tb := string_to_array(public.he_series_norm_title(b), ' ');
  short := least(cardinality(ta), cardinality(tb)); long := greatest(cardinality(ta), cardinality(tb));
  if short >= 2 and (ta <@ tb or tb <@ ta) then cont := 0.5 + 0.5 * short::real / long; end if;
  return greatest(tri, cont);
end $$;

-- Weighted mean of the known components (unknown = NULL is left out), then gates per band.
create or replace function public.he_series_score(t real, v real, c real, p real, s real) returns real
language sql immutable parallel safe as $$
  select round(((coalesce(0.40 * t, 0) + coalesce(0.25 * v, 0) + coalesce(0.15 * c, 0) + coalesce(0.12 * p, 0) + coalesce(0.08 * s, 0))
         / nullif((case when t is null then 0 else 0.40 end) + (case when v is null then 0 else 0.25 end)
                + (case when c is null then 0 else 0.15 end) + (case when p is null then 0 else 0.12 end)
                + (case when s is null then 0 else 0.08 end), 0))::numeric, 3)::real
$$;

-- Thresholds live here so they can be tuned in one place.
--   duplicate: the series already has an occurrence that day, same venue, title >= 0.80 (or the identical junk name)
--   auto:    score >= 0.80, same venue, title >= 0.80, cadence >= 0.6 (or the identical junk file name + cadence fit)
--   suggest: score >= 0.62 and title >= 0.45 (or same venue + junk title + cadence fit + time or promoter agreeing,
--            or the same name at the same venue after a gap of more than 400 days)
create or replace function public.he_series_band(score real, t real, v real, c real, p real, s real, same_junk boolean)
returns text language sql immutable parallel safe as $$
  select case
    when c = 0 and v >= 0.9 and (t >= 0.80 or same_junk) then 'duplicate'
    when c is null and v >= 0.9 and t >= 0.95 then 'suggest'   -- same name, same venue, but over 400 days since it last ran
    when c = 0 or c is null then 'none'
    when v >= 0.9 and t >= 0.80 and c >= 0.6 and score >= 0.80 then 'auto'
    when v >= 0.9 and t is null and same_junk and c >= 0.8 then 'auto'
    when t >= 0.45 and score >= 0.62 and (v >= 0.9 or coalesce(p, 0) >= 0.5) then 'suggest'
    when v >= 0.9 and t is null and c >= 0.8 and (coalesce(s, 0) = 1 or coalesce(p, 0) >= 0.5) then 'suggest'
    else 'none' end
$$;

-- 5. Matcher -----------------------------------------------------------------------------------------------------
-- Candidate fields in, ranked series out. Usable before the row exists (the create form previews with it).
create or replace function public.match_event_series_fields(
  p_title text, p_event_date date, p_start_time text default null, p_venue_id uuid default null,
  p_venue text default null, p_venue_address text default null, p_promoters text[] default null,
  p_exclude_id uuid default null, p_limit int default 3)
returns table (group_key text, series_title text, occurrences int, first_date date, last_date date,
               next_date date, prev_date date, prev_id uuid, next_id uuid,
               frequency text, day_of_week int, monthly_ordinal int,
               score real, band text, title_sim real, venue_match real, cadence real, people_overlap real,
               time_match real, duplicate_of uuid)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  v_key text := public.he_series_venue_key(p_venue);
  a_key text := public.he_series_venue_key(split_part(coalesce(p_venue_address, ''), ',', 1));
  my_names text[] := public.he_series_names(p_promoters);
  my_time time := public.he_series_time(p_start_time);
  my_compact text := public.he_series_compact(p_title);
  my_junk boolean := public.he_series_is_junk_title(p_title);
begin
  if p_event_date is null then return; end if;
  return query
  with cand as (     -- rows at the same venue, or with a near-identical name anywhere, within 800 days
    select e.id, coalesce(nullif(btrim(e.recurring_group_id), ''), e.id::text) as gk
      from public.events e
     where (p_exclude_id is null or e.id <> p_exclude_id)
       -- a row already flagged as a duplicate upload (and left out of every series) never seeds a new series
       and not (coalesce(btrim(e.recurring_group_id), '') = '' and e.series_match_details->>'band' = 'duplicate')
       and public.he_series_day(e.event_date) between p_event_date - 800 and p_event_date + 800
       and ((p_venue_id is not null and e.venue_id = p_venue_id)
            or (v_key is not null and public.he_series_venue_key(e.venue) = v_key)
            or (a_key is not null and length(a_key) >= 6 and public.he_series_venue_key(split_part(coalesce(e.venue_address, ''), ',', 1)) = a_key)
            or (not my_junk and length(my_compact) >= 6 and public.he_series_compact(e.title) % my_compact))
  ),
  grp as (           -- whole series of every candidate (including members outside the window)
    select g.gk, e.*
      from (select distinct gk from cand) g
      join public.events e on coalesce(nullif(btrim(e.recurring_group_id), ''), e.id::text) = g.gk
     where (p_exclude_id is null or e.id <> p_exclude_id)
  ),
  people as (
    select grp.gk, array_agg(distinct n) filter (where n is not null) as names
      from grp
      left join lateral (
        select unnest(public.he_series_names(array[grp.promoter]))
        union all
        select unnest(public.he_series_names(array_agg(pp.name)))
          from public.event_people ep join public.people pp on pp.id = ep.person_id
         where ep.event_id = grp.id and ep.role in ('promoter', 'host', 'server_host')
      ) x(n) on true
     group by grp.gk
  ),
  per_row as (       -- best title / venue / time agreement with any member of the series
    select grp.gk, grp.id, public.he_series_day(grp.event_date) as d, grp.title,
           public.he_series_title_sim(p_title, grp.title) as t,
           case when p_venue_id is not null and grp.venue_id = p_venue_id then 1
                when p_venue_id is not null and grp.venue_id is not null then
                     case when v_key is not null and public.he_series_venue_key(grp.venue) = v_key then 0.9 else 0 end
                when v_key is not null and public.he_series_venue_key(grp.venue) = v_key then 0.9
                when a_key is not null and length(a_key) >= 6 and public.he_series_venue_key(split_part(coalesce(grp.venue_address, ''), ',', 1)) = a_key then 0.9
                else 0 end::real as v,
           case when my_time is null or public.he_series_time(grp.start_time) is null then null
                else least(abs(extract(epoch from my_time - public.he_series_time(grp.start_time))),
                           86400 - abs(extract(epoch from my_time - public.he_series_time(grp.start_time)))) / 60 end as tdiff,
           (my_junk and public.he_series_is_junk_title(grp.title) and coalesce(btrim(p_title), '') <> ''
                    and lower(btrim(grp.title)) = lower(btrim(p_title))) as same_junk
      from grp
  ),
  agg as (
    select r.gk,
           count(*)::int as n,
           array_agg(r.d) as dates,
           max(r.t) as t,
           max(r.v) as v,
           min(r.tdiff) as tdiff,
           bool_or(r.same_junk) as same_junk,
           min(r.d) as d1, max(r.d) as d2,
           min(r.d) filter (where r.d > p_event_date) as nd,
           max(r.d) filter (where r.d < p_event_date) as pd,
           (array_agg(r.id order by r.d) filter (where r.d > p_event_date))[1] as nid,
           (array_agg(r.id order by r.d desc) filter (where r.d < p_event_date))[1] as pid,
           (array_agg(r.id) filter (where r.d = p_event_date))[1] as dup,
           mode() within group (order by case when public.he_series_is_junk_title(r.title) then null else btrim(r.title) end) as best_title
      from per_row r group by r.gk
  ),
  scored as (
    select a.*, inf.frequency as f, inf.day_of_week as dow, inf.monthly_ordinal as mo,
           public.he_series_cadence(p_event_date, a.dates) as c,
           case when cardinality(my_names) = 0 or coalesce(cardinality(pe.names), 0) = 0 then null
                else (select count(*) from unnest(my_names) x where x = any (pe.names))::real
                     / least(cardinality(my_names), cardinality(pe.names)) end::real as p,
           case when a.tdiff is null then null when a.tdiff <= 30 then 1 when a.tdiff <= 90 then 0.5 else 0 end::real as s
      from agg a
      left join people pe on pe.gk = a.gk
      cross join lateral public.he_series_infer(a.dates) inf
  )
  select s.gk, coalesce(s.best_title, (select e.title from public.events e where e.id::text = s.gk or e.recurring_group_id = s.gk limit 1)),
         s.n, s.d1, s.d2, s.nd, s.pd, s.pid, s.nid,
         case when s.n >= 2 then s.f end, case when s.n >= 2 then s.dow end, case when s.n >= 2 then s.mo end,
         public.he_series_score(s.t, s.v, s.c, s.p, s.s) as sc,
         public.he_series_band(public.he_series_score(s.t, s.v, s.c, s.p, s.s), s.t, s.v, s.c, s.p, s.s, s.same_junk),
         s.t, s.v, s.c, s.p, s.s, s.dup
    from scored s
   order by case public.he_series_band(public.he_series_score(s.t, s.v, s.c, s.p, s.s), s.t, s.v, s.c, s.p, s.s, s.same_junk)
              when 'auto' then 0 when 'duplicate' then 1 when 'suggest' then 2 else 3 end,
            sc desc nulls last, s.n desc, s.gk
   limit greatest(p_limit, 1);
end $$;

-- Same, for an existing row (the row itself is excluded).
drop function if exists public.match_event_series(uuid, int);
create or replace function public.match_event_series(p_event_id uuid, p_limit int default 3)
returns table (group_key text, series_title text, occurrences int, first_date date, last_date date,
               next_date date, prev_date date, prev_id uuid, next_id uuid,
               frequency text, day_of_week int, monthly_ordinal int,
               score real, band text, title_sim real, venue_match real, cadence real, people_overlap real,
               time_match real, duplicate_of uuid)
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select m.*
    from public.events e
    cross join lateral public.match_event_series_fields(
      e.title, public.he_series_day(e.event_date), e.start_time::text, e.venue_id, e.venue, e.venue_address,
      array_remove(array[e.promoter::text], null) || coalesce((select array_agg(pp.name) from public.event_people ep
                        join public.people pp on pp.id = ep.person_id
                       where ep.event_id = e.id and ep.role in ('promoter', 'host', 'server_host')), '{}'),
      e.id, p_limit) m
   where e.id = p_event_id
$$;

-- 6. Linking -----------------------------------------------------------------------------------------------------
-- Recompute recurring_frequency / day_of_week / ordinal for every row of a series (or clear them when it is down to 1).
create or replace function public.he_series_refresh(p_group text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare inf record; n int;
begin
  if p_group is null then return; end if;
  select count(*) into n from public.events where recurring_group_id = p_group;
  if n <= 1 then
    update public.events set recurring_group_id = null, is_recurring = false, recurring_frequency = null,
           recurring_day_of_week = null, recurring_monthly_ordinal = null,
           series_match_method = case when series_match_method = 'legacy' then series_match_method end,
           series_match_score = null
     where recurring_group_id = p_group;
    return;
  end if;
  select * into inf from public.he_series_infer((select array_agg(public.he_series_day(event_date)) from public.events where recurring_group_id = p_group));
  update public.events
     set is_recurring = true,
         -- weekly | biweekly | monthly | annual (NULL = irregular). Monthly: ordinal 1-5 = nth weekday, -1 = last
         -- weekday, NULL = same day of the month. day_of_week 0 = Sunday.
         recurring_frequency = case inf.frequency when 'monthly_nth' then 'monthly' when 'monthly_last' then 'monthly'
                                                  when 'monthly_dom' then 'monthly' when 'irregular' then null else inf.frequency end,
         recurring_day_of_week = case when inf.frequency in ('weekly', 'biweekly', 'monthly_nth', 'monthly_last') then inf.day_of_week end,
         recurring_monthly_ordinal = case when inf.frequency in ('monthly_nth', 'monthly_last') then inf.monthly_ordinal end
   where recurring_group_id = p_group;
end $$;

-- Put an event into a series. p_group is a group_key from the matcher: an existing recurring_group_id, or the id of
-- a standalone event (then a new group is created for both). Internal; see link_event_series for the public RPC.
create or replace function public.he_series_join(p_event_id uuid, p_group text, p_method text, p_score real, p_details jsonb)
returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g text; other uuid; old text;
begin
  select recurring_group_id into old from public.events where id = p_event_id;
  if p_group ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and exists (select 1 from public.events where id = p_group::uuid and coalesce(btrim(recurring_group_id), '') = '') then
    other := p_group::uuid;
    g := gen_random_uuid()::text;
    update public.events set recurring_group_id = g, series_match_method = coalesce(series_match_method, p_method),
           series_match_score = coalesce(series_match_score, p_score), series_matched_at = now()
     where id = other;
  else
    g := p_group;
    if not exists (select 1 from public.events where recurring_group_id = g) then
      raise exception 'series % not found', p_group;
    end if;
  end if;
  update public.events
     set recurring_group_id = g, series_match_method = p_method, series_match_score = p_score,
         series_match_details = coalesce(p_details, series_match_details), series_matched_at = now(),
         series_opt_out = case when p_method = 'manual' then false else series_opt_out end
   where id = p_event_id;
  perform public.he_series_refresh(g);
  if old is not null and old <> g then perform public.he_series_refresh(old); end if;
  return g;
end $$;

-- Run the matcher for one row and act on the result. Returns the matcher's verdict (always stored in details).
create or replace function public.assign_event_series(p_event_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare e record; m record; d jsonb; g text;
begin
  select * into e from public.events where id = p_event_id;
  if not found then return null; end if;
  if e.series_opt_out or coalesce(btrim(e.recurring_group_id), '') <> '' then
    return jsonb_build_object('band', 'skipped', 'reason', case when e.series_opt_out then 'opt_out' else 'already_in_series' end);
  end if;
  select * into m from public.match_event_series(p_event_id, 1) limit 1;
  if not found then
    update public.events set series_match_details = jsonb_build_object('band', 'none', 'at', now()) where id = p_event_id;
    return jsonb_build_object('band', 'none');
  end if;
  d := jsonb_build_object('band', m.band, 'group_key', m.group_key, 'series_title', m.series_title, 'occurrences', m.occurrences,
                          'score', m.score, 'title', m.title_sim, 'venue', m.venue_match, 'cadence', m.cadence,
                          'people', m.people_overlap, 'time', m.time_match, 'frequency', m.frequency, 'at', now());
  if m.band = 'auto' then
    g := public.he_series_join(p_event_id, m.group_key, 'auto', m.score, d);
    return d || jsonb_build_object('linked', true, 'recurring_group_id', g);
  end if;
  if m.band = 'duplicate' then d := d || jsonb_build_object('duplicate_of', m.duplicate_of); end if;
  if m.band = 'suggest' then d := d || jsonb_build_object('suggestion', true); end if;
  update public.events set series_match_details = d where id = p_event_id;
  return d || jsonb_build_object('linked', false);
end $$;

-- Trigger: every new row goes through the matcher unless it arrived already in a series or opted out. Deferred to
-- the end of the transaction so promoters/hosts written right after the event (publish_event) are seen, and so a
-- later statement in the same transaction that sets recurring_group_id / series_opt_out wins.
-- Set he.series_auto = 'off' (set_config) to skip it, e.g. during bulk imports.
create or replace function public.he_series_after_insert() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if coalesce(current_setting('he.series_auto', true), '') <> 'off' then
    perform public.assign_event_series(new.id);
  end if;
  return null;
end $$;
drop trigger if exists events_series_auto on public.events;
create constraint trigger events_series_auto after insert on public.events
  deferrable initially deferred
  for each row when (new.recurring_group_id is null and not new.series_opt_out)
  execute function public.he_series_after_insert();

-- Public RPCs for the create form: link to a chosen series / say "not part of a series". Anonymous callers may only
-- change an event created in the last 2 hours (the one they just published); signed-in / service callers any event.
create or replace function public.he_series_may_edit(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(auth.role(), 'anon') in ('authenticated', 'service_role')
      or exists (select 1 from public.events where id = p_event_id and created_at > now() - interval '2 hours')
$$;

create or replace function public.link_event_series(p_event_id uuid, p_group_key text)
returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if not public.he_series_may_edit(p_event_id) then raise exception 'not allowed to change this event''s series'; end if;
  return public.he_series_join(p_event_id, p_group_key, 'manual', null, jsonb_build_object('band', 'manual', 'group_key', p_group_key, 'at', now()));
end $$;

create or replace function public.unlink_event_series(p_event_id uuid)
returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g text;
begin
  if not public.he_series_may_edit(p_event_id) then raise exception 'not allowed to change this event''s series'; end if;
  select recurring_group_id into g from public.events where id = p_event_id;
  update public.events
     set recurring_group_id = null, is_recurring = false, recurring_frequency = null, recurring_day_of_week = null,
         recurring_monthly_ordinal = null, series_match_method = 'manual', series_match_score = null,
         series_opt_out = true, series_matched_at = now(),
         series_match_details = coalesce(series_match_details, '{}'::jsonb) || jsonb_build_object('unlinked_from', g, 'at', now())
   where id = p_event_id;
  perform public.he_series_refresh(g);
end $$;

-- Occurrences of the series an event belongs to (for previous / next navigation on the event card).
create or replace function public.event_series_occurrences(p_event_id uuid)
returns table (id uuid, event_day date, title text, flyer_url text, start_time text, is_self boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select o.id, public.he_series_day(o.event_date), o.title::text, o.flyer_url::text, o.start_time::text, o.id = e.id
    from public.events e
    join public.events o on o.recurring_group_id = e.recurring_group_id
   where e.id = p_event_id and coalesce(btrim(e.recurring_group_id), '') <> ''
     and coalesce(o.is_hidden, false) = false
   order by 2, o.start_time, o.id
$$;

-- 7. Indexes + grants --------------------------------------------------------------------------------------------
create index if not exists events_recurring_group_idx on public.events (recurring_group_id) where recurring_group_id is not null;
create index if not exists events_venue_id_idx on public.events (venue_id);
create index if not exists events_series_title_trgm on public.events using gin (public.he_series_compact(title) extensions.gin_trgm_ops);

revoke all on function public.he_series_join(uuid, text, text, real, jsonb) from public, anon, authenticated;
revoke all on function public.assign_event_series(uuid) from public, anon, authenticated;
revoke all on function public.he_series_refresh(text) from public, anon, authenticated;
grant execute on function public.match_event_series_fields(text, date, text, uuid, text, text, text[], uuid, int) to anon, authenticated;
grant execute on function public.match_event_series(uuid, int) to anon, authenticated;
grant execute on function public.event_series_occurrences(uuid) to anon, authenticated;
grant execute on function public.link_event_series(uuid, text) to anon, authenticated;
grant execute on function public.unlink_event_series(uuid) to anon, authenticated;
