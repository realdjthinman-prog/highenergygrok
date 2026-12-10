-- Admin posting through the site's own Facebook login: post to the Pages / Instagram accounts an admin connected and picked,
-- instead of ids hard-coded in env (META_PAGE_ID / META_IG_BUSINESS_ID / META_SYSTEM_USER_TOKEN keep working as a fallback).
-- Builds on 20261215000000_admin_social_posting.sql (social_posts) and 20261219000000_social_flyer_import.sql
-- (social_connections + he_private.social_tokens). Additive and idempotent: safe to run any number of times.
-- Undo: supabase/deploy/admin-posting-targets/admin_posting_targets_undo.sql. Check: .../check_admin_posting_targets.sql.
--
--   he_private.social_post_targets     connections admins turned on as posting targets (server only, like social_tokens)
--   he_private.social_post_deliveries  one row per (post row, target account): what was posted where; never posts the same
--                                      set to the same account twice
--   he_post_missing_scopes(...)        publish permissions a connection still lacks -> "reconnect with posting permission"
--   social_post_target_list()          admin: connections owned by admins + enabled / can_post / missing_scopes (no tokens)
--   social_post_target_set(id, on)     admin: turn a connection on / off as a posting target
--   social_post_targets_for(platform)  service only: enabled targets with the sealed token (opened in the Vercel function)
--   social_post_delivery_begin/finish  service only: per-account bookkeeping for api/social/[action].js publishOne
--   social_post_deliveries_for(set)    admin: per-account results of a set
-- Tokens stay where import keeps them (AES-GCM sealed with META_IMPORT_TOKEN_KEY). No token is readable by any client role.

