-- Import events from your Instagram / Facebook (branch feat/social-flyer-import). Additive and idempotent: safe to run any
-- number of times. Undo: supabase/deploy/social-import/social_flyer_import_undo.sql.
-- Run AFTER 20261217000000_role_gated_create.sql (he_can_create) and 20261215000000_admin_social_posting.sql (social_posts,
-- used to skip the app's own posts). Independent of 20261216000000_multi_date_range and 20261218000000_user_follows.
--
-- What it does
--   1. social_connections   one row per connected account (an Instagram professional account or a Facebook Page) and owner.
--                            Clients may READ their own rows (admins: all). There is no token column in it.
--   2. he_private.social_tokens   the access token of each connection, AES-256-GCM encrypted by the server
--                            (api/_lib/socialImport.js, key META_IMPORT_TOKEN_KEY, never in the database). No grants to anon /
--                            authenticated at all, RLS on with no policy: only service_role (the Vercel functions) reads it.
--   3. social_import_items  one row per post (or story) we saw: caption, permalink, our copies of the images (R2 / flyers
--                            bucket; Instagram CDN URLs expire), the flyer verdict, status new | dismissed | drafted | published,
--                            the cached flyer analysis and the event it became. Unique per (platform, media_id) = dedupe.
--   4. social_import_deletions   Meta "data deletion request" callbacks: confirmation code + status (public status page).
--   5. Client RPCs: my_social_connections, list_import_items, dismiss_import_item, restore_import_item,
--      import_item_for_draft, link_import_item_event, social_import_deletion_status.
--      Service RPCs (service_role only): social_connection_upsert / _token / _mark / _disconnect / _due, social_import_enqueue,
--      social_import_known_media, social_import_upsert_item, social_import_item_drafted, social_import_delete_meta_user.
--   6. events.instagram_post_url / facebook_post_url (already on live from the original import; added here if missing): the
--      post an event was imported from. link_import_item_event fills it when it is empty.
--   7. Storage cleanup: he_storage_referenced (used by the sweep storage_cleanup_due) also counts social_import_items.media[].key,
--      so discard_uploads can never get an imported copy deleted while its item exists. social_connection_disconnect returns only
--      copies nothing uses any more.
--   8. submit_flyer: the original 7-arg function moves to he_private.submit_flyer_core; a public.submit_flyer wrapper with the same
--      signature also accepts p_event->'storage_paths' (own u/<uid>/ folder only), so stored copies are tracked without a fingerprint.
--      Depends on 20261209020000_flyer_dedup_engine.sql (submit_flyer, storage_cleanup) and 20261210000000_r2_media.sql.
-- Errors follow the role-gated-create convention: SQLSTATE + a stable code in error.details (PostgREST "details").

do $$
begin
  if to_regprocedure('public.he_can_create(uuid)') is null then raise exception 'run 20261217000000_role_gated_create.sql first'; end if;
  if to_regprocedure('public.he_is_admin()') is null then raise exception 'run 20261209000000_auth_ownership.sql first'; end if;
  if to_regprocedure('public.he_storage_referenced(text)') is null or to_regclass('public.storage_cleanup') is null then
    raise exception 'run 20261209020000_flyer_dedup_engine.sql and 20261210000000_r2_media.sql first';
  end if;
  if to_regprocedure('public.submit_flyer(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is null then
    raise exception 'run 20261209020000_flyer_dedup_engine.sql first (submit_flyer)';
  end if;
end $$;

create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;
grant usage on schema he_private to service_role;

alter table public.events add column if not exists instagram_post_url text;
alter table public.events add column if not exists facebook_post_url text;

-- ───────────── 1. connections ─────────────
create table if not exists public.social_connections (
  id                     uuid primary key default gen_random_uuid(),
  owner_id               uuid not null references auth.users(id) on delete cascade,
  platform               text not null check (platform in ('instagram', 'facebook_page')),
  auth_kind              text not null default 'facebook_login' check (auth_kind in ('facebook_login', 'instagram_login')),
  account_id             text not null check (account_id ~ '^[0-9]{1,40}$'),     -- IG professional account id / Page id
  username               text check (username is null or length(username) <= 100),
  display_name           text check (display_name is null or length(display_name) <= 200),
  page_id                text check (page_id is null or page_id ~ '^[0-9]{1,40}$'), -- the Page an IG account is linked to
  meta_user_id           text check (meta_user_id is null or length(meta_user_id) <= 64), -- app-scoped id (data deletion)
  scopes                 text[] not null default '{}',
  status                 text not null default 'active' check (status in ('active', 'reauth_needed', 'revoked', 'error')),
  token_expires_at       timestamptz,                -- null = the token does not expire (Page tokens)
  data_access_expires_at timestamptz,                -- Facebook Login: 90-day data access window
  last_synced_at         timestamptz,
  last_sync_error        text check (last_sync_error is null or length(last_sync_error) <= 500),
  sync_requested_at      timestamptz,                -- set by the webhook / "sync now"; cleared by a successful sync
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  disconnected_at        timestamptz
);
-- one live connection per account: a second owner gets account_taken (no duplicate drafts for the same flyer)
create unique index if not exists social_connections_live_account on public.social_connections (platform, account_id) where status <> 'revoked';
create index if not exists social_connections_owner on public.social_connections (owner_id, created_at desc);
create index if not exists social_connections_meta_user on public.social_connections (meta_user_id) where meta_user_id is not null;
alter table public.social_connections enable row level security;
revoke all on public.social_connections from public, anon, authenticated;
grant select on public.social_connections to authenticated;
drop policy if exists social_connections_read on public.social_connections;
create policy social_connections_read on public.social_connections for select to authenticated using (owner_id = auth.uid() or public.he_is_admin());

-- ───────────── 2. tokens (server only) ─────────────
create table if not exists he_private.social_tokens (
  connection_id     uuid primary key references public.social_connections(id) on delete cascade,
  token_ciphertext  text not null check (token_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  token_kind        text not null check (token_kind in ('page', 'user', 'ig_user')),
  issued_at         timestamptz not null default now(),
  expires_at        timestamptz,
  refreshed_at      timestamptz,
  updated_at        timestamptz not null default now()
);
alter table he_private.social_tokens enable row level security;
revoke all on he_private.social_tokens from public, anon, authenticated;
grant select, insert, update, delete on he_private.social_tokens to service_role;
drop policy if exists social_tokens_service on he_private.social_tokens;
create policy social_tokens_service on he_private.social_tokens for all to service_role using (true) with check (true);  -- service_role only (it also bypasses RLS on Supabase)

-- ───────────── 3. items ─────────────
create table if not exists public.social_import_items (
  id               uuid primary key default gen_random_uuid(),
  connection_id    uuid not null references public.social_connections(id) on delete cascade,
  owner_id         uuid not null references auth.users(id) on delete cascade,
  platform         text not null check (platform in ('instagram', 'facebook_page')),
  media_id         text not null check (length(media_id) between 1 and 100),
  source           text not null default 'post' check (source in ('post', 'story')),
  media_type       text check (media_type is null or length(media_type) <= 40),
  permalink        text check (permalink is null or (length(permalink) <= 2000 and permalink ~ '^https://')),
  caption          text check (caption is null or length(caption) <= 5000),
  media            jsonb not null default '[]' check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) <= 20),
  cover_index      smallint not null default 0 check (cover_index between 0 and 19),
  posted_at        timestamptz,
  flyer_score      real check (flyer_score is null or (flyer_score >= 0 and flyer_score <= 1)),
  is_flyer         boolean,
  classify_method  text check (classify_method is null or classify_method in ('heuristic', 'vision', 'manual')),
  classify_reason  text check (classify_reason is null or length(classify_reason) <= 300),
  status           text not null default 'new' check (status in ('new', 'dismissed', 'drafted', 'published')),
  analysis         jsonb,                       -- the analyse-flyer response for media[analysis_index], cached
  analysis_index   smallint,
  event_id         uuid references public.events(id) on delete set null,
  drafted_at       timestamptz,
  published_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint social_import_items_media unique (platform, media_id)
);
create index if not exists social_import_items_owner on public.social_import_items (owner_id, status, posted_at desc);
create index if not exists social_import_items_conn on public.social_import_items (connection_id, posted_at desc);
alter table public.social_import_items enable row level security;
revoke all on public.social_import_items from public, anon, authenticated;
grant select on public.social_import_items to authenticated;
drop policy if exists social_import_items_read on public.social_import_items;
create policy social_import_items_read on public.social_import_items for select to authenticated using (owner_id = auth.uid() or public.he_is_admin());

-- ───────────── 4. Meta data deletion requests ─────────────
create table if not exists public.social_import_deletions (
  id                  uuid primary key default gen_random_uuid(),
  confirmation_code   text not null unique check (confirmation_code ~ '^[A-Za-z0-9]{12,40}$'),
  meta_user_id        text not null,
  source              text not null default 'data_deletion' check (source in ('data_deletion', 'deauthorize')),
  status              text not null default 'received' check (status in ('received', 'completed')),
  connections_deleted integer not null default 0,
  items_deleted       integer not null default 0,
  requested_at        timestamptz not null default now(),
  completed_at        timestamptz
);
alter table public.social_import_deletions enable row level security;
revoke all on public.social_import_deletions from public, anon, authenticated;

-- ───────────── 5a. client RPCs ─────────────
create or replace function public.he_si_need_user() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return auth.uid();
end $$;

create or replace function public.my_social_connections()
returns table (id uuid, platform text, auth_kind text, account_id text, username text, display_name text, page_id text, status text,
               token_expires_at timestamptz, data_access_expires_at timestamptz, last_synced_at timestamptz, last_sync_error text,
               sync_requested_at timestamptz, created_at timestamptz, counts jsonb)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := public.he_si_need_user();
begin
  return query
  select c.id, c.platform, c.auth_kind, c.account_id, c.username, c.display_name, c.page_id, c.status, c.token_expires_at,
         c.data_access_expires_at, c.last_synced_at, c.last_sync_error, c.sync_requested_at, c.created_at,
         (select jsonb_build_object(
            'new', count(*) filter (where i.status = 'new' and i.is_flyer),
            'new_other', count(*) filter (where i.status = 'new' and not coalesce(i.is_flyer, false)),
            'dismissed', count(*) filter (where i.status = 'dismissed'),
            'drafted', count(*) filter (where i.status = 'drafted'),
            'published', count(*) filter (where i.status = 'published'))
          from public.social_import_items i where i.connection_id = c.id)
  from public.social_connections c
  where c.owner_id = uid and c.status <> 'revoked'
  order by c.created_at;
end $$;

-- Own items (admins: p_all = true lists everyone's). p_status: new | dismissed | drafted | published | all.
-- Non-flyers are left out unless p_include_other. Newest first; page with p_before (posted_at of the last row).
create or replace function public.list_import_items(p_status text default 'new', p_connection_id uuid default null, p_include_other boolean default false,
                                                     p_limit integer default 50, p_before timestamptz default null, p_all boolean default false)
returns table (id uuid, connection_id uuid, owner_id uuid, platform text, media_id text, source text, media_type text, permalink text,
               caption text, media jsonb, cover_index smallint, posted_at timestamptz, flyer_score real, is_flyer boolean,
               classify_method text, classify_reason text, status text, event_id uuid, has_analysis boolean, drafted_at timestamptz,
               published_at timestamptz, account_username text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := public.he_si_need_user(); everyone boolean := coalesce(p_all, false) and public.he_is_admin();
begin
  if p_status is null or p_status not in ('new', 'dismissed', 'drafted', 'published', 'all') then
    raise exception 'status is new, dismissed, drafted, published or all' using errcode = '22023', detail = 'validation';
  end if;
  return query
  select i.id, i.connection_id, i.owner_id, i.platform, i.media_id, i.source, i.media_type, i.permalink, i.caption, i.media, i.cover_index,
         i.posted_at, i.flyer_score, i.is_flyer, i.classify_method, i.classify_reason, i.status, i.event_id, i.analysis is not null,
         i.drafted_at, i.published_at, c.username
  from public.social_import_items i join public.social_connections c on c.id = i.connection_id
  where (everyone or i.owner_id = uid)
    and (p_status = 'all' or i.status = p_status)
    and (p_connection_id is null or i.connection_id = p_connection_id)
    and (coalesce(p_include_other, false) or coalesce(i.is_flyer, false) or i.status in ('drafted', 'published'))
    and (p_before is null or i.posted_at < p_before)
  order by i.posted_at desc nulls last, i.id
  limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;

create or replace function public.he_si_own_item(p_item_id uuid) returns public.social_import_items
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := public.he_si_need_user(); r public.social_import_items;
begin
  select * into r from public.social_import_items where id = p_item_id;
  if not found or (r.owner_id <> uid and not public.he_is_admin()) then
    raise exception 'No such import item' using errcode = 'P0002', detail = 'not_found';
  end if;
  return r;
end $$;

create or replace function public.dismiss_import_item(p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.social_import_items := public.he_si_own_item(p_item_id);
begin
  if r.status = 'published' then raise exception 'Already published' using errcode = '55000', detail = 'already_published'; end if;
  update public.social_import_items set status = 'dismissed', updated_at = now() where id = r.id;
  return jsonb_build_object('id', r.id, 'status', 'dismissed');
end $$;

create or replace function public.restore_import_item(p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.social_import_items := public.he_si_own_item(p_item_id); s text;
begin
  if r.status <> 'dismissed' then raise exception 'Only a dismissed item can be restored' using errcode = '55000', detail = 'not_dismissed'; end if;
  s := case when r.analysis is not null then 'drafted' else 'new' end;
  update public.social_import_items set status = s, updated_at = now() where id = r.id;
  return jsonb_build_object('id', r.id, 'status', s);
end $$;

-- What /api/social-import/draft reads (as the caller) before running analyse-flyer: the caller must own the item and be
-- allowed to create events right now.
create or replace function public.import_item_for_draft(p_item_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.social_import_items := public.he_si_own_item(p_item_id);
begin
  if not public.he_can_create(auth.uid()) then
    raise exception 'Only admins and approved promoters or venues can post events' using errcode = '42501', detail = 'he_cannot_create';
  end if;
  if r.status = 'published' then raise exception 'Already published' using errcode = '55000', detail = 'already_published'; end if;
  return jsonb_build_object('id', r.id, 'platform', r.platform, 'media_id', r.media_id, 'permalink', r.permalink, 'caption', r.caption,
    'media', r.media, 'cover_index', r.cover_index, 'status', r.status, 'analysis', r.analysis, 'analysis_index', r.analysis_index,
    'posted_at', r.posted_at, 'owner_id', r.owner_id);
end $$;

-- After the create flow published the event: mark the item published and remember the post on the event (only when the
-- event's column is still empty; never overwrites). The caller must own the item and manage the event.
create or replace function public.link_import_item_event(p_item_id uuid, p_event_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.social_import_items := public.he_si_own_item(p_item_id); ev record; col_set boolean := false;
begin
  select e.id, e.owner_id, e.instagram_post_url, e.facebook_post_url into ev from public.events e where e.id = p_event_id;
  if not found then raise exception 'No such event' using errcode = 'P0002', detail = 'not_found'; end if;
  if ev.owner_id is distinct from auth.uid() and not public.he_is_admin() then
    raise exception 'You can only link your own events' using errcode = '42501', detail = 'not_event_owner';
  end if;
  if r.event_id is not null and r.event_id <> p_event_id then
    raise exception 'This post is already linked to another event' using errcode = '55000', detail = 'already_linked';
  end if;
  if r.permalink is not null then
    if r.platform = 'instagram' and coalesce(ev.instagram_post_url, '') = '' then
      update public.events set instagram_post_url = r.permalink where id = p_event_id; col_set := true;
    elsif r.platform = 'facebook_page' and coalesce(ev.facebook_post_url, '') = '' then
      update public.events set facebook_post_url = r.permalink where id = p_event_id; col_set := true;
    end if;
  end if;
  update public.social_import_items set status = 'published', event_id = p_event_id, published_at = coalesce(published_at, now()), updated_at = now()
   where id = r.id;
  return jsonb_build_object('id', r.id, 'status', 'published', 'event_id', p_event_id, 'source_link_set', col_set);
end $$;

-- Public: the status page behind the confirmation code Meta shows the user.
create or replace function public.social_import_deletion_status(p_code text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select jsonb_build_object('confirmation_code', d.confirmation_code, 'status', d.status, 'requested_at', d.requested_at,
                     'completed_at', d.completed_at, 'connections_deleted', d.connections_deleted, 'items_deleted', d.items_deleted)
                   from public.social_import_deletions d where d.confirmation_code = p_code), jsonb_build_object('status', 'unknown'))
$$;

-- ───────────── 5b. service RPCs (service_role only) ─────────────
-- Store / replace a connection and its (already encrypted) token. Re-checks the gate for the owner.
create or replace function public.social_connection_upsert(p_owner uuid, p_platform text, p_auth_kind text, p_account_id text, p_username text,
  p_display_name text, p_page_id text, p_meta_user_id text, p_scopes text[], p_token_ciphertext text, p_token_kind text,
  p_token_expires_at timestamptz, p_data_access_expires_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare cid uuid; other uuid;
begin
  if not public.he_can_create(p_owner) then
    raise exception 'Only admins and approved promoters or venues can connect accounts' using errcode = '42501', detail = 'he_cannot_create';
  end if;
  select c.id, c.owner_id into cid, other from public.social_connections c
   where c.platform = p_platform and c.account_id = p_account_id and c.status <> 'revoked' for update;
  if found and other <> p_owner then
    raise exception 'This account is already connected by another High Energy user' using errcode = '23505', detail = 'account_taken';
  end if;
  if cid is null then
    insert into public.social_connections (owner_id, platform, auth_kind, account_id, username, display_name, page_id, meta_user_id, scopes,
                                           status, token_expires_at, data_access_expires_at, sync_requested_at)
    values (p_owner, p_platform, coalesce(p_auth_kind, 'facebook_login'), p_account_id, p_username, p_display_name, p_page_id, p_meta_user_id,
            coalesce(p_scopes, '{}'), 'active', p_token_expires_at, p_data_access_expires_at, now())
    returning id into cid;
  else
    update public.social_connections set auth_kind = coalesce(p_auth_kind, auth_kind), username = p_username, display_name = p_display_name,
      page_id = p_page_id, meta_user_id = coalesce(p_meta_user_id, meta_user_id), scopes = coalesce(p_scopes, scopes), status = 'active',
      token_expires_at = p_token_expires_at, data_access_expires_at = p_data_access_expires_at, last_sync_error = null,
      sync_requested_at = now(), disconnected_at = null, updated_at = now()
    where id = cid;
  end if;
  insert into he_private.social_tokens (connection_id, token_ciphertext, token_kind, expires_at)
  values (cid, p_token_ciphertext, p_token_kind, p_token_expires_at)
  on conflict (connection_id) do update set token_ciphertext = excluded.token_ciphertext, token_kind = excluded.token_kind,
    expires_at = excluded.expires_at, issued_at = now(), refreshed_at = null, updated_at = now();
  return jsonb_build_object('id', cid, 'platform', p_platform, 'account_id', p_account_id, 'username', p_username);
end $$;

create or replace function public.social_connection_token(p_connection_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', c.id, 'owner_id', c.owner_id, 'platform', c.platform, 'auth_kind', c.auth_kind, 'account_id', c.account_id,
           'page_id', c.page_id, 'status', c.status, 'username', c.username, 'token_expires_at', c.token_expires_at,
           'token_ciphertext', t.token_ciphertext, 'token_kind', t.token_kind, 'token_issued_at', t.issued_at, 'token_refreshed_at', t.refreshed_at,
           'can_create', public.he_can_create(c.owner_id), 'last_synced_at', c.last_synced_at)
  from public.social_connections c left join he_private.social_tokens t on t.connection_id = c.id
  where c.id = p_connection_id
$$;

-- Connections the tick should look at: queued first (webhook / sync now), then the longest unsynced; owners that lost
-- create access are skipped. p_min_minutes keeps an unqueued connection from being polled more often than that.
create or replace function public.social_connections_due(p_limit integer default 5, p_min_minutes integer default 25) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id from public.social_connections c
  where c.status = 'active' and public.he_can_create(c.owner_id)
    and (c.sync_requested_at is not null or c.last_synced_at is null or c.last_synced_at < now() - make_interval(mins => greatest(coalesce(p_min_minutes, 25), 1)))
  order by (c.sync_requested_at is null), c.sync_requested_at, c.last_synced_at nulls first
  limit greatest(1, least(coalesce(p_limit, 5), 50))
$$;

-- After a sync / refresh attempt. p_status null = unchanged. p_synced clears the queue flag and stamps last_synced_at.
create or replace function public.social_connection_mark(p_id uuid, p_status text default null, p_error text default null, p_synced boolean default false,
  p_token_ciphertext text default null, p_token_expires_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare ok boolean;
begin
  update public.social_connections set status = coalesce(p_status, status), last_sync_error = left(p_error, 500),
    last_synced_at = case when p_synced then now() else last_synced_at end,
    sync_requested_at = case when p_synced then null else sync_requested_at end,
    token_expires_at = case when p_token_ciphertext is not null then p_token_expires_at else token_expires_at end,
    updated_at = now()
  where id = p_id and status <> 'revoked';
  ok := found;
  if ok and p_token_ciphertext is not null then
    update he_private.social_tokens set token_ciphertext = p_token_ciphertext, expires_at = p_token_expires_at, refreshed_at = now(), updated_at = now()
     where connection_id = p_id;
  end if;
  return jsonb_build_object('id', p_id, 'ok', ok);
end $$;

-- Disconnect (owner via the API, or the Meta deletion callback): drop the token, mark revoked, delete every item that
-- did not become an event. Returns the storage keys of the deleted items so the API can remove the copied images.
create or replace function public.social_connection_disconnect(p_id uuid, p_owner uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.social_connections; keys jsonb; n int;
begin
  select * into c from public.social_connections where id = p_id for update;
  if not found or (p_owner is not null and c.owner_id <> p_owner and not exists (select 1 from public.app_admins a where a.user_id = p_owner)) then
    raise exception 'No such connection' using errcode = 'P0002', detail = 'not_found';
  end if;
  delete from he_private.social_tokens where connection_id = p_id;
  select coalesce(jsonb_agg(distinct m->>'key') filter (where m->>'key' is not null), '[]') into keys
    from public.social_import_items i, jsonb_array_elements(case when jsonb_typeof(i.media) = 'array' then i.media else '[]' end) m
   where i.connection_id = p_id and i.status <> 'published';
  delete from public.social_import_items where connection_id = p_id and status <> 'published';
  get diagnostics n = row_count;
  -- The API deletes the returned keys right away (not through the sweep), so drop every key that is still used: by a published
  -- item of this connection, by an event (e.g. an imported flyer published but never linked with link_import_item_event), or by
  -- event_media. Such a file is left to the sweep, which deletes it later only once nothing references it. Rows already queued by
  -- discard_uploads for a file that is now unused are pulled forward (grace period over) so the next sweep removes it.
  select coalesce(jsonb_agg(k), '[]') into keys from jsonb_array_elements_text(keys) k where not public.he_storage_referenced(k);
  update public.storage_cleanup sc set not_before = least(sc.not_before, now())
   where sc.done_at is null and sc.path in (select jsonb_array_elements_text(keys));
  update public.social_connections set status = 'revoked', disconnected_at = now(), sync_requested_at = null, updated_at = now() where id = p_id;
  return jsonb_build_object('id', p_id, 'platform', c.platform, 'account_id', c.account_id, 'page_id', c.page_id, 'auth_kind', c.auth_kind,
                            'items_deleted', n, 'storage_keys', keys, 'was', c.status);
end $$;

-- Webhook: queue a sync for the live connections of these accounts.
create or replace function public.social_import_enqueue(p_platform text, p_account_ids text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  update public.social_connections set sync_requested_at = coalesce(sync_requested_at, now()), updated_at = now()
   where status = 'active' and platform = p_platform and account_id = any (coalesce(p_account_ids, '{}'));
  get diagnostics n = row_count;
  return n;
end $$;

-- Which of these media ids we already have (any owner) or posted ourselves (admin social posting): skip them.
create or replace function public.social_import_known_media(p_platform text, p_media_ids text[]) returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select i.media_id from public.social_import_items i where i.platform = p_platform and i.media_id = any (coalesce(p_media_ids, '{}'))
  union
  select p.external_id from public.social_posts p
   where p.external_id = any (coalesce(p_media_ids, '{}'))
     and p.platform = case p_platform when 'instagram' then 'instagram' else 'facebook' end
$$;

-- Insert one item (dedupe on platform + media_id: an existing row is left untouched). -> {id, inserted}
create or replace function public.social_import_upsert_item(p_connection_id uuid, p_item jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.social_connections; nid uuid; oid uuid;
begin
  select * into c from public.social_connections where id = p_connection_id and status <> 'revoked';
  if not found then raise exception 'No such connection' using errcode = 'P0002', detail = 'not_found'; end if;
  insert into public.social_import_items (connection_id, owner_id, platform, media_id, source, media_type, permalink, caption, media, cover_index,
                                          posted_at, flyer_score, is_flyer, classify_method, classify_reason)
  values (c.id, c.owner_id, c.platform, p_item->>'media_id', coalesce(p_item->>'source', 'post'), left(p_item->>'media_type', 40),
          nullif(p_item->>'permalink', ''), left(p_item->>'caption', 5000), coalesce(p_item->'media', '[]'),
          coalesce((p_item->>'cover_index')::smallint, 0), (p_item->>'posted_at')::timestamptz, (p_item->>'flyer_score')::real,
          (p_item->>'is_flyer')::boolean, p_item->>'classify_method', left(p_item->>'classify_reason', 300))
  on conflict (platform, media_id) do nothing
  returning id into nid;
  if nid is null then
    select id into oid from public.social_import_items where platform = c.platform and media_id = p_item->>'media_id';
    return jsonb_build_object('id', oid, 'inserted', false);
  end if;
  return jsonb_build_object('id', nid, 'inserted', true);
end $$;

-- Cache the analysis for an item (after analyse-flyer answered for its owner) and mark it drafted.
create or replace function public.social_import_item_drafted(p_item_id uuid, p_owner uuid, p_analysis jsonb, p_index integer default 0) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.social_import_items set analysis = p_analysis, analysis_index = p_index,
    status = case when status in ('new', 'dismissed') then 'drafted' else status end,
    drafted_at = coalesce(drafted_at, now()), updated_at = now()
  where id = p_item_id and owner_id = p_owner;
  if not found then raise exception 'No such import item' using errcode = 'P0002', detail = 'not_found'; end if;
  return jsonb_build_object('id', p_item_id, 'status', (select status from public.social_import_items where id = p_item_id));
end $$;

-- Meta data deletion / deauthorize callback: delete every connection (and non-published item) of that app-scoped user and
-- record a confirmation code. Returns {confirmation_code, connections, storage_keys}.
create or replace function public.social_import_delete_meta_user(p_meta_user_id text, p_code text, p_source text default 'data_deletion') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; d jsonb; keys jsonb := '[]'; nc int := 0; ni int := 0; conns jsonb := '[]';
begin
  if coalesce(p_meta_user_id, '') = '' then raise exception 'user_id required' using errcode = '22023', detail = 'validation'; end if;
  insert into public.social_import_deletions (confirmation_code, meta_user_id, source) values (p_code, p_meta_user_id, coalesce(p_source, 'data_deletion'));
  for r in select id from public.social_connections where meta_user_id = p_meta_user_id and status <> 'revoked' loop
    d := public.social_connection_disconnect(r.id, null);
    keys := keys || coalesce(d->'storage_keys', '[]'); ni := ni + coalesce((d->>'items_deleted')::int, 0); nc := nc + 1;
    conns := conns || jsonb_build_array(d - 'storage_keys');
  end loop;
  update public.social_connections set meta_user_id = null where meta_user_id = p_meta_user_id;
  update public.social_import_deletions set status = 'completed', completed_at = now(), connections_deleted = nc, items_deleted = ni
   where confirmation_code = p_code;
  return jsonb_build_object('confirmation_code', p_code, 'connections_deleted', nc, 'items_deleted', ni, 'storage_keys', keys, 'connections', conns);
end $$;

-- ───────────── 7. storage cleanup vs imported flyers ─────────────
-- The sweep (api/storage-sweep.js -> storage_cleanup_due) asks he_storage_referenced(path) before deleting a queued file.
-- Imported flyer copies (social_import_items.media[].key) are referenced as long as their item exists, whatever its status
-- (new / dismissed / drafted / published; a dismissed item can be restored). So the app's discard_uploads (duplicate,
-- nothing new, cancelled ask) may queue an imported copy, and the sweep closes that row with kept_reason 'still referenced'.
-- The import owns these files: they are deleted by disconnect / Meta data deletion (social_connection_disconnect above),
-- unless an event or event_media still uses them.
-- Same as 20261210000000_r2_media.sql, plus the social_import_items clause.
create or replace function public.he_storage_referenced(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.events e where e.flyer_url like '%/flyers/' || p_path or e.flyer_media_url like '%/flyers/' || p_path
                                                  or e.flyer_url like '%/' || p_path or e.flyer_media_url like '%/' || p_path
                                                  or p_path = any (e.flyer_storage_paths))
      or exists (select 1 from public.event_media m where m.status <> 'rejected'
                   and (m.url like '%/flyers/' || p_path or m.poster_url like '%/flyers/' || p_path
                        or m.url like '%/' || p_path or m.poster_url like '%/' || p_path or p_path = any (m.storage_paths)))
      or (p_path is not null and exists (select 1 from public.social_import_items i,
                                                jsonb_array_elements(case when jsonb_typeof(i.media) = 'array' then i.media else '[]' end) m
                                          where m->>'key' = p_path))
$$;
revoke all on function public.he_storage_referenced(text) from public, anon, authenticated;

-- ───────────── 8. storage_paths without a fingerprint ─────────────
-- submit_flyer (7 arguments, 20261209020000) records the caller's bucket objects of the posted flyer
-- (events.flyer_storage_paths / event_media.storage_paths) only from p_fp->'storage_paths'. When fingerprinting fails the app may
-- send p_fp = null, and an imported copy would then never be tracked for later cleanup (flyer replaced / promo removed).
-- An 8th argument is not possible without ambiguity problems: PostgreSQL requires parameters after a defaulted one to have
-- defaults, and an 8-arg overload whose last parameter has a default makes 7-argument calls ambiguous.
-- So the 7-arg submit_flyer is RENAMED to he_private.submit_flyer_core (same oid: its body, owner and grants are kept) and a new
-- public.submit_flyer with the SAME 7-argument signature takes its place. It merges p_event->'storage_paths' (a JSON array of
-- paths) into p_fp.storage_paths and calls the core. Calls without that key behave exactly as before. Only paths in the caller's
-- own u/<auth.uid()>/ folder are kept (same rule as he_store_primary_fp). publish_event ignores unknown p_event keys, so
-- storage_paths is never written to the events row.
do $$
begin
  if to_regprocedure('he_private.submit_flyer_core(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is null then
    alter function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) set schema he_private;
    alter function he_private.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) rename to submit_flyer_core;
  end if;
end $$;

create or replace function public.submit_flyer(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb,
  p_fp jsonb default null, p_extracted jsonb default null, p_choice jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare fp jsonb := p_fp; uid text := coalesce(auth.uid()::text, ''); own text[]; merged jsonb;
begin
  if jsonb_typeof(p_event->'storage_paths') = 'array' then
    select coalesce(array_agg(distinct x), '{}') into own
      from jsonb_array_elements_text(p_event->'storage_paths') x
     where uid <> '' and x ~ ('^u/' || uid || '/[A-Za-z0-9._~%@+-]{1,200}$');
    if own <> '{}' then
      if fp is null or jsonb_typeof(fp) <> 'object' then fp := '{}'::jsonb; end if;
      select coalesce(jsonb_agg(v order by o), '[]') into merged from (
        select v, min(o) o from (
          select e.v, e.o from jsonb_array_elements(case when jsonb_typeof(fp->'storage_paths') = 'array' then fp->'storage_paths' else '[]' end)
                                              with ordinality e(v, o)
          union all
          select to_jsonb(p), 1000 + n from unnest(own) with ordinality u(p, n)
        ) s group by v) d;
      fp := fp || jsonb_build_object('storage_paths', merged);
    end if;
  end if;
  return he_private.submit_flyer_core(p_event, p_venue, p_people, p_corrections, fp, p_extracted, p_choice);
end $$;
revoke all on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated, service_role;

-- ───────────── grants ─────────────
revoke all on function public.he_si_need_user(), public.my_social_connections(),
  public.list_import_items(text, uuid, boolean, integer, timestamptz, boolean), public.he_si_own_item(uuid), public.dismiss_import_item(uuid),
  public.restore_import_item(uuid), public.import_item_for_draft(uuid), public.link_import_item_event(uuid, uuid),
  public.social_import_deletion_status(text),
  public.social_connection_upsert(uuid, text, text, text, text, text, text, text, text[], text, text, timestamptz, timestamptz),
  public.social_connection_token(uuid), public.social_connections_due(integer, integer),
  public.social_connection_mark(uuid, text, text, boolean, text, timestamptz), public.social_connection_disconnect(uuid, uuid),
  public.social_import_enqueue(text, text[]), public.social_import_known_media(text, text[]), public.social_import_upsert_item(uuid, jsonb),
  public.social_import_item_drafted(uuid, uuid, jsonb, integer), public.social_import_delete_meta_user(text, text, text)
  from public, anon, authenticated;
grant execute on function public.my_social_connections(), public.list_import_items(text, uuid, boolean, integer, timestamptz, boolean),
  public.dismiss_import_item(uuid), public.restore_import_item(uuid), public.import_item_for_draft(uuid), public.link_import_item_event(uuid, uuid),
  public.he_si_need_user(), public.he_si_own_item(uuid)
  to authenticated, service_role;
grant execute on function public.social_import_deletion_status(text) to anon, authenticated, service_role;
grant execute on function public.social_connection_upsert(uuid, text, text, text, text, text, text, text, text[], text, text, timestamptz, timestamptz),
  public.social_connection_token(uuid), public.social_connections_due(integer, integer),
  public.social_connection_mark(uuid, text, text, boolean, text, timestamptz), public.social_connection_disconnect(uuid, uuid),
  public.social_import_enqueue(text, text[]), public.social_import_known_media(text, text[]), public.social_import_upsert_item(uuid, jsonb),
  public.social_import_item_drafted(uuid, uuid, jsonb, integer), public.social_import_delete_meta_user(text, text, text)
  to service_role;
grant select, insert, update, delete on public.social_connections, public.social_import_items, public.social_import_deletions to service_role;
-- service_role bypasses RLS on Supabase; explicit policies keep it working where it does not (local sims)
drop policy if exists social_connections_service on public.social_connections;
create policy social_connections_service on public.social_connections for all to service_role using (true) with check (true);
drop policy if exists social_import_items_service on public.social_import_items;
create policy social_import_items_service on public.social_import_items for all to service_role using (true) with check (true);
drop policy if exists social_import_deletions_service on public.social_import_deletions;
create policy social_import_deletions_service on public.social_import_deletions for all to service_role using (true) with check (true);

notify pgrst, 'reload schema';
