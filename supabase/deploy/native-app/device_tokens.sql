-- PROPOSED, NOT APPLIED. Native app push tokens (iOS via APNs/FCM, Android via FCM).
-- See docs/native-app-plan.md section 5. Apply to prod (amcigukirevotwxzjlxq) only after the owner's OK.
-- Lives in supabase/deploy/ on purpose, not in supabase/migrations/, so nothing picks it up automatically.
-- Additive and idempotent. Undo at the bottom (commented).

create table if not exists public.device_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references auth.users(id) on delete cascade,          -- null: signed-out install (only broadcast-type notices)
  platform      text not null check (platform in ('ios', 'android')),
  token         text not null unique check (length(token) between 20 and 4096),
  app_version   text check (length(app_version) <= 40),
  city_slug     text check (length(city_slug) <= 80),                      -- city picked in the app, for city notifications
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  disabled_at   timestamptz,                                               -- set when FCM/APNs says the token is unregistered
  failures      integer not null default 0
);
create index if not exists device_tokens_user_idx on public.device_tokens (user_id) where disabled_at is null;
create index if not exists device_tokens_city_idx on public.device_tokens (city_slug) where disabled_at is null;

alter table public.device_tokens enable row level security;
-- No direct table access from the app: reads and writes go through the functions below or the service role.
revoke all on public.device_tokens from public, anon, authenticated;

-- Called by the app after native push registration. A token belongs to one install; if the phone changes
-- account, the token moves to the signed-in user (or to null when signed out).
create or replace function public.register_device_token(
  p_token text, p_platform text, p_app_version text default null, p_city_slug text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_platform not in ('ios', 'android') then raise exception 'validation: platform'; end if;
  insert into public.device_tokens (user_id, platform, token, app_version, city_slug)
  values (auth.uid(), p_platform, p_token, left(p_app_version, 40), left(p_city_slug, 80))
  on conflict (token) do update set
    user_id = excluded.user_id,
    platform = excluded.platform,
    app_version = coalesce(excluded.app_version, public.device_tokens.app_version),
    city_slug = coalesce(excluded.city_slug, public.device_tokens.city_slug),
    last_seen_at = now(),
    disabled_at = null,
    failures = 0;
end $$;

-- Called on sign-out or when the user turns phone alerts off on this install.
create or replace function public.unregister_device_token(p_token text) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from public.device_tokens where token = p_token
    and (user_id = auth.uid() or user_id is null);
$$;

revoke all on function public.register_device_token(text, text, text, text) from public;
revoke all on function public.unregister_device_token(text) from public;
grant execute on function public.register_device_token(text, text, text, text) to anon, authenticated;
grant execute on function public.unregister_device_token(text) to anon, authenticated;

-- Undo (only if needed):
-- drop function if exists public.unregister_device_token(text);
-- drop function if exists public.register_device_token(text, text, text, text);
-- drop table if exists public.device_tokens;