-- ───────────── 1. tables (server only) ─────────────
create table if not exists he_private.social_post_targets (
  connection_id  uuid primary key references public.social_connections(id) on delete cascade,
  enabled        boolean not null default true,
  added_by       uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table he_private.social_post_targets enable row level security;
revoke all on he_private.social_post_targets from public, anon, authenticated;
grant select, insert, update, delete on he_private.social_post_targets to service_role;
drop policy if exists social_post_targets_service on he_private.social_post_targets;
create policy social_post_targets_service on he_private.social_post_targets for all to service_role using (true) with check (true);

create table if not exists he_private.social_post_deliveries (
  id             uuid primary key default gen_random_uuid(),
  post_id        uuid not null references public.social_posts(id) on delete cascade,
  set_id         uuid not null references public.social_sets(id) on delete cascade,
  platform       text not null check (platform in ('facebook', 'instagram')),
  connection_id  uuid references public.social_connections(id) on delete set null,
  account_id     text not null check (account_id ~ '^[0-9]{1,40}$'),
  label          text check (label is null or length(label) <= 120),
  status         text not null default 'posting' check (status in ('posting', 'posted', 'failed')),
  external_id    text,
  permalink      text,
  error          text check (error is null or length(error) <= 900),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- the same set is posted to the same account at most once, and only one attempt per account is in flight
create unique index if not exists social_post_deliveries_once on he_private.social_post_deliveries (set_id, platform, account_id) where status in ('posting', 'posted');
create index if not exists social_post_deliveries_post on he_private.social_post_deliveries (post_id);
alter table he_private.social_post_deliveries enable row level security;
revoke all on he_private.social_post_deliveries from public, anon, authenticated;
grant select, insert, update, delete on he_private.social_post_deliveries to service_role;
drop policy if exists social_post_deliveries_service on he_private.social_post_deliveries;
create policy social_post_deliveries_service on he_private.social_post_deliveries for all to service_role using (true) with check (true);

-- ───────────── 2. scopes ─────────────
-- Same lists as POST_SCOPES in api/_lib/socialTargets.js. Facebook Login Page token: a Page needs pages_manage_posts; an IG
-- professional account linked to a Page needs instagram_content_publish. Instagram Login connections cannot post here.
create or replace function public.he_post_missing_scopes(p_platform text, p_auth_kind text, p_scopes text[]) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select case
    when p_auth_kind = 'instagram_login' then array['facebook_login']
    else coalesce((select array_agg(s order by s) from unnest(case p_platform
            when 'facebook_page' then array['pages_manage_posts', 'pages_read_engagement', 'pages_show_list']
            when 'instagram' then array['instagram_basic', 'instagram_content_publish', 'pages_read_engagement']
            else array[]::text[] end) s
          where not (s = any (coalesce(p_scopes, '{}')))), '{}')
  end
$$;

-- ───────────── 3. admin RPCs ─────────────
-- Every live connection owned by an admin (brand accounts can be connected by any admin), with what posting needs.
create or replace function public.social_post_target_list()
returns table (id uuid, platform text, auth_kind text, account_id text, username text, display_name text, page_id text, status text,
               token_expires_at timestamptz, owner_is_me boolean, enabled boolean, can_post boolean, missing_scopes text[], has_token boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return query
  select c.id, c.platform, c.auth_kind, c.account_id, c.username, c.display_name, c.page_id, c.status, c.token_expires_at,
         c.owner_id = auth.uid(), coalesce(pt.enabled, false),
         c.status = 'active' and t.connection_id is not null and cardinality(public.he_post_missing_scopes(c.platform, c.auth_kind, c.scopes)) = 0
           and (c.token_expires_at is null or c.token_expires_at > now()),
         public.he_post_missing_scopes(c.platform, c.auth_kind, c.scopes), t.connection_id is not null, c.updated_at
    from public.social_connections c
    join public.app_admins a on a.user_id = c.owner_id
    left join he_private.social_tokens t on t.connection_id = c.id
    left join he_private.social_post_targets pt on pt.connection_id = c.id
   where c.status <> 'revoked'
   order by c.platform, coalesce(c.display_name, c.username, c.account_id);
end $$;

create or replace function public.social_post_target_set(p_connection_id uuid, p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.social_connections;
begin
  perform public.he_require_admin();
  select * into c from public.social_connections where id = p_connection_id;
  if not found or c.status = 'revoked' then raise exception 'not_found: no such connection' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.app_admins a where a.user_id = c.owner_id) then
    raise exception 'validation: only accounts connected by an admin can be posting targets' using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) then
    insert into he_private.social_post_targets (connection_id, enabled, added_by) values (c.id, true, auth.uid())
    on conflict (connection_id) do update set enabled = true, updated_at = now();
  else
    update he_private.social_post_targets set enabled = false, updated_at = now() where connection_id = c.id;
  end if;
  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after)
  values (auth.uid(), 'admin', 'social_post_target', null, null,
          jsonb_build_object('connection_id', c.id, 'platform', c.platform, 'enabled', coalesce(p_enabled, false)));
  return jsonb_build_object('id', c.id, 'enabled', coalesce(p_enabled, false),
                            'missing_scopes', to_jsonb(public.he_post_missing_scopes(c.platform, c.auth_kind, c.scopes)));
end $$;

-- Per-account results of a set (no tokens).
create or replace function public.social_post_deliveries_for(p_set_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'post_id', d.post_id, 'platform', d.platform, 'connection_id', d.connection_id,
            'account_id', d.account_id, 'label', d.label, 'status', d.status, 'external_id', d.external_id, 'permalink', d.permalink,
            'error', d.error, 'created_at', d.created_at, 'updated_at', d.updated_at) order by d.created_at)
    from he_private.social_post_deliveries d where d.set_id = p_set_id), '[]'::jsonb);
end $$;

