-- Staging area for the legacy import. Idempotent. Run once in the Supabase SQL editor BEFORE legacy_staging.sql.
-- Requires 20261202230000_people_venues_matching.sql to be applied first.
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

-- Not exposed through the API: RLS on, no policies, no grants to anon/authenticated.
alter table legacy.raw enable row level security;
alter table legacy.map_people enable row level security;
alter table legacy.map_venues enable row level security;
alter table legacy.text_review enable row level security;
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
    nn := public.normalize_name(part);
    continue when nn is null or nn = any(seen);
    seen := seen || nn; res := res || part;
  end loop;
  return res;
end $$;
