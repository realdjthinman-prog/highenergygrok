-- Local-test stub only (never run on Supabase): the live columns the follow-alerts migration reads, plus auth.users with
-- email_confirmed_at, user_follows (20261218000000) and notifications (20261209010000).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
\i stub_supabase_auth_storage.sql
alter table auth.users add column if not exists email_confirmed_at timestamptz;
drop schema if exists he_private cascade;
drop schema if exists public cascade; create schema public;
grant usage on schema public to anon, authenticated, service_role;
create table public.venues (id uuid primary key default gen_random_uuid(), name text not null, phone text);
create table public.people (id uuid primary key default gen_random_uuid(), name text not null);
create table public.events (
  id uuid primary key default gen_random_uuid(), title text, venue text, venue_id uuid, event_date timestamptz, starts_at timestamptz,
  end_date date, event_tz text, promoter text, performers text, status text default 'active', is_hidden boolean default false,
  is_discontinued boolean, main_page_status text, moderation_status text default 'approved', removed_at timestamptz,
  memorial_group_id uuid, owner_id uuid, created_by uuid, description text);
create table public.event_people (id uuid primary key default gen_random_uuid(), event_id uuid, person_id uuid, role text, status text,
  billing_order integer, raw_name text);
create table public.notifications (
  id bigserial primary key, user_id uuid not null, kind text not null, event_id uuid, media_id uuid,
  title text not null, body text, created_at timestamptz not null default now(), read_at timestamptz);
\i ../migrations/20261218000000_user_follows.sql
alter table public.notifications enable row level security;
grant select on public.notifications to authenticated;
create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());
