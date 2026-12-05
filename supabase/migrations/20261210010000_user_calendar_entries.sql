-- My calendar: events a signed-in user saved from the card's Calendar button (the original's user_calendar_entries,
-- events only: no personal entries, no subscriptions). Additive and idempotent: safe to run any number of times.
-- Run AFTER 20261209000000_auth_ownership.sql (independent of 20261210000000_r2_media.sql; either order). Touches no existing table, function or policy.
--
-- One row per (user, event). The app inserts on save and deletes on un-save; `notes` is reserved for the My Calendar
-- page (not built yet). Deleting the event or the user removes their rows.

create table if not exists public.user_calendar_entries (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  event_id   uuid not null references public.events(id) on delete cascade,
  notes      text,
  created_at timestamptz not null default now(),
  constraint user_calendar_entries_user_event_key unique (user_id, event_id)
);

create index if not exists user_calendar_entries_event_idx on public.user_calendar_entries (event_id);

alter table public.user_calendar_entries enable row level security;

-- Each user reads and writes only their own rows. Anonymous visitors get nothing.
drop policy if exists "calendar entries: own rows read"   on public.user_calendar_entries;
drop policy if exists "calendar entries: own rows insert" on public.user_calendar_entries;
drop policy if exists "calendar entries: own rows update" on public.user_calendar_entries;
drop policy if exists "calendar entries: own rows delete" on public.user_calendar_entries;

create policy "calendar entries: own rows read"   on public.user_calendar_entries for select to authenticated using (user_id = auth.uid());
create policy "calendar entries: own rows insert" on public.user_calendar_entries for insert to authenticated with check (user_id = auth.uid());
create policy "calendar entries: own rows update" on public.user_calendar_entries for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "calendar entries: own rows delete" on public.user_calendar_entries for delete to authenticated using (user_id = auth.uid());

revoke all on public.user_calendar_entries from anon;
grant select, insert, update, delete on public.user_calendar_entries to authenticated;

-- Check (in the SQL editor): select count(*) from public.user_calendar_entries;  -> 0 on first run.
