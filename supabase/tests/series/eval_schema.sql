-- Minimal stand-in for the live schema, for the local series-matcher evaluation only. Never apply to a real project.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto;
create schema if not exists auth;
create or replace function auth.role() returns text language sql stable as $$ select coalesce(current_setting('request.jwt.claim.role', true), 'service_role') $$;

create table public.venues (id uuid primary key, name text, address text);
create table public.people (id uuid primary key, name text, normalized_name text);
create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null, description text, flyer_url text, venue text, venue_address text,
  event_date timestamptz, start_time text, end_time text, promoter text, performers text,
  status text default 'active', is_hidden boolean not null default false, venue_id uuid references public.venues(id),
  legacy_id text, created_at timestamptz not null default now(),
  is_recurring boolean not null default false, recurring_group_id text, recurring_frequency text,
  recurring_day_of_week integer, recurring_monthly_ordinal integer
);
create table public.event_people (id uuid primary key default gen_random_uuid(), event_id uuid references public.events(id) on delete cascade,
  person_id uuid references public.people(id), role text);
