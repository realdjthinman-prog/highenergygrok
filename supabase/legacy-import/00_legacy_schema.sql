-- Staging area for the legacy import. Idempotent. Run once in the Supabase SQL editor BEFORE legacy_staging.sql.
-- Prereq: 20261203090000_he_people_venues_schema.sql (people/venues) and 20261203000000_events_legacy_columns.sql (events.legacy_id) when those tables are referenced.
create schema if not exists legacy;

create table if not exists legacy.raw (            -- every legacy row as jsonb, loaded by legacy_staging.sql
  tbl text not null, row_no integer not null, data jsonb not null, primary key (tbl, row_no));
create table if not exists legacy.map_people (     -- legacy artist key ('artists:12') -> new person (merged duplicates share one person)
  legacy_key text primary key, person_id uuid not null references public.people(id) on delete cascade);
create table if not exists legacy.map_venues (
  legacy_key text primary key, venue_id uuid not null references public.venues(id) on delete cascade);
create table if not exists legacy.text_review (    -- ambiguous names from events.promoter/performers text: a human may want to merge these
  id bigserial primary key, event_ref text, role text, raw_name text, best_candidate uuid, candidates jsonb,
  created_at timestamptz not null default now());
create table if not exists legacy.import_errors (  -- per-row failures from 15_load_legacy_events.sql (the rest of the import continues)
  id bigserial primary key,
  occurred_at timestamptz not null default now(),
  tbl text not null default 'events',
  stage text,                 -- adopt | insert | media | run_report
  legacy_id text,
  slug text,
  constraint_name text,
  sqlstate_code text,
  message text,
  detail text,
  data jsonb);

-- Not exposed through the API: RLS on, no policies, no grants to anon/authenticated.
alter table legacy.raw enable row level security;
alter table legacy.map_people enable row level security;
alter table legacy.map_venues enable row level security;
alter table legacy.text_review enable row level security;
alter table legacy.import_errors enable row level security;
revoke all on schema legacy from anon, authenticated;
revoke all on all tables in schema legacy from anon, authenticated;

-- pick(row, candidate keys): first non-empty value whose key matches loosely (case/underscores ignored)
create or replace function legacy.pick(j jsonb, keys text[]) returns text language sql immutable as $$
  select nullif(btrim(v.value), '') from (
    select k.ord, e.value from unnest(keys) with ordinality k(key, ord)
    join lateral (select value from jsonb_each_text(j) where lower(replace(key, '_', '')) = lower(replace(k.key, '_', ''))) e on true
  ) v where nullif(btrim(v.value), '') is not null order by v.ord limit 1
$$;

-- safe casts (junk -> null instead of aborting the whole import)
create or replace function legacy.to_float(t text) returns double precision language sql immutable as $$
  select case when t ~ '^\s*-?\d+(\.\d+)?\s*$' then t::double precision end $$;
create or replace function legacy.to_int(t text) returns integer language sql immutable as $$
  select case when t ~ '^\s*-?\d{1,9}\s*$' then t::integer end $$;
create or replace function legacy.to_ts(t text) returns timestamptz language plpgsql immutable as $$
begin return t::timestamptz; exception when others then return null; end $$;

create or replace function legacy.try_jsonb(t text) returns jsonb language plpgsql immutable as $$
begin return t::jsonb; exception when others then return null; end $$;

-- role_from_text('Promoter') -> promoter | 'Host' -> host | anything else -> entertainer
create or replace function legacy.role_from_text(t text) returns text language sql immutable as $$
  select case when lower(coalesce(t,'')) ~ 'promot|organi[sz]er' then 'promoter'
              when lower(coalesce(t,'')) ~ '(^|[^a-z])(host|emcee)([^a-z]|$)' then 'host' else 'entertainer' end $$;

