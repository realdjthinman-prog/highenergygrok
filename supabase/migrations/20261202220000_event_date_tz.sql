-- Date / timezone handling for flyer analysis (feat/date-tz-handling).
-- NOT applied anywhere: review, then run with `supabase db push` (or paste into the SQL editor).
-- Assumes public.events already exists (the schema is not tracked in this repo). All statements are idempotent.

alter table public.events
  add column if not exists raw_date_text text,        -- date text exactly as printed on the flyer
  add column if not exists event_tz      text,        -- IANA zone of the venue, e.g. 'America/Chicago'
  add column if not exists starts_at     timestamptz, -- UTC instant of the event start
  add column if not exists ends_at       timestamptz, -- UTC instant of the event end (nullable)
  add column if not exists needs_review  boolean not null default false;

comment on column public.events.event_tz is 'IANA timezone resolved from the venue location; display event times in this zone.';

create index if not exists events_starts_at_idx on public.events (starts_at);

-- Optional venue -> timezone cache so repeat venues skip geocoding.
-- NOT wired into the edge function yet (the function has no Supabase client). Service-role only: RLS on, no policies.
create table if not exists public.venue_tz_cache (
  cache_key  text primary key,        -- tzCacheKey(): "venue|address|city|state|country", lower-cased
  tz         text not null,
  lat        double precision,
  lng        double precision,
  created_at timestamptz not null default now()
);
alter table public.venue_tz_cache enable row level security;
