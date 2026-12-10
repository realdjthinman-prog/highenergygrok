-- Local-test stub only (never run on Supabase): the bits of Supabase's auth + storage schemas the migrations use.
create extension if not exists pgcrypto;
drop schema if exists auth cascade; create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role' $$;
grant usage on schema auth to anon, authenticated, service_role;
drop schema if exists storage cascade; create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
insert into storage.buckets values ('flyers', 'flyers', true, null, null);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now());
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to anon, authenticated; -- as on Supabase: RLS decides
-- an old dashboard-style policy that lets anyone upload to flyers (the migration must drop it)
create policy "Anyone can upload flyers 1x" on storage.objects for insert to public with check (bucket_id = 'flyers');