-- ───────────── 4. service RPCs ─────────────
-- Enabled targets for one platform (facebook | instagram), with the sealed token. Owners that are no longer admins drop out.
create or replace function public.social_post_targets_for(p_platform text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_social_require_service();
  return coalesce((select jsonb_agg(jsonb_build_object('connection_id', c.id, 'platform', c.platform, 'auth_kind', c.auth_kind,
            'account_id', c.account_id, 'username', c.username, 'display_name', c.display_name, 'page_id', c.page_id, 'status', c.status,
            'scopes', to_jsonb(c.scopes), 'token_expires_at', c.token_expires_at, 'token_kind', t.token_kind, 'token_ciphertext', t.token_ciphertext,
            'enabled', pt.enabled, 'owner_is_admin', exists (select 1 from public.app_admins a where a.user_id = c.owner_id))
            order by pt.created_at)
    from he_private.social_post_targets pt
    join public.social_connections c on c.id = pt.connection_id
    left join he_private.social_tokens t on t.connection_id = c.id
   where pt.enabled and c.status <> 'revoked'
     and c.platform = case p_platform when 'facebook' then 'facebook_page' when 'instagram' then 'instagram' else '-' end), '[]'::jsonb);
end $$;

-- Start one account of a claimed post row. Returns { id } to go ahead, or { skip: true, status, ... } when that account already
-- has this set (posted, or an attempt still in flight that may have published: never post twice; an admin checks the Page).
create or replace function public.social_post_delivery_begin(p_post_id uuid, p_connection_id uuid, p_account_id text, p_label text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.social_posts; d he_private.social_post_deliveries;
begin
  perform public.he_social_require_service();
  select * into p from public.social_posts where id = p_post_id for update;
  if not found then raise exception 'not_found: post % does not exist', p_post_id using errcode = 'P0002'; end if;
  if p.status <> 'posting' then raise exception 'conflict: post % is %, not posting', p_post_id, p.status using errcode = '55000'; end if;
  select * into d from he_private.social_post_deliveries
   where set_id = p.set_id and platform = p.platform and account_id = p_account_id and status in ('posting', 'posted') limit 1;
  if found then
    return jsonb_build_object('skip', true, 'id', d.id, 'status', d.status, 'external_id', d.external_id, 'permalink', d.permalink);
  end if;
  insert into he_private.social_post_deliveries (post_id, set_id, platform, connection_id, account_id, label)
  values (p.id, p.set_id, p.platform, p_connection_id, p_account_id, left(p_label, 120))
  returning * into d;
  return jsonb_build_object('skip', false, 'id', d.id);
end $$;

create or replace function public.social_post_delivery_finish(p_id uuid, p_ok boolean, p_external_id text default null, p_permalink text default null,
                                                             p_error text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d he_private.social_post_deliveries;
begin
  perform public.he_social_require_service();
  select * into d from he_private.social_post_deliveries where id = p_id for update;
  if not found then raise exception 'not_found: delivery % does not exist', p_id using errcode = 'P0002'; end if;
  if d.status = 'posted' then return jsonb_build_object('id', d.id, 'status', d.status); end if;  -- never downgraded
  update he_private.social_post_deliveries
     set status = case when p_ok then 'posted' else 'failed' end, external_id = case when p_ok then p_external_id end,
         permalink = case when p_ok then p_permalink end, error = case when p_ok then null else left(p_error, 900) end, updated_at = now()
   where id = p_id returning * into d;
  return jsonb_build_object('id', d.id, 'status', d.status);
end $$;

-- A post row that social_posts_mark_stuck failed leaves its in-flight deliveries 'posting': they keep blocking that account
-- for the set on purpose (Meta may have published). An admin who checked the Page can clear one by setting it to 'failed'.

-- ───────────── 5. grants ─────────────
revoke all on function public.he_post_missing_scopes(text, text, text[]), public.social_post_target_list(), public.social_post_target_set(uuid, boolean),
  public.social_post_deliveries_for(uuid), public.social_post_targets_for(text), public.social_post_delivery_begin(uuid, uuid, text, text),
  public.social_post_delivery_finish(uuid, boolean, text, text, text) from public, anon, authenticated;
grant execute on function public.he_post_missing_scopes(text, text, text[]), public.social_post_target_list(), public.social_post_target_set(uuid, boolean),
  public.social_post_deliveries_for(uuid) to authenticated;
grant execute on function public.he_post_missing_scopes(text, text, text[]), public.social_post_targets_for(text), public.social_post_delivery_begin(uuid, uuid, text, text),
  public.social_post_delivery_finish(uuid, boolean, text, text, text), public.social_post_deliveries_for(uuid) to service_role;
