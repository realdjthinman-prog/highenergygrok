-- Mirror of supabase/deploy/categories/categories.sql (NOT applied to prod until the owner OKs it; apply the deploy file, then this is recorded).
-- Event categories: event type + music genres + occasions & themes.  NOT APPLIED. Needs the user's own-words OK before it runs on
-- prod (amcigukirevotwxzjlxq). Rev 2, 2026-12-17, Connector (see /workspace/category-plan/PLAN.md). Safe to run more than once.
-- Undo: categories_undo.sql. Check (read only): categories_check.sql.
--
-- Layers
--   A. event type   events.category (one; controlled by event_types; legacy values mapped: nightlife/music -> party ...)
--   B. genres       events.genres text[] (up to 5 slugs from genre_options; base list only)
--   C. occasions    events.occasions text[] (calendar: christmas, new-years-eve, valentines ... with yearly date windows)
--      themes       events.themes text[]   (birthday, all-white, throwback ...)
--   C is filled automatically from title/description/special_details + event_date by the trigger below, unless the host
--   (or an admin) picked them by hand: occasions_source / themes_source = 'host' | 'admin' freezes the list. No edge
--   function change is needed: the flyer AI's title/description already carry the words the rules look for.
-- Reads for the main page: upcoming_occasions() (which occasion rows to show) and trending_events() (ranked ids only).
-- Nothing here deletes data. The old category values are kept in events.legacy_extra->'category_before' before mapping.

begin;

-- A. event types -----------------------------------------------------------------------------------------------------------------
create table if not exists public.event_types (
  slug   text primary key check (slug ~ '^[a-z0-9_]{1,30}$'),
  label  text not null check (length(btrim(label)) between 1 and 30),
  sort   smallint not null default 100,
  active boolean not null default true
);
insert into public.event_types (slug, label, sort) values
  ('party','Party',1), ('day_party','Day Party',2), ('brunch','Brunch',3), ('concert','Concert / Live',4), ('festival','Festival',5),
  ('cultural','Cultural / Carnival',6), ('comedy','Comedy',7), ('sports','Sports / Watch Party',8), ('food_drink','Food & Drink',9),
  ('community','Community',10), ('networking','Networking',11), ('workshop','Workshop / Class',12), ('fundraiser','Fundraiser',13),
  ('religious','Faith',14)
on conflict (slug) do nothing;
alter table public.event_types enable row level security;
drop policy if exists event_types_read on public.event_types;
create policy event_types_read on public.event_types for select to anon, authenticated using (active);
grant select on public.event_types to anon, authenticated;

-- B. genres: base list (afrobeats, amapiano, dancehall, soca, reggae already exist) + hip-hop, R&B, old-school -------------------------
alter table public.genre_options add column if not exists aliases text[] not null default '{}';
insert into public.genre_options (slug, label, sort, active) values ('hip-hop','Hip-Hop',6,true), ('rnb','R&B',7,true), ('old-school','Old School',8,true)
on conflict (slug) do nothing;
update public.genre_options set aliases = '{afro beats,afrobeat,afro fusion,afropop,naija}' where slug = 'afrobeats'  and aliases = '{}';
update public.genre_options set aliases = '{dance hall,bashment}'                       where slug = 'dancehall'  and aliases = '{}';
update public.genre_options set aliases = '{calypso}'                                    where slug = 'soca'       and aliases = '{}';
update public.genre_options set aliases = '{lovers rock,roots and culture}'              where slug = 'reggae'     and aliases = '{}';
update public.genre_options set aliases = '{ama piano}'                                  where slug = 'amapiano'   and aliases = '{}';
update public.genre_options set aliases = '{hip hop,hiphop,rap,trap}'                    where slug = 'hip-hop'    and aliases = '{}';
update public.genre_options set aliases = '{r&b,r and b,randb}'                          where slug = 'rnb'        and aliases = '{}';
update public.genre_options set aliases = '{throwback,oldies,old skool}'                 where slug = 'old-school' and aliases = '{}';

