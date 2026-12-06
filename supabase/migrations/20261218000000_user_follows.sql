-- Follows synced to the account: entertainers (DJs), venues and promoters. Additive and idempotent: safe to run any number of times.
-- Undo: supabase/deploy/roles-badges/user_follows_undo.sql. Run AFTER 20261209000000_auth_ownership.sql. Touches no existing table.
--
-- Shape matches the calendars frontend (ui/calendars @ 5a8fa94): every follow is keyed by normalizeName() of the display name
-- (src/lib/entertainers.js: lowercase a-z0-9, no spaces, DJ/MC prefixes stripped), which is what lib/follow.js keeps on the device
-- ({key, name, id?, followedAt}) and what lib/calendarData.js compares for venues (venueOf) and promoters (organizersOf).
--   kind        entertainer | venue | promoter
--   target_key  normalizeName(name)          the match key (unique per user + kind)
--   target_name the name as shown when followed
--   target_id   people.id / venues.id when the app knew it (optional; never trusted for matching)
-- Own rows only: a user reads, adds, renames and removes their own follows; nobody else (anon included) can read them.
-- At most 2000 follows per user (abuse guard). Follower counts, if wanted later, go through a SECURITY DEFINER count RPC, never
-- a public read of this table.

create table if not exists public.user_follows (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('entertainer', 'venue', 'promoter')),
  target_key  text not null check (target_key ~ '^[a-z0-9]{1,120}$'),
  target_name text not null check (length(btrim(target_name)) between 1 and 200),
  target_id   uuid,
  created_at  timestamptz not null default now(),
  constraint user_follows_user_kind_key unique (user_id, kind, target_key)
);
create index if not exists user_follows_target_idx on public.user_follows (kind, target_key);

alter table public.user_follows enable row level security;
drop policy if exists user_follows_read   on public.user_follows;
drop policy if exists user_follows_insert on public.user_follows;
drop policy if exists user_follows_update on public.user_follows;
drop policy if exists user_follows_delete on public.user_follows;
create policy user_follows_read   on public.user_follows for select to authenticated using (user_id = auth.uid());
create policy user_follows_insert on public.user_follows for insert to authenticated with check (user_id = auth.uid());
create policy user_follows_update on public.user_follows for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy user_follows_delete on public.user_follows for delete to authenticated using (user_id = auth.uid());
revoke all on public.user_follows from public, anon, authenticated;
grant select, insert, update, delete on public.user_follows to authenticated;
grant all on public.user_follows to service_role;

-- user_id / kind / key / created_at never change on update (only the shown name and target_id); at most 2000 per user.
create or replace function public.he_user_follows_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.target_name := btrim(new.target_name);
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.kind is distinct from old.kind or new.target_key is distinct from old.target_key then
      raise exception 'Unfollow and follow again to change who you follow' using errcode = '22023', detail = 'follow_immutable';
    end if;
    new.created_at := old.created_at;
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('he_follows:' || new.user_id::text));
  if (select count(*) from public.user_follows where user_id = new.user_id) >= 2000 then
    raise exception 'You can follow up to 2000 names' using errcode = '22023', detail = 'follow_limit';
  end if;
  return new;
end $$;
revoke all on function public.he_user_follows_check() from public, anon, authenticated;
drop trigger if exists he_user_follows_check on public.user_follows;
create trigger he_user_follows_check before insert or update on public.user_follows for each row execute function public.he_user_follows_check();

-- Check (in the SQL editor): select count(*) from public.user_follows;  -> 0 on first run.
