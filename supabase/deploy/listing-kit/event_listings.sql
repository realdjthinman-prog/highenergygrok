-- Listing kit: which outside event calendars an event has been posted to, and the listing's address. REPO ONLY: not applied. Idempotent: safe to re-run.
-- UNDO: deploy/listing-kit/event_listings_undo.sql. The admin Listing kit page (/admin/events/<id>/listings) works WITHOUT this: it keeps the
-- same data in the browser until the table exists, then saves here too.
--
--   event_listings            one row per (event, site): posted yes/no, the listing's address, when it was marked posted. Admin-only: no table
--                             grants to anon or authenticated; the two functions below do the admin check (he_require_admin) themselves.
--   admin_event_listings(event)                       -> rows for one event
--   admin_set_event_listing(event, site, posted, url) -> upsert one row, returns it
-- "site" is the id in src/lib/listingSites.js (facebook-events, allevents, metro-times, ...); the database does not list them, so a new site needs no migration.

create table if not exists public.event_listings (
  event_id   uuid not null references public.events (id) on delete cascade,
  site       text not null check (site ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  posted     boolean not null default false,
  url        text not null default '' check (length(url) <= 2000),
  posted_at  timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (event_id, site)
);
alter table public.event_listings enable row level security;
revoke all on public.event_listings from public, anon, authenticated;
-- no policies: only the security-definer functions below (and the service key) touch it

create or replace function public.admin_event_listings(p_event_id uuid)
returns table (site text, posted boolean, url text, posted_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return query select l.site, l.posted, l.url, l.posted_at, l.updated_at from public.event_listings l where l.event_id = p_event_id order by l.site;
end $$;

create or replace function public.admin_set_event_listing(p_event_id uuid, p_site text, p_posted boolean, p_url text default '')
returns table (site text, posted boolean, url text, posted_at timestamptz, updated_at timestamptz)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_url text := left(btrim(coalesce(p_url, '')), 2000);
begin
  perform public.he_require_admin();
  if p_site is null or p_site !~ '^[a-z0-9][a-z0-9-]{0,39}$' then raise exception 'bad_site' using errcode = '22023'; end if;
  if v_url <> '' and v_url !~* '^https?://' then raise exception 'bad_url' using errcode = '22023'; end if;
  if not exists (select 1 from public.events e where e.id = p_event_id) then raise exception 'event_not_found' using errcode = 'P0002'; end if;
  return query
  insert into public.event_listings as l (event_id, site, posted, url, posted_at, updated_at, updated_by)
  values (p_event_id, p_site, coalesce(p_posted, false), v_url, case when coalesce(p_posted, false) then now() end, now(), auth.uid())
  on conflict (event_id, site) do update
    set posted = excluded.posted, url = excluded.url,
        posted_at = case when excluded.posted then coalesce(l.posted_at, now()) else null end,
        updated_at = now(), updated_by = auth.uid()
  returning l.site, l.posted, l.url, l.posted_at, l.updated_at;
end $$;

revoke all on function public.admin_event_listings(uuid) from public, anon;
revoke all on function public.admin_set_event_listing(uuid, text, boolean, text) from public, anon;
grant execute on function public.admin_event_listings(uuid) to authenticated, service_role;
grant execute on function public.admin_set_event_listing(uuid, text, boolean, text) to authenticated, service_role;