-- C1. occasions ------------------------------------------------------------------------------------------------------------------
-- anchor: 'fixed:MM-DD' | 'range:MM-DD:MM-DD' (may cross New Year) | 'nth:M:WEEKDAY(0=Sun):N(-1=last)[:OFFSET]' | 'easter'
-- An event on date d is tagged when
--   (not needs_keyword and d in [from - core_before, to + core_after])              -- the day itself (Dec 31 = NYE)
--   or (text ~ keywords and d in [from - kw_before, to + kw_after])                 -- "Christmas Bash" on Dec 3
-- for the occasion's window in d's year, the year before or the year after. "New Year Swag" in March is NOT tagged.
-- lead_days: the main page shows the occasion row from (from - lead_days) until (to). active = shown as a chip / row.
create table if not exists public.event_occasions (
  slug text primary key check (slug ~ '^[a-z0-9-]{1,30}$'),
  label text not null check (length(btrim(label)) between 1 and 40),
  anchor text not null,
  needs_keyword boolean not null default false,
  core_before smallint not null default 0, core_after smallint not null default 0,
  kw_before smallint not null default 14,  kw_after smallint not null default 2,
  lead_days smallint not null default 14,
  keywords text not null,
  sort smallint not null default 100,
  active boolean not null default true
);
insert into public.event_occasions (slug, label, anchor, needs_keyword, core_before, core_after, kw_before, kw_after, lead_days, keywords, sort, active) values
  ('christmas',            'Christmas',             'fixed:12-25',      false, 1, 0, 30, 1, 24, 'christmas|xmas|x-mas|santa|ugly sweater|holiday party|jingle|sleigh', 1, true),
  ('new-years-eve',        'New Year''s Eve',       'range:12-31:01-01',false, 1, 0, 14, 2, 21, 'new year|\mnye\M|countdown|ball drop', 2, true),
  ('valentines',           'Valentine''s',          'fixed:02-14',      false, 1, 1, 14, 2, 14, 'valentine|galentine', 3, true),
  ('ghana-independence',   'Ghana Independence',    'fixed:03-06',      true,  0, 0, 10, 5, 14, 'ghana', 4, true),
  ('easter',               'Easter',                'easter',           false, 0, 0,  7, 1, 10, 'easter', 5, true),
  ('mothers-day',          'Mother''s Day',         'nth:5:0:2',        false, 0, 0,  7, 0, 10, 'mother.?s day|for the moms', 6, true),
  ('memorial-day',         'Memorial Day Weekend',  'nth:5:1:-1',       false, 3, 0,  7, 0, 10, 'memorial day', 7, true),
  ('juneteenth',           'Juneteenth',            'fixed:06-19',      false, 0, 0,  7, 3, 10, 'juneteenth', 8, true),
  ('fathers-day',          'Father''s Day',         'nth:6:0:3',        false, 0, 0,  7, 0, 10, 'father.?s day|for the dads', 9, true),
  ('july-4th',             'July 4th',              'fixed:07-04',      false, 1, 1,  7, 3, 14, '4th of july|fourth of july|july 4|independence day|fireworks', 10, true),
  ('carnival-season',      'Carnival Season',       'range:07-01:09-08',true,  0, 0,200,160, 21, 'carnival|caribana|j.?ouvert|\mfete\M|\mmas band|crop over|kadooment|road march', 11, true),
  ('jamaica-independence', 'Jamaica Independence',  'fixed:08-06',      true,  0, 0, 10, 5, 14, 'jamaica.{0,40}independence|independence.{0,40}jamaica|emancipendence', 12, true),
  ('labor-day',            'Labor Day Weekend',     'nth:9:1:1',        false, 3, 0,  7, 0, 10, 'labou?r day', 13, true),
  ('halloween',            'Halloween',             'fixed:10-31',      false, 0, 0, 10, 2, 14, 'halloween|costume|haunted|spooky', 14, true),
  ('thanksgiving',         'Thanksgiving Weekend',  'nth:11:4:4',       false, 1, 3,  7, 3, 10, 'thanksgiving|friendsgiving|black wednesday', 15, true),
  ('black-friday',         'Black Friday',          'nth:11:4:4:1',     true,  0, 0,  2, 2,  7, 'black friday', 16, false),
  ('super-bowl',           'Super Bowl',            'nth:2:0:2',        true,  0, 0,  3, 1,  7, 'super ?bowl|big game', 17, false),
  ('spring-break',         'Spring Break',          'range:03-01:04-15',true,  0, 0,  0, 0, 14, 'spring break', 18, false)
on conflict (slug) do nothing;
alter table public.event_occasions enable row level security;
drop policy if exists event_occasions_read on public.event_occasions;
create policy event_occasions_read on public.event_occasions for select to anon, authenticated using (true);
grant select on public.event_occasions to anon, authenticated;

