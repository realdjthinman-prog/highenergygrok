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

-- When events.venue is NOT NULL (live) but the staged row has no venue name, fill it:
-- live venues row (or live event) with the same normalized address, else the staged
-- venue name via venue_id, else the first segment of the address, else 'TBA'.
create or replace function legacy.event_venue_text(p_venue text, p_address text, p_venue_id text)
returns text
language plpgsql
stable
as $$
declare
  v text;
  naddr text;
  street text;
  has_fn boolean;
  has_col boolean;
begin
  v := nullif(btrim(p_venue), '');
  if v is not null then
    return v;
  end if;

  street := nullif(btrim(split_part(coalesce(p_address, ''), ',', 1)), '');
  has_fn := to_regprocedure('public.normalize_address(text)') is not null;
  has_col := exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'venues' and column_name = 'normalized_address');

  if has_fn then
    naddr := public.normalize_address(p_address);
  else
    naddr := nullif(btrim(lower(regexp_replace(coalesce(street, ''), '[^a-z0-9]+', ' ', 'g'))), '');
  end if;

  if to_regclass('public.venues') is not null and naddr is not null then
    if has_col then
      select nullif(btrim(nv.name), '') into v
        from public.venues nv
       where nullif(btrim(nv.name), '') is not null
         and nv.normalized_address is not distinct from naddr
       limit 1;
    elsif has_fn then
      select nullif(btrim(nv.name), '') into v
        from public.venues nv
       where nullif(btrim(nv.name), '') is not null
         and public.normalize_address(nv.address) is not distinct from naddr
       limit 1;
    else
      select nullif(btrim(nv.name), '') into v
        from public.venues nv
       where nullif(btrim(nv.name), '') is not null
         and (
           lower(btrim(nv.address)) = lower(btrim(p_address))
           or (street is not null and lower(btrim(split_part(coalesce(nv.address, ''), ',', 1))) = lower(street))
         )
       limit 1;
    end if;
    if v is not null then
      return v;
    end if;
  end if;

  if exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'events' and column_name = 'venue_address')
     and naddr is not null then
    if has_fn then
      select nullif(btrim(e.venue), '') into v
        from public.events e
       where nullif(btrim(e.venue), '') is not null
         and public.normalize_address(e.venue_address) is not distinct from naddr
       limit 1;
    else
      select nullif(btrim(e.venue), '') into v
        from public.events e
       where nullif(btrim(e.venue), '') is not null
         and (
           lower(btrim(e.venue_address)) = lower(btrim(p_address))
           or (street is not null and lower(btrim(split_part(coalesce(e.venue_address, ''), ',', 1))) = lower(street))
         )
       limit 1;
    end if;
    if v is not null then
      return v;
    end if;
  end if;

  if p_venue_id is not null and btrim(p_venue_id) <> '' then
    select nullif(btrim(legacy.pick(x.data, array['name', 'venue', 'title'])), '') into v
      from legacy.raw x
     where x.tbl = 'venues'
       and legacy.pick(x.data, array['id']) = p_venue_id
     limit 1;
    if v is not null then
      return v;
    end if;
  end if;

  if street is not null then
    return street;
  end if;
  return 'TBA';
end;
$$;