-- split_names('DJ A & DJ B, MC C feat. D') -> {DJ A,DJ B,MC C,D}. Heuristic; the loader first tries the WHOLE string
-- as a known person so "Earth, Wind & Fire" survives if it is already in people.
create or replace function legacy.split_names(t text) returns text[] language plpgsql immutable as $$
declare s text; part text; res text[] := '{}'; seen text[] := '{}'; nn text;
begin
  if t is null then return res; end if;
  s := btrim(t);
  if s ~* '^\s*(tba|tbd|tbc|n/?a|none|null|various( artists)?|-+|\?+)\s*$' then return res; end if;
  if s ~ '^\[' then                                              -- JSON array stored as text: ["A","B"]
    declare j jsonb := legacy.try_jsonb(s); el text;
    begin
      if j is not null and jsonb_typeof(j) = 'array' then
        for el in select case when jsonb_typeof(x) = 'object' then coalesce(x->>'name', x->>'title') else x #>> '{}' end from jsonb_array_elements(j) x loop
          res := res || legacy.split_names(el);
        end loop;
        return res;
      end if;
    end;
  end if;
  s := regexp_replace(t, '[\r\n]+', '|', 'g');
  s := regexp_replace(s, '\s*[;•·|]+\s*', '|', 'g');
  s := regexp_replace(s, ',\s*(jr|sr|ii|iii|iv)\.?(\s|$)', ' \1\2', 'gi');                 -- keep "Name, Jr."
  s := regexp_replace(s, '\s+(x|vs\.?|b2b|w/|with|feat\.?|ft\.?|featuring|presents?|and|&)\s+', '|', 'gi');
  s := regexp_replace(s, '\s*[&+]\s*', '|', 'g');
  s := regexp_replace(s, '\s+/\s+', '|', 'g');
  s := regexp_replace(s, '\s*,\s*', '|', 'g');
  foreach part in array string_to_array(s, '|') loop
    part := btrim(regexp_replace(part, '^[\s\-–—:.]+|[\s\-–—:.]+$', '', 'g'));
    continue when length(part) < 2;
    continue when lower(part) ~ '^(live music|open bar|special guests?|guests?|more|and more|tba|tbd|food|free entry|surprise guests?)$';
    nn := nullif(btrim(regexp_replace(lower(part), '[^[:alnum:]]+', ' ', 'g')), '');   -- self-contained (no dependency on the matching migration)
    continue when nn is null or nn = any(seen);
    seen := seen || nn; res := res || part;
  end loop;
  return res;
end $$;

-- ═════════════ events / flyers helpers (used by 15_load_legacy_events.sql) ═════════════
create table if not exists legacy.settings (key text primary key, value text not null);
alter table legacy.settings enable row level security;
revoke all on legacy.settings from anon, authenticated;
-- Where the OLD site's relative flyer paths (/storage/flyers/x.jpg, /objects/uploads/<id>) are served from.
-- The old app answers those paths with a 302 to a short-lived signed Google Cloud Storage URL, so we store the
-- old site's own address, never the signed link. Change this row if the old site moves.
insert into legacy.settings (key, value) values ('flyer_origin', 'https://highenergy.app') on conflict (key) do nothing;
insert into legacy.settings (key, value) values ('default_tz', 'America/Detroit') on conflict (key) do nothing;

-- normalize_flyer_url(raw): gs://b/o -> https://storage.googleapis.com/b/o ; relative old-site paths -> flyer_origin + path ;
-- dead dev hosts (*.replit.dev / *.repl.co) -> flyer_origin + their path ; '/objects//objects/x' -> '/objects/x' ; '/flyers/x' -> '/storage/flyers/x'.
-- Absolute https URLs are kept as they are. Never returns a signed URL it created itself.
create or replace function legacy.normalize_flyer_url(raw text) returns text language plpgsql stable as $$
declare u text := nullif(btrim(coalesce(raw, '')), ''); origin text; path text;
begin
  if u is null then return null; end if;
  select value into origin from legacy.settings where key = 'flyer_origin';
  origin := regexp_replace(coalesce(origin, 'https://highenergy.app'), '/+$', '');
  if u ~* '^gs://' then return 'https://storage.googleapis.com/' || regexp_replace(u, '^gs://', '', 'i'); end if;
  if u ~* '^https?://[^/]*(\.replit\.dev|\.repl\.co|\.replit\.app)(/|$)' then
    path := regexp_replace(u, '^https?://[^/]+', '');
    if path ~ '^/(objects|storage|flyers)/' then u := path; else return u; end if;
  end if;
  if u ~* '^https?://' then return regexp_replace(u, '(https?://[^/]+)/objects//objects/', '\1/objects/'); end if;
  u := regexp_replace(u, '^/objects//objects/', '/objects/');
  u := regexp_replace(u, '^/flyers/', '/storage/flyers/');
  if left(u, 1) <> '/' then u := '/' || u; end if;
  return origin || u;