-- C2. themes (no date; keyword rules). active = shown as a chip / row; tagging happens either way ---------------------------------
create table if not exists public.event_themes (
  slug text primary key check (slug ~ '^[a-z0-9-]{1,30}$'),
  label text not null check (length(btrim(label)) between 1 and 40),
  keywords text not null,
  sort smallint not null default 100,
  active boolean not null default true
);
insert into public.event_themes (slug, label, keywords, sort, active) values
  ('birthday',     'Birthday Bash',      'birthday|b-day|\mbday\M|born ?day', 1, true),
  ('throwback',    'Throwback / 90s',    'throwback|old ?s(c|k)hool|\m[89]0.?s\M|oldies|retro', 2, true),
  ('anniversary',  'Anniversary / Launch','anniversary|grand opening|launch party', 3, true),
  ('all-white',    'All White',          'all white|all-white|white party|white affair', 4, true),
  ('sneaker-ball', 'Sneaker Ball',       'sneaker', 5, true),
  ('cookout',      'Cookout / Picnic',   'cookout|picnic|\mbbq\M|barbecue', 6, true),
  ('boat-party',   'Boat Party',         'boat|cruise|yacht', 7, true),
  ('all-black',    'All Black',          'all black|black affair|black party', 8, true),
  ('sound-clash',  'Sound Clash',        'sound ?clash|\mclash\M|dj battle|battle of', 9, true),
  ('ladies-night', 'Ladies Night',       'ladies.{0,12}(night|free)|girls.? night', 10, true),
  ('pajama',       'Pajama / Lingerie',  'pajama|pyjama|\mpj party|lingerie', 11, false),
  ('masquerade',   'Masquerade',         'masquerade|mask(ed)? ball', 12, false)
on conflict (slug) do nothing;
alter table public.event_themes enable row level security;
drop policy if exists event_themes_read on public.event_themes;
create policy event_themes_read on public.event_themes for select to anon, authenticated using (true);
grant select on public.event_themes to anon, authenticated;

-- columns ------------------------------------------------------------------------------------------------------------------------
alter table public.events add column if not exists genres text[] not null default '{}';
alter table public.events add column if not exists genres_source text check (genres_source in ('keyword','ai','host','admin'));
alter table public.events add column if not exists occasions text[] not null default '{}';
alter table public.events add column if not exists occasions_source text check (occasions_source in ('auto','host','admin'));
alter table public.events add column if not exists themes text[] not null default '{}';
alter table public.events add column if not exists themes_source text check (themes_source in ('auto','host','admin'));
alter table public.events add column if not exists category_locked boolean not null default false;
-- the events table has per-column read grants (20261231000001_data_lockdown_events.sql): the new columns must be granted too
grant select (genres, genres_source, occasions, occasions_source, themes, themes_source, category_locked) on public.events to anon, authenticated;
create index if not exists events_genres_gin    on public.events using gin (genres);
create index if not exists events_occasions_gin on public.events using gin (occasions);
create index if not exists events_themes_gin    on public.events using gin (themes);
create index if not exists events_category_idx  on public.events (category) where status = 'active';

-- date helpers ------------------------------------------------------------------------------------------------------------------
create or replace function public.he_easter(y int) returns date language plpgsql immutable set search_path = public, pg_temp as $$
declare a int := y % 19; b int := y / 100; c int := y % 100; d int; e int; f int; g int; h int; i int; k int; l int; m int; mo int; dy int;
begin
  d := b / 4; e := b % 4; f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30; i := c / 4; k := c % 4;
  l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  mo := (h + l - 7 * m + 114) / 31; dy := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(y, mo, dy);
end $$;

create or replace function public.he_nth_weekday(y int, mo int, wd int, n int) returns date language plpgsql immutable set search_path = public, pg_temp as $$
declare first date := make_date(y, mo, 1); last date := (make_date(y, mo, 1) + interval '1 month - 1 day')::date;
begin
  if n > 0 then return first + ((wd - extract(dow from first)::int + 7) % 7) + (n - 1) * 7; end if;
  return last - ((extract(dow from last)::int - wd + 7) % 7);
end $$;

-- An occasion's window [from, to] in year y (a range that crosses New Year ends in y + 1).
create or replace function public.he_occasion_window(p_anchor text, y int, out d_from date, out d_to date)
language plpgsql immutable set search_path = public, pg_temp as $$
declare p text[] := string_to_array(p_anchor, ':');
begin
  if p[1] = 'fixed' then d_from := to_date(y || '-' || p[2], 'YYYY-MM-DD'); d_to := d_from;
  elsif p[1] = 'range' then
    d_from := to_date(y || '-' || p[2], 'YYYY-MM-DD'); d_to := to_date(y || '-' || p[3], 'YYYY-MM-DD');
    if d_to < d_from then d_to := d_to + interval '1 year'; end if;
  elsif p[1] = 'nth' then
    d_from := public.he_nth_weekday(y, p[2]::int, p[3]::int, p[4]::int) + coalesce(p[5]::int, 0); d_to := d_from;
  elsif p[1] = 'easter' then d_from := public.he_easter(y); d_to := d_from;
  end if;
