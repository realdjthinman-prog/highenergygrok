-- Local-test stub only (never run on Supabase): roles + public.events with the column TYPES OF THE LIVE database
-- (read from the live REST API, 2026-12-05): performers is TEXT ("Yung D, High Energy Sound, Chike"), event_date is
-- timestamptz, and there are NO hosts / sponsors / genre_tags / ig_tags / age_restriction / dress_code / city / state columns.
-- Every other live column is added by the migrations themselves. Compare stub_events.sql (the older, jsonb-based stub).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
drop schema if exists public cascade; create schema public;
drop schema if exists extensions cascade;
create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null, description text, flyer_url text, venue text not null, venue_address text,
  event_date timestamptz not null, start_time text, end_time text, ticket_price numeric, ticket_url text, category text,
  promoter text, performers text, special_details text, slug text unique, status text default 'active',
  is_featured boolean not null default false, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  facebook_post_url text, instagram_post_url text, x_post_url text, share_count int not null default 0,
  ticket_pricing_tiers jsonb, ticketing_mode text, needs_review boolean not null default false
);