end $$;

create or replace function legacy.norm_title(t text) returns text language sql immutable as $$
  select nullif(btrim(regexp_replace(lower(coalesce(t, '')), '[^[:alnum:]]+', ' ', 'g')), '');
$$;
create or replace function legacy.flyer_key(u text) returns text language sql immutable as $$
  select nullif(lower(regexp_replace(regexp_replace(coalesce(u, ''), '[?#].*$', ''), '^.*/', '')), '');
$$;
create or replace function legacy.plan_event_adoptions()
returns table (
  dump_id text, row_no int, dump_title text, dump_date date, dump_slug text, dump_flyer text,
  live_id text, live_slug text, live_title text, live_flyer text, plan text, reason text
) language sql stable as $$
  with 
dump as (
  select r.row_no,
         legacy.pick(r.data, array['id']) as dump_id,
         legacy.pick(r.data, array['title']) as title,
         legacy.norm_title(legacy.pick(r.data, array['title'])) as ntitle,
         case when left(legacy.pick(r.data, array['date','event_date']), 10) ~ '^\d{4}-\d{2}-\d{2}'
              then left(legacy.pick(r.data, array['date','event_date']), 10)::date end as dt,
         legacy.pick(r.data, array['slug']) as slug,
         legacy.pick(r.data, array['flyer_url']) as flyer_raw,
         legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])) as flyer_norm,
         legacy.flyer_key(coalesce(legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])), legacy.pick(r.data, array['flyer_url']))) as fkey
    from legacy.raw r
   where r.tbl = 'events' and legacy.pick(r.data, array['id']) is not null
),
live as (
  select e.id::text as live_id, e.legacy_id, e.title,
         legacy.norm_title(e.title) as ntitle,
         e.event_date as dt, e.slug, e.flyer_url,
         legacy.normalize_flyer_url(e.flyer_url) as flyer_norm,
         legacy.flyer_key(coalesce(legacy.normalize_flyer_url(e.flyer_url), e.flyer_url)) as fkey
    from public.events e
),
already as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'already_imported'::text as plan, 'legacy_id already set'::text as reason
    from dump d
    join live e on e.legacy_id = d.dump_id
),
slug_cand as (
  select d.dump_id, e.live_id, d.row_no,
         row_number() over (partition by e.live_id order by d.row_no, d.dump_id) as rn_live,
         row_number() over (partition by d.dump_id order by e.live_id) as rn_dump
    from dump d
    join live e on e.slug is not null and d.slug is not null and e.slug = d.slug and e.legacy_id is null
   where not exists (select 1 from already a where a.dump_id = d.dump_id)
),
slug_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_slug'::text as plan, 'matched_existing_by_slug'::text as reason
    from slug_cand s
    join dump d on d.dump_id = s.dump_id
    join live e on e.live_id = s.live_id
   where s.rn_live = 1 and s.rn_dump = 1
),
taken as (
  select dump_id, live_id from already
  union all
  select dump_id, live_id from slug_hit
),
td_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
   where not exists (select 1 from taken t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken t where t.live_id = l.live_id)
),
td_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date'::text as plan, 'matched_existing_by_title_date'::text as reason
    from td_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