end $$;

-- Occasion slugs for an event's text + date (the rules described above).
create or replace function public.he_auto_occasions(p_text text, p_day date) returns text[] language sql stable set search_path = public, pg_temp as $$
  select coalesce(array_agg(o.slug order by o.sort), '{}') from public.event_occasions o
  where p_day is not null and exists (
    select 1 from generate_series(extract(year from p_day)::int - 1, extract(year from p_day)::int + 1) y
    cross join lateral public.he_occasion_window(o.anchor, y) w
    where (not o.needs_keyword and p_day between w.d_from - o.core_before and w.d_to + o.core_after)
       or (lower(coalesce(p_text,'')) ~ o.keywords and p_day between w.d_from - o.kw_before and w.d_to + o.kw_after))
$$;

create or replace function public.he_auto_themes(p_text text) returns text[] language sql stable set search_path = public, pg_temp as $$
  select coalesce(array_agg(t.slug order by t.sort), '{}') from public.event_themes t where lower(coalesce(p_text,'')) ~ t.keywords
$$;

grant execute on function public.he_auto_occasions(text, date) to authenticated;   -- the Create/Edit picker previews the same rules
grant execute on function public.he_auto_themes(text) to authenticated;

-- normalize + auto-tag on every write ------------------------------------------------------------------------------------------------
create or replace function public.he_norm_category(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case lower(btrim(coalesce(p,'')))
    when '' then null when 'other' then null
    when 'nightlife' then 'party' when 'music' then 'party' when 'live' then 'party' when 'promo' then 'party'
    when 'day party' then 'day_party' when 'picnic' then 'day_party'
    when 'game_night' then 'community' when 'food' then 'food_drink' when 'arts_culture' then 'cultural'
    else lower(btrim(p)) end
$$;

create or replace function public.he_events_categories_trg() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare txt text := concat_ws(' ', new.title, new.special_details, new.description);
        dday date := (new.event_date at time zone 'UTC')::date;   -- event_date holds the local day at 00:00 UTC
begin
  new.category := public.he_norm_category(new.category);
  if new.category is not null and not exists (select 1 from public.event_types t where t.slug = new.category) then new.category := null; end if;
  new.genres := coalesce((
    select array_agg(g order by first_at) from (
      select g, min(ord) first_at from unnest(coalesce(new.genres,'{}')) with ordinality u(raw, ord)
      cross join lateral (select o.slug g from public.genre_options o
                          where o.slug = lower(btrim(u.raw)) or lower(btrim(u.raw)) = any(o.aliases) limit 1) m
      group by g order by min(ord) limit 5) x), '{}');
  if coalesce(new.occasions_source, 'auto') = 'auto' then
    new.occasions := public.he_auto_occasions(txt, dday); new.occasions_source := 'auto';
  else
    new.occasions := coalesce((select array_agg(o.slug order by o.sort) from public.event_occasions o where o.slug = any(new.occasions)), '{}');
  end if;
  if coalesce(new.themes_source, 'auto') = 'auto' then
    new.themes := public.he_auto_themes(txt); new.themes_source := 'auto';
  else
    new.themes := coalesce((select array_agg(t.slug order by t.sort) from public.event_themes t where t.slug = any(new.themes)), '{}');
  end if;
  return new;
end $$;
drop trigger if exists events_categories on public.events;
create trigger events_categories before insert or update of category, genres, occasions, occasions_source, themes, themes_source,
  title, description, special_details, event_date on public.events
  for each row execute function public.he_events_categories_trg();

-- main page reads ------------------------------------------------------------------------------------------------------------------
-- Occasions whose row should show on p_day: [from - lead_days, to]. Active only. -> slug, label, d_from, d_to, show_from
create or replace function public.upcoming_occasions(p_day date default (now() at time zone 'America/Detroit')::date)
returns table (slug text, label text, d_from date, d_to date, show_from date)
language sql stable set search_path = public, pg_temp as $$
  select o.slug, o.label, w.d_from, w.d_to, w.d_from - o.lead_days
  from public.event_occasions o
  cross join lateral generate_series(extract(year from p_day)::int - 1, extract(year from p_day)::int) y
  cross join lateral public.he_occasion_window(o.anchor, y) w
  where o.active and p_day between w.d_from - o.lead_days and w.d_to
  order by w.d_from, o.sort
$$;
grant execute on function public.upcoming_occasions(date) to anon, authenticated;

-- Trending: upcoming public events ranked by recent interest. Returns ids and rank only (no counts: reservations are private).
-- Signals that exist today: reservations (party_size, created_at), user_calendar_entries (created_at), share_touches (touched_at).
-- Page views are only in Vercel Analytics (not in the database), so they are not used.
create or replace function public.trending_events(p_days int default 14, p_limit int default 12)
returns table (event_id uuid, rank int)
language sql stable security definer set search_path = public, pg_temp as $$
  with live as (
    select e.id from public.events e
    where e.status = 'active' and coalesce(e.is_hidden, false) = false and e.removed_at is null and coalesce(e.is_discontinued, false) = false
      and coalesce(e.ends_at, e.starts_at, e.event_date + interval '1 day') >= now()
  ), s as (
    select l.id,
      3 * coalesce((select sum(r.party_size) from public.reservations r where r.event_id = l.id and r.created_at > now() - make_interval(days => p_days)), 0)
    + 2 * (select count(*) from public.user_calendar_entries c where c.event_id = l.id and c.created_at > now() - make_interval(days => p_days))
    + 1 * (select count(*) from public.share_touches t where t.event_id = l.id and t.touched_at > now() - make_interval(days => p_days)) as score
    from live l
  )
  select id, (row_number() over (order by score desc, id))::int from s where score > 0 order by score desc, id limit least(greatest(p_limit, 1), 50)
$$;
revoke all on function public.trending_events(int, int) from public;
grant execute on function public.trending_events(int, int) to anon, authenticated;

-- Edit can save the new columns (Create's publish payload writes the same keys) ----------------------------------------------------
create or replace function public.he_editable_columns() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['title','description','venue','venue_address','city','state','event_date','reserve_pay_later','rsvp_enabled','rsvp_capacity',
               'rsvp_perk','end_date','event_dates','start_time','end_time','raw_date_text','event_tz','starts_at','ends_at','ticket_url',
               'ticket_link_code','promoter','age_restriction','dress_code','category','ticket_pricing_tiers','ticketing_mode','performers',
               'hosts','sponsors','ig_tags','genre_tags','genres','genres_source','occasions','occasions_source','themes','themes_source',
               'needs_review','status','venue_id']
$$;
-- (the LIVE list read on 2026-12-17 plus the new keys; re-read it right before applying in case it changed)

-- follow a category ----------------------------------------------------------------------------------------------------------------
alter table public.user_follows drop constraint if exists user_follows_kind_check;
alter table public.user_follows add constraint user_follows_kind_check
  check (kind = any (array['entertainer','venue','promoter','genre','event_type','occasion','theme']));
-- target_key check is '^[a-z0-9]{1,120}$': store slugs without dashes/underscores (new-years-eve -> newyearseve)

-- backfill (keywords only; free) ------------------------------------------------------------------------------------------------------
update public.events set legacy_extra = coalesce(legacy_extra,'{}'::jsonb) || jsonb_build_object('category_before', category)
  where category is not null and not (coalesce(legacy_extra,'{}'::jsonb) ? 'category_before');
-- runs the trigger on every row: category mapped, occasions + themes auto-tagged
update public.events set category = category, occasions_source = coalesce(occasions_source, 'auto'), themes_source = coalesce(themes_source, 'auto');

with t as (select id, lower(concat_ws(' ', title, category, special_details, description)) s from public.events where genres = '{}')
update public.events e set genres = x.g, genres_source = 'keyword'
from (select id, array_remove(array[
        case when s ~ 'afro[ -]*beats?|afro[ -]*(fusion|pop|swing)|\mnaija\M' then 'afrobeats' end,
        case when s ~ 'dance[ -]*hall|bashment' then 'dancehall' end,
        case when s ~ '\msoca\M|calypso' then 'soca' end,
        case when s ~ 'reggae|lovers[ -]+rock|roots[ -]+(and|&|n)[ -]+culture' then 'reggae' end,
        case when s ~ 'ama[ -]*piano' then 'amapiano' end,
        case when s ~ 'hip[ -]*hop' then 'hip-hop' end,
        case when s ~ 'r&b|\mrnb\M' then 'rnb' end,
        case when s ~ 'old[ -]*s(c|k)hool|throwback|oldies' then 'old-school' end], null) g from t) x
where e.id = x.id and cardinality(x.g) > 0;

commit;

-- self-check (read only)
select category, count(*) from public.events group by 1 order by 2 desc;
select 'genre' layer, g, count(*) from public.events, unnest(genres) g group by 1, 2
union all select 'occasion', g, count(*) from public.events, unnest(occasions) g group by 1, 2
union all select 'theme', g, count(*) from public.events, unnest(themes) g group by 1, 2 order by 1, 3 desc;
