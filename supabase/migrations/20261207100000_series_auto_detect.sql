-- Automatic series detection (branch feat/series-auto-detect).
--
-- When an event row is inserted, find the series it belongs to (same venue, similar name, compatible date cadence,
-- overlapping promoters/hosts, similar start time) and put it in that series by setting recurring_group_id. Every
-- occurrence stays its own row with its own flyer and details; the series is only the shared recurring_group_id.
--
-- Bands (see he_series_band):
--   auto      -> linked automatically ONLY when the name matches exactly (see he_series_strict_eq), the venue is the same
--                and the date fits the series' cadence (weekly, every other week, monthly nth weekday, ...)   series_match_method = 'auto'
--   suggest   -> NOT linked; stored in series_match_details.suggestion  (the create form offers a one-tap "link it")
--   duplicate -> NOT linked; the series already has an occurrence that day (likely the same event uploaded twice)
--   none      -> no link
-- Overrides: series_opt_out = true keeps the matcher away from a row; link_event_series / unlink_event_series record
-- 'manual'. Rows linked by the legacy backfill are tagged 'legacy'.
--
-- HARD RULE: this migration, its functions and the app NEVER create event rows. A series is only a grouping
-- (recurring_group_id) of events a person really uploaded. Nothing here inserts into public.events; the matcher only
-- sets series columns on a row that already exists, and linking never copies a flyer, lineup, description, ticket
-- tiers or times from another date. The only rows written besides events' own series columns are in event_series
-- (the umbrella: name, venue, cadence, status). See docs/series-auto-detect/README.md.
--
-- AUTO-LINK POLICY: the deferred trigger is OFF by default. It only runs when publish_event has set
-- he.series_auto = 'on' for the transaction (and only for that insert). Direct SQL, the legacy loader, Task Runner's
-- 48-event import, and anything with a legacy_id or inserted_via of import/legacy are never auto-linked. Existing
-- rows can only be added to a series by the manual RPC link_event_series. A new upload may auto-join an already
-- existing series, but it will not pull a legacy/imported standalone into a new group (that stays a suggestion).
-- Hidden rows and rows archived in public.removed_event_copies (if that table exists) are never candidates and
-- are never auto-attached. Importers should `select set_config('he.importing', 'on', true)` (transaction-local)
-- so inserted_via is stamped 'import'. They may also leave he.series_auto unset (the default) or set it to 'off'.
--
-- HARD RULE (continued): end_series / reopen_series / unhide_series_batch only set is_hidden; they never delete.
-- Generated-copy removal (archive then delete) is owned by branch original-feed-rules, not this file.
--
-- Idempotent. Needs pg_trgm in schema "extensions" (this file uses extensions.gin_trgm_ops and
-- extensions.similarity). "create extension if not exists ... with schema extensions" is a no-op when
-- pg_trgm is already installed in another schema (often public), so the block below moves it if needed.
-- Independent of the feed on original-feed-rules (PR #11, migration 20261207000000): this file does not
-- create or replace events_feed, main_page_status, or any feed object. Both only read/write
-- recurring_group_id (uuid stored as text). Run AFTER 20261207000000_original_feed_rules.sql.

create schema if not exists extensions;
do $$ begin
  if exists (select 1 from pg_extension where extname='pg_trgm') then
    alter extension pg_trgm set schema extensions;
  else
    create extension pg_trgm with schema extensions;
  end if;
end $$;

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
  add column if not exists series_opt_out            boolean not null default false,  -- "not part of a series": matcher skips it
  -- columns the generated-copy detection reads (all exist on live already; no-ops there)
  add column if not exists legacy_id                 text,
  add column if not exists parent_legacy_id          text,
  add column if not exists flyer_url                 text,
  add column if not exists description               text,
  add column if not exists performers                text,
  add column if not exists ticket_pricing_tiers      jsonb,
  add column if not exists is_hidden                 boolean not null default false,
  -- why / when / by which action a row was hidden (reversible: unhide by batch)
  add column if not exists hidden_reason             text,
  add column if not exists hidden_at                 timestamptz,
  add column if not exists hidden_batch              text,
  add column if not exists inserted_via              text;         -- publish_event | import | legacy; auto-link only for publish_event

do $$ begin
  alter table public.events add constraint events_series_match_method_chk
    check (series_match_method is null or series_match_method in ('auto', 'manual', 'legacy'));
exception when duplicate_object then null; end $$;

comment on column public.events.series_match_score   is 'Matcher score (0..1) of the link into recurring_group_id. NULL for manual/legacy links.';
comment on column public.events.series_match_method  is 'How the row joined its series: auto (matcher), manual (a person chose), legacy (backfilled from the old site).';
comment on column public.events.series_match_details is 'Matcher audit: best candidate, component scores, suggestion / duplicate_of when not auto-linked.';
comment on column public.events.hidden_batch is 'Id of the action that hid the row (end_series or a hide batch). unhide_series_batch(batch) reverses it.';
comment on column public.events.inserted_via is 'How the row was created: publish_event (a person used Create Event), import, or legacy. Auto-link only runs for publish_event.';

comment on column public.events.series_opt_out       is 'Someone said this event is not part of a series; the matcher never auto-links it.';

-- Rows the legacy backfill already grouped.
update public.events set series_match_method = 'legacy'
 where recurring_group_id is not null and series_match_method is null;
update public.events set inserted_via = 'legacy' where nullif(btrim(legacy_id), '') is not null and inserted_via is null;

-- Stamp how a row was created (before insert). publish_event sets he.series_auto='on'; importers set he.importing='on'.
create or replace function public.he_series_stamp_source() returns trigger
language plpgsql as $$
begin
  if nullif(btrim(new.legacy_id), '') is not null then
    new.inserted_via := coalesce(nullif(btrim(new.inserted_via), ''), 'legacy');
  elsif coalesce(current_setting('he.importing', true), '') = 'on' then
    new.inserted_via := coalesce(nullif(btrim(new.inserted_via), ''), 'import');
  elsif coalesce(current_setting('he.series_auto', true), '') = 'on' then
    new.inserted_via := coalesce(nullif(btrim(new.inserted_via), ''), 'publish_event');
  end if;
  return new;
end $$;
drop trigger if exists events_series_stamp_source on public.events;
create trigger events_series_stamp_source before insert on public.events
  for each row execute function public.he_series_stamp_source();

-- True when this event id (or its legacy_id) was archived by the generated-copy cleanup (removed_event_copies).
-- The table is created by original-feed-rules' optional cleanup; if it is not there yet, nothing is archived.
create or replace function public.he_series_is_archived(p_id uuid, p_legacy text default null)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if to_regclass('public.removed_event_copies') is null then return false; end if;
  execute 'select count(*) from public.removed_event_copies r
            where r.event_id = $1 or ($2 is not null and r.legacy_id = $2)'
     into n using p_id::text, nullif(btrim(p_legacy), '');
  return n > 0;
end $$;

-- True if a standalone event may be pulled into a NEW group automatically (paired with a fresh publish).
-- Legacy, imported, hidden, opted-out and archived rows are false: they only join a series via link_event_series.
-- An already-formed series (recurring_group_id set) can still receive a new upload without this check on each member.
create or replace function public.he_series_may_auto_attach(p_id uuid)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e record;
begin
  select id, legacy_id, inserted_via, is_hidden, series_opt_out into e from public.events where id = p_id;
  if not found then return false; end if;
  if coalesce(e.is_hidden, false) or coalesce(e.series_opt_out, false) then return false; end if;
  if public.he_series_is_archived(e.id, e.legacy_id) then return false; end if;
  if nullif(btrim(e.legacy_id), '') is not null then return false; end if;
  return coalesce(e.inserted_via, '') = 'publish_event';
end $$;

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

-- Strict name for auto-linking: the title with only case, spacing, punctuation, years, ordinals and "the" removed.
-- Words that change the name stay: "Afro Plus Dancehall" is not "AFRO + DANCE HALL" (afroplusdancehall vs afrodancehall),
-- and "Tropical Friday Mardi Gras Edition" is not "Tropical Friday".
create or replace function public.he_series_strict_title(t text) returns text
language sql immutable parallel safe as $$
  select regexp_replace(
           regexp_replace(regexp_replace(regexp_replace(lower(coalesce(t, '')), '[''’`]', '', 'g'),
                                         '\m(19|20)\d{2}\M', ' ', 'g'),
                          '\m\d+(st|nd|rd|th)\M|\mthe\M', ' ', 'g'),
           '[^a-z0-9]+', '', 'g')
$$;

-- Titles that are upload file names or ids, not names: "img 1845", "2e9ab6c4 f768 4ccd ...", "20240101123", "".
create or replace function public.he_series_is_junk_title(t text) returns boolean
language sql immutable parallel safe as $$
  select coalesce(btrim(t), '') = ''
      or btrim(t) ~* '^(img|image|photo|pxl|dsc|screenshot|whatsapp image|untitled)[\s_-]*[\d\s_-]*(copy)?$'
      or btrim(t) ~* '^[0-9a-f]{8}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}[\s-][0-9a-f]{6,12}$'
      or btrim(t) ~ '^\d{6,}$'
      or length(public.he_series_compact(t)) < 3
$$;

create or replace function public.he_series_strict_eq(a text, b text) returns boolean
language sql immutable parallel safe as $$
  select not public.he_series_is_junk_title(a) and not public.he_series_is_junk_title(b)
     and public.he_series_strict_title(a) <> '' and public.he_series_strict_title(a) = public.he_series_strict_title(b)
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

-- How well date d continues a series with dates g: 1 = fits its own cadence, 0.8 = fits weekly / every other week /
-- monthly, 0.7 = only fits "same time next year", 0.6 = same weekday, 0.3 = nothing, 0 = the series already has that day (duplicate),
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
  foreach f in array array['weekly','biweekly','monthly_nth','monthly_last','monthly_dom'] loop
    if exists (select 1 from unnest(g) x where abs(d - x) <= case f when 'weekly' then 63 else 200 end
                                          and public.he_series_fits(d, x, f)) then return 0.8; end if;
  end loop;
  if exists (select 1 from unnest(g) x where abs(d - x) <= 400 and public.he_series_fits(d, x, 'annual')) then return 0.7; end if;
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

-- Thresholds live here so they can be tuned in one place. STRICT: only an exact name at the same venue on a date
-- that fits the cadence links by itself.
--   auto:      exact name (he_series_strict_eq), same venue, cadence fits (>= 0.8), score >= 0.80. Never for junk titles.
--   suggest:   everything that looks related but is not exact: themed editions, "Plus" vs "+" spellings, a fuzzy name,
--              a name that fits only "same time next year", a junk title at the same venue with a cadence fit, or the
--              same name after a gap of more than 400 days. NOT linked; the create form offers "Link it".
--   duplicate: the series already has an occurrence that day at the same venue with the same name. Not linked.
create or replace function public.he_series_band(score real, t real, v real, c real, p real, s real, exact boolean, same_junk boolean)
returns text language sql immutable parallel safe as $$
  select case
  -- NB: v, c, t and score are REAL; compare with margins (a real 0.9 is below the numeric literal 0.9), never to the exact decimal.
    when c = 0 and v >= 0.85 and (exact or t >= 0.795 or same_junk) then 'duplicate'
    when c is null and v >= 0.85 and (exact or t >= 0.95) then 'suggest'   -- same name, same venue, over 400 days since it last ran
    when c = 0 or c is null then 'none'
    when v >= 0.85 and exact and c >= 0.75 and score >= 0.795 then 'auto'
    when t >= 0.45 and score >= 0.62 and (v >= 0.85 or coalesce(p, 0) >= 0.5) then 'suggest'
    when v >= 0.85 and t is null and same_junk and c >= 0.75 then 'suggest'
    when v >= 0.85 and t is null and c >= 0.75 and (coalesce(s, 0) = 1 or coalesce(p, 0) >= 0.5) then 'suggest'
    else 'none' end
$$;

-- 5. Matcher -----------------------------------------------------------------------------------------------------
drop function if exists public.match_event_series_fields(text, date, text, uuid, text, text, text[], uuid, int);
-- Candidate fields in, ranked series out. Usable before the row exists (the create form previews with it).
create or replace function public.match_event_series_fields(
  p_title text, p_event_date date, p_start_time text default null, p_venue_id uuid default null,
  p_venue text default null, p_venue_address text default null, p_promoters text[] default null,
  p_exclude_id uuid default null, p_limit int default 3)
returns table (group_key text, series_title text, occurrences int, first_date date, last_date date,
               next_date date, prev_date date, prev_id uuid, next_id uuid,
               frequency text, day_of_week int, monthly_ordinal int,
               score real, band text, title_sim real, venue_match real, cadence real, people_overlap real,
               time_match real, duplicate_of uuid, name_exact boolean)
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
       -- hidden rows and script-generated copies are not real occurrences: they never attract or block a real upload
       and not coalesce(e.is_hidden, false)
       and not exists (select 1 from public.series_generated_copies gc where gc.event_id = e.id and gc.confidence in ('certain', 'likely'))
       and not public.he_series_is_archived(e.id, e.legacy_id)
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
       and not coalesce(e.is_hidden, false)
       and not exists (select 1 from public.series_generated_copies gc where gc.event_id = e.id and gc.confidence in ('certain', 'likely'))
       and not public.he_series_is_archived(e.id, e.legacy_id)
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
           public.he_series_strict_eq(p_title, grp.title) as exact,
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
           bool_or(r.exact) as exact,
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
           case when a.tdiff is null then null when a.tdiff <= 30 then 1 when a.tdiff <= 90 then 0.5 else 0 end::real as s,
           coalesce(es.status = 'ended', false) as ended,      -- an ended series never takes a new date by itself
           -- auto-join is allowed to an already-formed series, or to a standalone that was itself a user publish
           (exists (select 1 from public.events x where x.recurring_group_id = a.gk)
            or (a.gk ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                and public.he_series_may_auto_attach(a.gk::uuid))) as auto_ok
      from agg a
      left join people pe on pe.gk = a.gk
      left join public.event_series es on es.id = a.gk
      cross join lateral public.he_series_infer(a.dates) inf
  )
  select s.gk, coalesce(s.best_title, (select e.title from public.events e where e.id::text = s.gk or e.recurring_group_id = s.gk limit 1)),
         s.n, s.d1, s.d2, s.nd, s.pd, s.pid, s.nid,
         case when s.n >= 2 then s.f end, case when s.n >= 2 then s.dow end, case when s.n >= 2 then s.mo end,
         public.he_series_score(s.t, s.v, s.c, s.p, s.s) as sc,
         public.he_series_band(public.he_series_score(s.t, s.v, s.c, s.p, s.s), s.t, s.v, s.c, s.p, s.s, s.exact and not s.ended and s.auto_ok, s.same_junk),
         s.t, s.v, s.c, s.p, s.s, s.dup, s.exact
    from scored s
   order by case public.he_series_band(public.he_series_score(s.t, s.v, s.c, s.p, s.s), s.t, s.v, s.c, s.p, s.s, s.exact and not s.ended and s.auto_ok, s.same_junk)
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
               time_match real, duplicate_of uuid, name_exact boolean)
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