taken2 as (
  select dump_id, live_id from taken
  union all
  select dump_id, live_id from td_hit
),
fly_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
     and (
          (d.fkey is not null and d.fkey = l.fkey)
       or (d.flyer_norm is not null and l.flyer_norm is not null and d.flyer_norm = l.flyer_norm)
     )
   where not exists (select 1 from taken2 t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken2 t where t.live_id = l.live_id)
),
fly_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date_flyer'::text as plan, 'matched_existing_by_title_date_flyer'::text as reason
    from fly_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1
),
taken3 as (
  select dump_id, live_id from taken2
  union all
  select dump_id, live_id from fly_hit
),
tied_keys as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by d.ntitle, d.dt, coalesce(d.fkey, '') order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by l.ntitle, l.dt, coalesce(l.fkey, '') order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
     and d.fkey is not null and d.fkey = l.fkey
   where not exists (select 1 from taken3 t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken3 t where t.live_id = l.live_id)
),
tied_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date_tied'::text as plan, 'matched_existing_by_title_date_tied'::text as reason
    from tied_keys c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl
),
taken4 as (
  select dump_id, live_id from taken3
  union all
  select dump_id, live_id from tied_hit
),
tied_td as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by d.ntitle, d.dt order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by l.ntitle, l.dt order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null
     and d.ntitle is not null and d.dt is not null
     and l.ntitle = d.ntitle and l.dt = d.dt
     and d.fkey is null and l.fkey is null
   where not exists (select 1 from taken4 t where t.dump_id = d.dump_id)
     and not exists (select 1 from taken4 t where t.live_id = l.live_id)
),
tied_td_hit as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.flyer_url as live_flyer,
         'adopt_by_title_date_tied'::text as plan, 'matched_existing_by_title_date_tied'::text as reason
    from tied_td c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl
),
plan as (
  select * from already
  union all select * from slug_hit
  union all select * from td_hit
  union all select * from fly_hit
  union all select * from tied_hit
  union all select * from tied_td_hit
  union all
  select d.dump_id, d.row_no, d.title, d.dt, d.slug, d.flyer_raw,
         null::text, null::text, null::text, null::text,
         'will_insert'::text, 'no_live_row_remains'::text
    from dump d
   where not exists (select 1 from taken4 t where t.dump_id = d.dump_id)
     and not exists (select 1 from tied_td_hit h where h.dump_id = d.dump_id)
)

  select p.dump_id, p.row_no, p.dump_title, p.dump_date, p.dump_slug, p.dump_flyer,
         p.live_id, p.live_slug, p.live_title, p.live_flyer, p.plan, p.reason
    from plan p;
$$;

-- flyer_url_flags(raw): why a URL may break. signed_url = expires (X-Goog-*, Signature, Expires); gs_scheme = needs https
-- rewrite AND a public bucket; dev_host = dead Replit dev domain; relative = served only by the old site;
-- private_object = /objects/... (private bucket folder, only the old site can sign it)
create or replace function legacy.flyer_url_flags(raw text) returns text[] language sql immutable as $$
  select array_remove(array[
    case when raw ~* '(X-Goog-Signature|X-Goog-Expires|[?&]Signature=|[?&]Expires=)' then 'signed_url' end,
    case when raw ~* '^gs://' then 'gs_scheme' end,
    case when raw ~* '\.(replit\.dev|repl\.co|replit\.app)' then 'dev_host' end,
    case when raw ~ '^/' then 'relative' end,
    case when raw ~* '(^|https?://[^/]+)/objects/' then 'private_object' end,
    case when raw ~ '/objects//objects/' then 'doubled_path' end], null)
$$;

-- parse_time('9:00 PM') -> '21:00' ; '22:00' -> '22:00' ; 'TBD'/'' -> null. First time in strings like '10pm - 2am'.
create or replace function legacy.parse_time(t text) returns text language plpgsql immutable as $$
declare m text[]; h int; mi int;
begin
  if t is null then return null; end if;
  m := regexp_match(lower(btrim(t)), '^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?');
  if m is null then return null; end if;
  h := m[1]::int; mi := coalesce(m[2], '0')::int;
  if mi > 59 or h > 24 then return null; end if;
  if m[3] is not null then
    if h < 1 or h > 12 then return null; end if;
    if m[3] like 'p%' and h < 12 then h := h + 12; elsif m[3] like 'a%' and h = 12 then h := 0; end if;
  end if;
  if h = 24 then h := 0; end if;
  return lpad(h::text, 2, '0') || ':' || lpad(mi::text, 2, '0');
end $$;

create or replace function legacy.state_abbr(s text) returns text language sql immutable as $$
  select case when s is null then null when length(btrim(s)) = 2 then upper(btrim(s))
    else coalesce((select a from (values ('michigan','MI'),('ohio','OH'),('ontario','ON'),('illinois','IL'),('indiana','IN'),('georgia','GA'),('florida','FL'),
      ('new york','NY'),('texas','TX'),('california','CA'),('pennsylvania','PA'),('wisconsin','WI')) v(n, a) where n = lower(btrim(s))), btrim(s)) end $$;
