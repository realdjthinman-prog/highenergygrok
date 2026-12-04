-- High Energy Events rebuild: people / venues / event_people migration schema
-- Idempotent: safe to run more than once. Apply BEFORE seed.sql.
-- NOTE: existing tables with the same names but a different shape are only extended
-- (add column if not exists), never dropped.

create extension if not exists pg_trgm;
create extension if not exists pgcrypto;   -- gen_random_uuid()

-- ------------------------------------------------------------------ people
create table if not exists public.people (
  id               uuid primary key default gen_random_uuid(),
  legacy_user_id   text,                       -- primary's original users.id
  legacy_user_ids  text[] not null default '{}', -- primary + every merged users.id (idempotent upserts)
  name             text not null,
  normalized_name  text,                       -- lowercase, accents stripped, punctuation collapsed, leading DJ/MC/VDJ stripped
  aliases          text[] not null default '{}',
  ig_handle        text,                       -- lowercase, no @
  primary_type     text,
  roles            text[] not null default '{}',
  image_url        text,
  bio              text,
  city             text,
  state            text,
  hometown         text,
  socials          jsonb not null default '{}'::jsonb,
  verified         boolean not null default false,
  name_source      text,                       -- display_name | name_parts | role_signal | merge_history | placeholder
  type_source      text,                       -- sub_category | role_signal | name_heuristic | role | default
  needs_review     boolean not null default false,
  legacy_created_at timestamptz,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.people add column if not exists legacy_user_id text;
alter table public.people add column if not exists legacy_user_ids text[] not null default '{}';
alter table public.people add column if not exists name_source text;
alter table public.people add column if not exists type_source text;
alter table public.people add column if not exists needs_review boolean not null default false;
alter table public.people add column if not exists hometown text;
alter table public.people add column if not exists legacy_created_at timestamptz;
alter table public.people add column if not exists updated_at timestamptz not null default now();
alter table public.people drop constraint if exists people_primary_type_check;
alter table public.people add constraint people_primary_type_check check (primary_type is null or primary_type in
  ('dj','mc','singer','rapper','live_band','sound_system','artist','host','promoter','sponsor'));
create unique index if not exists people_legacy_user_id_key on public.people (legacy_user_id);   -- ON CONFLICT target for seed.sql
create unique index if not exists people_ig_handle_key on public.people (ig_handle) where ig_handle is not null;
create index if not exists people_normalized_name_trgm on public.people using gin (normalized_name gin_trgm_ops);
create index if not exists people_aliases_gin on public.people using gin (aliases);
create index if not exists people_roles_gin on public.people using gin (roles);
create index if not exists people_legacy_user_ids_gin on public.people using gin (legacy_user_ids);

-- ------------------------------------------------------------------ venues
create table if not exists public.venues (
  id                uuid primary key default gen_random_uuid(),
  legacy_ids        text[] not null default '{}',   -- every old venue id merged into this row
  name              text not null,
  normalized_name   text,
  aliases           text[] not null default '{}',
  address           text,                           -- full, rebuilt: "street, City, ST zip"
  address_raw       text,                           -- as stored in the old system
  street_number     text,
  street_normalized text,                           -- e.g. 'w vernon hwy', 's erie st'
  city              text,
  state             text,
  zip               text,
  timezone          text,
  socials           jsonb not null default '{}'::jsonb,
  phone             text,
  website           text,
  logo_url          text,
  bio               text,
  lat               double precision,               -- NULL until geocoded
  lng               double precision,
  place_id          text,
  verified          boolean not null default false,
  inferred_fields   text[] not null default '{}',   -- fields filled by inference, not from source (city/state)
  address_missing   boolean not null default false, -- source address was 'Address TBD' / empty
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
alter table public.venues add column if not exists legacy_ids text[] not null default '{}';
alter table public.venues add column if not exists address_raw text;
alter table public.venues add column if not exists inferred_fields text[] not null default '{}';
alter table public.venues add column if not exists address_missing boolean not null default false;
alter table public.venues add column if not exists updated_at timestamptz not null default now();
create index if not exists venues_normalized_name_trgm on public.venues using gin (normalized_name gin_trgm_ops);
create index if not exists venues_aliases_gin on public.venues using gin (aliases);
create index if not exists venues_legacy_ids_gin on public.venues using gin (legacy_ids);
create index if not exists venues_street_idx on public.venues (street_number, street_normalized, city);
create unique index if not exists venues_place_id_key on public.venues (place_id) where place_id is not null;

create table if not exists public.venue_id_map (
  legacy_venue_id text primary key,
  venue_id        uuid not null references public.venues(id) on delete cascade
);

-- ------------------------------------------------------------------ event links
-- events are loaded separately (events.json). legacy_event_id is kept as text; event_id is filled by the relink step below.
create table if not exists public.event_people (
  id                    uuid primary key default gen_random_uuid(),
  legacy_participant_id text,
  legacy_event_id       text,
  event_id              uuid,
  person_id             uuid not null references public.people(id) on delete cascade,
  role                  text not null check (role in ('entertainer','promoter','sponsor','host')),
  status                text,
  billing_order         int,
  raw_name              text,
  created_at            timestamptz not null default now()
);
alter table public.event_people add column if not exists legacy_participant_id text;
alter table public.event_people add column if not exists legacy_event_id text;
alter table public.event_people add column if not exists status text;
create unique index if not exists event_people_legacy_participant_key on public.event_people (legacy_participant_id);
create unique index if not exists event_people_event_person_role_key on public.event_people (event_id, person_id, role) where event_id is not null;
create index if not exists event_people_legacy_event_idx on public.event_people (legacy_event_id);
create index if not exists event_people_person_idx on public.event_people (person_id);

create table if not exists public.event_venue (
  legacy_event_id text primary key,
  event_id        uuid,
  venue_id        uuid references public.venues(id) on delete set null,
  method          text,          -- legacy_venue_id | address_exact | address_relaxed | name_exact_city_compatible | participant_venue_role | unmatched
  note            text
);
create table if not exists public.event_venue_links (       -- event_participants rows with role = 'venue'
  legacy_participant_id text primary key,
  legacy_event_id       text,
  event_id              uuid,
  legacy_user_id        text,
  venue_id              uuid references public.venues(id) on delete set null,
  method                text
);

-- ------------------------------------------------------------------ flyer corrections
create table if not exists public.flyer_corrections (
  id                 uuid primary key default gen_random_uuid(),
  legacy_id          text,
  legacy_event_id    text,
  event_id           uuid,
  flyer_url          text,
  original_ai_output jsonb,
  corrected_output   jsonb,
  corrected_fields   text[] not null default '{}',
  created_at         timestamptz not null default now()
);
alter table public.flyer_corrections add column if not exists legacy_id text;
alter table public.flyer_corrections add column if not exists legacy_event_id text;
alter table public.flyer_corrections add column if not exists flyer_url text;
alter table public.flyer_corrections add column if not exists original_ai_output jsonb;
alter table public.flyer_corrections add column if not exists corrected_output jsonb;
alter table public.flyer_corrections add column if not exists corrected_fields text[] not null default '{}';
create unique index if not exists flyer_corrections_legacy_id_key on public.flyer_corrections (legacy_id);

-- ------------------------------------------------------------------ RLS (Supabase exposes public schema via the API)
alter table public.people            enable row level security;
alter table public.venues            enable row level security;
alter table public.venue_id_map      enable row level security;
alter table public.event_people      enable row level security;
alter table public.event_venue       enable row level security;
alter table public.event_venue_links enable row level security;
alter table public.flyer_corrections enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='people' and policyname='people_read') then
    create policy people_read on public.people for select using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='venues' and policyname='venues_read') then
    create policy venues_read on public.venues for select using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='event_people' and policyname='event_people_read') then
    create policy event_people_read on public.event_people for select using (true);
  end if;
end $$;
-- writes + the other tables: service role only (no policy => no access for anon/authenticated).

-- ------------------------------------------------------------------ RELINK (run AFTER events are loaded and have a legacy id column)
-- Assumes public.events has a text column holding the old event id (rename `legacy_id` below if yours differs):
--
-- update public.event_people ep       set event_id = e.id from public.events e where e.legacy_id = ep.legacy_event_id and ep.event_id is null;
-- update public.event_venue ev        set event_id = e.id from public.events e where e.legacy_id = ev.legacy_event_id and ev.event_id is null;
-- update public.event_venue_links l   set event_id = e.id from public.events e where e.legacy_id = l.legacy_event_id and l.event_id is null;
-- update public.flyer_corrections fc  set event_id = e.id from public.events e where e.legacy_id = fc.legacy_event_id and fc.event_id is null;
-- update public.events e              set venue_id = ev.venue_id from public.event_venue ev where ev.event_id = e.id and ev.venue_id is not null and e.venue_id is null;
