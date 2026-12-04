-- Local-test stub only (never run on Supabase): roles + a minimal public.events like the real one.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
drop schema if exists public cascade; create schema public;
drop schema if exists extensions cascade;
-- :ID_TYPE is passed by run_local.sh (uuid | bigint)
create table public.events (
  id :ID_TYPE primary key :ID_DEFAULT,
  title text, description text, flyer_url text, venue text, venue_address text, city text, state text,
  event_date date, start_time text, end_time text, promoter text, performers jsonb, hosts jsonb,
  ticket_pricing_tiers jsonb, genre_tags text[], ticket_url text, ticketing_mode text, age_restriction text, dress_code text, sponsors jsonb, ig_tags text[], legacy_id text, status text default 'active', needs_review boolean not null default false,
  created_at timestamptz not null default now()
);