-- 5b. The series umbrella ------------------------------------------------------------------------------------------
-- One row per series, keyed by events.recurring_group_id. It shares only the brand (name, venue, cadence) and a
-- manual status. It holds no flyer, lineup, description, tickets or times: those live on each occurrence's own row.
-- 'quiet' is never stored: it is computed in series_overview (no real occurrence for 2x the cadence).
create table if not exists public.event_series (
  id                        text primary key,                 -- = events.recurring_group_id
  name                      text,
  name_source               text not null default 'auto' check (name_source in ('auto', 'manual')),
  venue_id                  uuid,
  recurring_frequency       text,
  recurring_day_of_week     integer,
  recurring_monthly_ordinal integer,
  status                    text not null default 'active' check (status in ('active', 'ended')),
  ended_at                  timestamptz,
  ended_after               date,                             -- dates after this were hidden when the series ended
  ended_reason              text,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
comment on table public.event_series is 'Series umbrella: name/venue/cadence/status only. Occurrences are real uploaded events linked by events.recurring_group_id; nothing here (or anywhere) generates occurrences.';
alter table public.event_series enable row level security;
drop policy if exists event_series_read on public.event_series;
create policy event_series_read on public.event_series for select to anon, authenticated using (true);

-- Keep the umbrella row in step with its members (name = most common real title, venue, cadence). Never touches events.
create or replace function public.he_series_upsert(p_group text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare inf record; nm text; vn uuid; n int;
begin
  if coalesce(btrim(p_group), '') = '' then return; end if;
  select count(*) into n from public.events where recurring_group_id = p_group;
  if n = 0 then
    delete from public.event_series where id = p_group and status = 'active';
    return;
  end if;
  select mode() within group (order by btrim(title)) filter (where not public.he_series_is_junk_title(title)) into nm
    from public.events where recurring_group_id = p_group;
  select mode() within group (order by venue_id) into vn from public.events where recurring_group_id = p_group and venue_id is not null;
  select * into inf from public.he_series_infer((select array_agg(public.he_series_day(event_date)) from public.events
                                                  where recurring_group_id = p_group and not coalesce(is_hidden, false)));
  insert into public.event_series as s (id, name, venue_id, recurring_frequency, recurring_day_of_week, recurring_monthly_ordinal)
  values (p_group, nm, vn,
          case inf.frequency when 'monthly_nth' then 'monthly' when 'monthly_last' then 'monthly' when 'monthly_dom' then 'monthly'
                             when 'irregular' then null else inf.frequency end,
          case when inf.frequency in ('weekly', 'biweekly', 'monthly_nth', 'monthly_last') then inf.day_of_week end,
          case when inf.frequency in ('monthly_nth', 'monthly_last') then inf.monthly_ordinal end)
  on conflict (id) do update set
    name = case when s.name_source = 'manual' then s.name else coalesce(excluded.name, s.name) end,
    venue_id = coalesce(excluded.venue_id, s.venue_id),
    recurring_frequency = excluded.recurring_frequency, recurring_day_of_week = excluded.recurring_day_of_week,
    recurring_monthly_ordinal = excluded.recurring_monthly_ordinal, updated_at = now();
end $$;

-- 6. Linking -----------------------------------------------------------------------------------------------------
-- Recompute recurring_frequency / day_of_week / ordinal for every row of a series (or clear them when it is down to 1)
-- and the umbrella row. Only series columns are written; no flyer, lineup, description, tickets or times.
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
    delete from public.event_series where id = p_group and status = 'active';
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
  perform public.he_series_upsert(p_group);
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
    -- auto never pulls a legacy / imported / archived / hidden standalone into a new group; manual link still can
    if p_method = 'auto' and not public.he_series_may_auto_attach(other) then
      raise exception 'auto-link cannot attach event % (not a user publish)', other;
    end if;
    g := gen_random_uuid()::text;
    update public.events set recurring_group_id = g, series_match_method = coalesce(series_match_method, p_method), series_matched_at = now()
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
  -- only a row that just arrived through publish_event is auto-linked; everything else waits for link_event_series
  if coalesce(e.is_hidden, false) or public.he_series_is_archived(e.id, e.legacy_id)
     or nullif(btrim(e.legacy_id), '') is not null or coalesce(e.inserted_via, '') <> 'publish_event' then
    return jsonb_build_object('band', 'skipped', 'reason', 'not_a_user_publish');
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

-- Trigger: OFF by default. Only publish_event turns it on (he.series_auto = 'on', transaction-local) for a user
-- upload. Deferred to the end of the transaction so promoters/hosts written right after the event are seen, and so
-- a later statement in the same transaction that sets recurring_group_id / series_opt_out wins.
-- Importers: leave the setting unset, or set he.importing = 'on' (and/or he.series_auto = 'off').
create or replace function public.he_series_after_insert() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if coalesce(current_setting('he.series_auto', true), '') = 'on' then
    perform public.assign_event_series(new.id);
  end if;
  return null;
end $$;
drop trigger if exists events_series_auto on public.events;
create constraint trigger events_series_auto after insert on public.events
  deferrable initially deferred
  for each row when (new.recurring_group_id is null and not new.series_opt_out and new.legacy_id is null)
  execute function public.he_series_after_insert();

-- Public RPCs for the create form: link to a chosen series / say "not part of a series". Anonymous callers may only
-- change an event created in the last 2 hours (the one they just published); signed-in / service callers any event.
create or replace function public.he_series_may_edit(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(auth.role(), 'service_role') in ('authenticated', 'service_role')   -- no JWT = direct DB connection (SQL editor)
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
drop function if exists public.event_series_occurrences(uuid);
create or replace function public.event_series_occurrences(p_event_id uuid)
returns table (id uuid, event_day date, title text, flyer_url text, start_time text, is_self boolean, performers jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
  -- each row is that date's own event: its own title, flyer, times and lineup. Nothing is inherited from other dates.
  select o.id, public.he_series_day(o.event_date), o.title::text, o.flyer_url::text, o.start_time::text, o.id = e.id, to_jsonb(o.performers)
    from public.events e
    join public.events o on o.recurring_group_id = e.recurring_group_id
   where e.id = p_event_id and coalesce(btrim(e.recurring_group_id), '') <> ''
     and coalesce(o.is_hidden, false) = false
   order by 2, o.start_time, o.id
$$;

-- 7. Generated copies, series status, ending a series ------------------------------------------------------------
-- Rows that look like script-generated copies of another date (the old "create the next event for me" feature).
-- READ-ONLY: nothing here changes data. Evidence per row (signals):
--   parent_set        parent_legacy_id points at the seed event the copy was cloned from
--   same_flyer        same flyer_url as an earlier-created date of the same series (the seed ranks first)
--   same_description  identical description copied from an earlier date
--   same_lineup       identical (non-empty) lineup copied from an earlier date
--   batch_future      created in the same minute as sibling dates, 14+ days before its own date
--   created_far_ahead created 45+ days before its own date (weak, never enough on its own)
-- confidence: certain = parent_set + copied flyer or description; likely = copied flyer + (copied description/lineup or batch);
--             review = only the same flyer reused, or cloned from a parent but given its own flyer and description (a person worked on it). Only certain/likely feed cleanup and the matcher.
-- Rows are grouped by recurring_group_id; ungrouped rows are grouped by identical flyer_url.
create or replace view public.series_generated_copies with (security_invoker = true) as
with base as (
  select e.id, e.title, public.he_series_day(e.event_date) as event_day, e.created_at, e.recurring_group_id,
         nullif(btrim(e.flyer_url), '') as flyer_url, nullif(btrim(e.description), '') as description,
         nullif(btrim(e.parent_legacy_id), '') as parent_legacy_id, coalesce(e.is_hidden, false) as is_hidden,
         coalesce(nullif(btrim(e.recurring_group_id), ''), 'flyer:' || nullif(btrim(e.flyer_url), '')) as sk,
         nullif(coalesce((select string_agg(ep.person_id::text, ',' order by ep.person_id) from public.event_people ep
                           where ep.event_id = e.id and ep.role = 'entertainer'), '')
                || '|' || coalesce(nullif(nullif(nullif(nullif(btrim(to_jsonb(e.performers)::text), ''), '""'), '[]'), 'null'), ''), '|') as lineup
    from public.events e
),
ranked as (
  select b.*,
         row_number() over (partition by b.sk, b.flyer_url order by (b.parent_legacy_id is null) desc, b.created_at, b.event_day, b.id) as r_flyer,
         first_value(b.id) over (partition by b.sk, b.flyer_url order by (b.parent_legacy_id is null) desc, b.created_at, b.event_day, b.id) as origin_id,
         row_number() over (partition by b.sk, md5(b.description) order by (b.parent_legacy_id is null) desc, b.created_at, b.event_day, b.id) as r_desc,
         row_number() over (partition by b.sk, md5(b.lineup) order by (b.parent_legacy_id is null) desc, b.created_at, b.event_day, b.id) as r_lineup,
         count(*) over (partition by b.sk, date_trunc('minute', b.created_at)) as batch_n,
         (b.event_day - (b.created_at at time zone 'America/Detroit')::date) as lead_days
    from base b
   where b.sk is not null
),
flagged as (
  select r.*,
         (r.parent_legacy_id is not null) as f_parent,
         (r.flyer_url is not null and r.r_flyer > 1) as f_flyer,
         (r.description is not null and r.r_desc > 1) as f_desc,
         (r.lineup is not null and r.r_lineup > 1) as f_lineup,
         (r.batch_n >= 2 and r.lead_days >= 14) as f_batch,
         (r.lead_days >= 45) as f_far
    from ranked r
)
select f.id as event_id, f.recurring_group_id as series_id, f.title, f.event_day,
       (f.event_day > (now() at time zone 'America/Detroit')::date) as is_future,
       f.created_at, f.lead_days, f.is_hidden, f.flyer_url, f.origin_id as origin_event_id,
       array_remove(array[case when f.f_parent then 'parent_set' end, case when f.f_flyer then 'same_flyer' end,
                          case when f.f_desc then 'same_description' end, case when f.f_lineup then 'same_lineup' end,
                          case when f.f_batch then 'batch_future' end, case when f.f_far then 'created_far_ahead' end], null) as signals,
       case when f.f_parent and (f.f_flyer or f.f_desc) then 'certain'
            when f.f_flyer and (f.f_desc or f.f_lineup or f.f_batch) then 'likely'
            when f.f_desc and f.f_lineup and f.f_batch then 'likely'
            when f.f_flyer or (f.f_parent and f.f_lineup) then 'review' end as confidence
  from flagged f
 where (f.f_parent and (f.f_flyer or f.f_desc or f.f_lineup)) or f.f_flyer or (f.f_desc and f.f_lineup and f.f_batch);
comment on view public.series_generated_copies is 'Read-only: rows that look like script-generated copies of another date. Removal of those copies is owned by original-feed-rules (archive to removed_event_copies, then delete).';

-- Every future-dated occurrence of every series, hidden or not, real or generated: the place to find "all the
-- future dates" of a series (e.g. before ending it).
create or replace view public.series_future_occurrences with (security_invoker = true) as
select e.recurring_group_id as series_id, coalesce(es.name, e.title) as series_name, e.id as event_id, e.title,
       public.he_series_day(e.event_date) as event_day, coalesce(e.is_hidden, false) as is_hidden, e.hidden_reason, e.hidden_batch,
       (g.event_id is not null) as is_generated_copy, g.confidence as copy_confidence, e.created_at
  from public.events e
  left join public.event_series es on es.id = e.recurring_group_id
  left join public.series_generated_copies g on g.event_id = e.id and g.confidence in ('certain', 'likely')
 where coalesce(btrim(e.recurring_group_id), '') <> ''
   and public.he_series_day(e.event_date) > (now() at time zone 'America/Detroit')::date;

-- One row per series with its real-upload status.
--   real occurrence = not a generated copy (certain/likely). A hidden past date still happened, so it counts for last_real_date;
--   hidden future dates are not 'next' (they were pulled by end_series or a person).
--   active : a real occurrence is upcoming, or the last real one is within 2x the cadence
--   quiet  : no real occurrence for 2x the cadence (weekly 14 days, every other week 28, monthly 62, yearly 732, other 180)
--   ended  : set by end_series() (manual); future dates were hidden with a reason
create or replace view public.series_overview with (security_invoker = true) as
with today as (select (now() at time zone 'America/Detroit')::date as d),
m as (
  select e.recurring_group_id as sid, e.id, public.he_series_day(e.event_date) as d, e.title,
         coalesce(e.is_hidden, false) as hidden, (g.event_id is not null) as copy
    from public.events e
    left join public.series_generated_copies g on g.event_id = e.id and g.confidence in ('certain', 'likely')
   where coalesce(btrim(e.recurring_group_id), '') <> ''
),
agg as (
  select m.sid, count(*) as occurrences,
         count(*) filter (where not m.copy) as real_occurrences,
         count(*) filter (where m.copy) as generated_copies,
         count(*) filter (where m.copy and m.d > t.d) as generated_future,
         count(*) filter (where m.hidden) as hidden_occurrences,
         count(*) filter (where m.d > t.d and not m.hidden) as visible_future,
         max(m.d) filter (where not m.copy) as last_real_date,
         min(m.d) filter (where not m.copy and not m.hidden and m.d >= t.d) as next_real_date,
         mode() within group (order by btrim(m.title)) filter (where not public.he_series_is_junk_title(m.title)) as top_title
    from m cross join today t group by m.sid
)
select a.sid as series_id, coalesce(es.name, a.top_title) as name, es.venue_id,
       es.recurring_frequency, es.recurring_day_of_week, es.recurring_monthly_ordinal,
       a.occurrences, a.real_occurrences, a.generated_copies, a.generated_future, a.hidden_occurrences, a.visible_future,
       a.last_real_date, a.next_real_date,
       case when coalesce(es.status, 'active') = 'ended' then 'ended'
            when a.next_real_date is not null then 'active'
            when a.last_real_date is null or (t.d - a.last_real_date) > 2 * case es.recurring_frequency
                 when 'weekly' then 7 when 'biweekly' then 14 when 'monthly' then 31 when 'annual' then 366 else 90 end then 'quiet'
            else 'active' end as status,
       es.ended_at, es.ended_after, es.ended_reason
  from agg a cross join today t left join public.event_series es on es.id = a.sid;
comment on view public.series_overview is 'Series status from REAL uploads only: active / quiet (no real date for 2x the cadence) / ended (manual, via end_series).';

-- Admin guard for the actions below: signed-in / service callers, or a direct database connection (SQL editor).
create or replace function public.he_series_is_admin() returns boolean
language sql stable as $$ select coalesce(auth.role(), 'service_role') in ('authenticated', 'service_role') $$;

-- End a series and hide its future dates in one action. Reversible (reopen_series / unhide_series_batch).
-- Hides only rows dated after p_after (default today) that are not hidden yet; never deletes; each hidden row records
-- why, when and under which batch. Dates up to p_after are untouched.
create or replace function public.end_series(p_series text, p_after date default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare after_d date := coalesce(p_after, (now() at time zone 'America/Detroit')::date); batch text; n int; total int;
begin
  if not public.he_series_is_admin() then raise exception 'end_series needs a signed-in admin'; end if;
  select count(*) into total from public.events where recurring_group_id = p_series;
  if total = 0 then raise exception 'series % not found', p_series; end if;
  batch := 'end:' || p_series || ':' || to_char(now(), 'YYYYMMDD"T"HH24MISS');
  update public.events
     set is_hidden = true, hidden_reason = 'series ended' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), hidden_at = now(), hidden_batch = batch
   where recurring_group_id = p_series and not coalesce(is_hidden, false) and public.he_series_day(event_date) > after_d;
  get diagnostics n = row_count;
  perform public.he_series_upsert(p_series);
  update public.event_series set status = 'ended', ended_at = now(), ended_after = after_d, ended_reason = p_reason, updated_at = now() where id = p_series;
  return jsonb_build_object('series', p_series, 'hidden', n, 'after', after_d, 'batch', batch);
end $$;

-- Undo end_series: the series is active again and every date that end_series hid is visible again.
create or replace function public.reopen_series(p_series text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare n int;
begin
  if not public.he_series_is_admin() then raise exception 'reopen_series needs a signed-in admin'; end if;
  update public.events set is_hidden = false, hidden_reason = null, hidden_at = null, hidden_batch = null
   where recurring_group_id = p_series and hidden_batch like 'end:' || p_series || ':%';
  get diagnostics n = row_count;
  update public.event_series set status = 'active', ended_at = null, ended_after = null, ended_reason = null, updated_at = now() where id = p_series;
  return jsonb_build_object('series', p_series, 'unhidden', n);
end $$;

-- Undo any hide batch (end_series or the generated-copy cleanup). Only rows that batch hid are touched.
create or replace function public.unhide_series_batch(p_batch text)
returns integer language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare n int;
begin
  if not public.he_series_is_admin() then raise exception 'unhide_series_batch needs a signed-in admin'; end if;
  update public.events set is_hidden = false, hidden_reason = null, hidden_at = null, hidden_batch = null where hidden_batch = p_batch;
  get diagnostics n = row_count;
  return n;
end $$;

-- Umbrella info for an event's series (name, cadence, status, last real date), for the card.
create or replace function public.event_series_info(p_event_id uuid)
returns table (series_id text, name text, status text, recurring_frequency text, recurring_day_of_week int, recurring_monthly_ordinal int,
               last_real_date date, next_real_date date, occurrences bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select o.series_id, o.name, o.status, o.recurring_frequency, o.recurring_day_of_week, o.recurring_monthly_ordinal,
         o.last_real_date, o.next_real_date, o.occurrences
    from public.events e join public.series_overview o on o.series_id = e.recurring_group_id where e.id = p_event_id
$$;

-- Umbrella rows for series that already exist (legacy backfill). Writes event_series only.
do $$ declare g text; begin
  for g in select distinct recurring_group_id from public.events where coalesce(btrim(recurring_group_id), '') <> '' loop perform public.he_series_upsert(g); end loop;
end $$;

-- 8. Indexes + grants --------------------------------------------------------------------------------------------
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
grant execute on function public.event_series_info(uuid) to anon, authenticated;
grant select on public.series_overview to anon, authenticated;
grant select on public.event_series to anon, authenticated;
-- review / admin only: the generated-copy report and the actions that hide dates
grant select on public.series_generated_copies, public.series_future_occurrences to authenticated, service_role;
revoke all on function public.he_series_upsert(text) from public, anon, authenticated;
revoke all on function public.end_series(text, date, text) from public, anon;
revoke all on function public.reopen_series(text) from public, anon;
revoke all on function public.unhide_series_batch(text) from public, anon;
grant execute on function public.end_series(text, date, text), public.reopen_series(text), public.unhide_series_batch(text) to authenticated, service_role;

-- 9. Arm auto-link only for publish_event ---------------------------------------------------------------
-- If public.publish_event exists (matching / restrict-anon-publish migrations), wrap it so a user publish
-- sets he.series_auto = 'on' for the transaction. Re-running this file after 20261206 is re-applied is safe:
-- a replaced (unwrapped) publish_event is parked again and re-wrapped. Direct calls to publish_event_core
-- do not arm the trigger. A publish that carries a legacy_id is not armed. On schemas without publish_event
-- (eval/smoke) this section is a no-op.
do $wrap$
declare def text;
begin
  if to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)') is null then
    return;
  end if;
  def := pg_get_functiondef('public.publish_event(jsonb,jsonb,jsonb,jsonb)'::regprocedure);
  if def not like '%he.series_auto%' then
    if to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)') is not null then
      drop function public.publish_event_gated(jsonb, jsonb, jsonb, jsonb);
    end if;
    alter function public.publish_event(jsonb, jsonb, jsonb, jsonb) rename to publish_event_gated;
    execute $fn$
      create or replace function public.publish_event(
        p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb)
      returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
      begin
        if to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)') is null then
          raise exception 'publish_event_gated missing: re-run 20261206000000_restrict_anon_publish.sql, then this migration';
        end if;
        if nullif(btrim(p_event->>'legacy_id'), '') is null then
          perform set_config('he.series_auto', 'on', true);
        else
          perform set_config('he.series_auto', 'off', true);
        end if;
        return public.publish_event_gated(p_event, p_venue, p_people, p_corrections);
      end $$;
    $fn$;
    execute 'revoke all on function public.publish_event_gated(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated';
    execute 'grant execute on function public.publish_event(jsonb, jsonb, jsonb, jsonb) to anon, authenticated, service_role';
  end if;
end
$wrap$;
revoke all on function public.he_series_is_archived(uuid, text) from public, anon, authenticated;
revoke all on function public.he_series_may_auto_attach(uuid) from public, anon, authenticated;
