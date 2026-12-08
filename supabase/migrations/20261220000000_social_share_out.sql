-- Share out: post your own flyers / events to your own connected Facebook Page and / or Instagram professional account.
-- Builds on 20261219000000_social_flyer_import.sql (social_connections + encrypted tokens) and 20261215000000_admin_social_posting.sql
-- (he_social_cards / he_social_shareable). Contract: docs/social-share/CONTRACT.md. Safe to run twice. Undo:
-- supabase/deploy/social-share/social_share_out_undo.sql. Check: supabase/deploy/social-share/check_social_share_out.sql.
--
--   social_shares                one row per (share request, connection): what was posted where, status, permalink. Clients read
--                                their own rows (admins all); no client writes.
--   he_share_missing_scopes      publish permissions a connection still lacks (stored scopes from /me/permissions) -> needs_reconnect
--   my_share_connections()       own connections + can_publish / missing_scopes (authenticated)
--   my_shares(...)               own share log, newest first (authenticated; admins p_all)
--   social_share_begin(...)      service only: every check (gate, ownership, shareable, limits, idempotency) + rows in 'posting'
--   social_share_finish(...)     service only: records the outcome; a posted row is never downgraded
do $$
begin
  if to_regclass('public.social_connections') is null then raise exception 'run 20261219000000_social_flyer_import.sql first'; end if;
  if to_regprocedure('public.he_social_cards(uuid[])') is null then raise exception 'run 20261215000000_admin_social_posting.sql first'; end if;
  if to_regprocedure('public.he_can_create(uuid)') is null then raise exception 'run 20261217000000_role_gated_create.sql first'; end if;
end $$;

-- ───────────── 1. share log ─────────────
create table if not exists public.social_shares (
  id               uuid primary key default gen_random_uuid(),
  request_id       uuid not null,                                       -- rows from one share call
  owner_id         uuid not null references auth.users(id) on delete cascade,
  connection_id    uuid not null references public.social_connections(id) on delete cascade,
  platform         text not null check (platform in ('instagram', 'facebook_page')),
  kind             text not null check (kind in ('photo', 'carousel', 'album')),
  event_ids        uuid[] not null default '{}',
  flyer_keys       text[] not null default '{}',
  item_count       integer not null check (item_count between 1 and 10),
  caption          text not null default '' check (length(caption) <= 5000),
  content_hash     text not null check (content_hash ~ '^[0-9a-f]{16,64}$'),
  idempotency_key  text check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9._:-]{8,100}$'),
  dry_run          boolean not null default false,
  status           text not null default 'posting' check (status in ('posting', 'posted', 'failed', 'unknown')),
  external_id      text check (external_id is null or length(external_id) <= 100),
  permalink        text check (permalink is null or (length(permalink) <= 500 and permalink ~ '^https://')),
  error_code       text check (error_code is null or length(error_code) <= 60),
  error            text check (error is null or length(error) <= 300),
  created_at       timestamptz not null default now(),
  finished_at      timestamptz,
  updated_at       timestamptz not null default now()
);
create unique index if not exists social_shares_idem on public.social_shares (owner_id, idempotency_key, connection_id) where idempotency_key is not null;
create index if not exists social_shares_owner on public.social_shares (owner_id, created_at desc);
create index if not exists social_shares_conn on public.social_shares (connection_id, content_hash, created_at desc);

alter table public.social_shares enable row level security;
drop policy if exists social_shares_read on public.social_shares;
create policy social_shares_read on public.social_shares for select to authenticated using (owner_id = auth.uid() or public.he_is_admin());
drop policy if exists social_shares_service on public.social_shares;
create policy social_shares_service on public.social_shares for all to service_role using (true) with check (true);
revoke all on public.social_shares from public, anon, authenticated;
grant select on public.social_shares to authenticated;
grant all on public.social_shares to service_role;

-- ───────────── 2. scopes ─────────────
-- Publish permission per connection kind. Facebook Login: a Page needs pages_manage_posts; an IG professional account linked to a
-- Page needs instagram_content_publish. Instagram Login (graph.instagram.com) needs instagram_business_content_publish.
create or replace function public.he_share_missing_scopes(p_platform text, p_auth_kind text, p_scopes text[]) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(array_agg(s order by s), '{}') from unnest(
    case when p_platform = 'facebook_page' then array['pages_manage_posts']
         when p_platform = 'instagram' and p_auth_kind = 'instagram_login' then array['instagram_business_content_publish']
         when p_platform = 'instagram' then array['instagram_content_publish']
         else array['unsupported'] end) s
  where not (s = any(coalesce(p_scopes, '{}')))
$$;

-- Own connections with what share needs. needs_reconnect = active but missing a publish permission (connected before share was
-- switched on, or the permission was declined): connect again with META_SHARE_ENABLED on.
create or replace function public.my_share_connections()
returns table (id uuid, platform text, auth_kind text, account_id text, username text, display_name text, status text,
               can_publish boolean, needs_reconnect boolean, missing_scopes text[], last_shared_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return query
  select c.id, c.platform, c.auth_kind, c.account_id, c.username, c.display_name, c.status,
         c.status = 'active' and cardinality(public.he_share_missing_scopes(c.platform, c.auth_kind, c.scopes)) = 0,
         c.status = 'reauth_needed' or (c.status = 'active' and cardinality(public.he_share_missing_scopes(c.platform, c.auth_kind, c.scopes)) > 0),
         public.he_share_missing_scopes(c.platform, c.auth_kind, c.scopes),
         (select max(s.created_at) from public.social_shares s where s.connection_id = c.id and s.status = 'posted')
  from public.social_connections c
  where c.owner_id = uid and c.status <> 'revoked'
  order by c.created_at;
end $$;

-- ───────────── 3. share log for clients ─────────────
create or replace function public.my_shares(p_limit integer default 50, p_before timestamptz default null, p_all boolean default false)
returns table (id uuid, request_id uuid, owner_id uuid, connection_id uuid, platform text, username text, kind text, event_ids uuid[],
               flyer_keys text[], item_count integer, caption text, dry_run boolean, status text, permalink text, error_code text, error text,
               created_at timestamptz, finished_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); adm boolean := public.he_is_admin();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return query
  select s.id, s.request_id, s.owner_id, s.connection_id, s.platform, c.username, s.kind, s.event_ids, s.flyer_keys, s.item_count, s.caption,
         s.dry_run, s.status, s.permalink, s.error_code, s.error, s.created_at, s.finished_at
  from public.social_shares s join public.social_connections c on c.id = s.connection_id
  where (s.owner_id = uid or (p_all and adm)) and (p_before is null or s.created_at < p_before)
  order by s.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;

-- ───────────── 4. service RPCs ─────────────
-- p_req: { connection_ids: uuid[], event_ids: uuid[], flyer_keys: text[], item_count, caption, content_hash, idempotency_key?,
--          dry_run, allow_repeat?, max_per_day? }
-- Raises (errcode / detail): 42501 he_cannot_create | P0002 connection_not_found | 22023 connection_inactive | 22023 needs_reconnect
-- | 42501 not_event_owner | 22023 not_shareable | 42501 flyer_not_yours | 22023 validation | 22023 caption_too_long
-- | 23505 duplicate_share | 55P03 share_in_progress | 54000 rate_limited. Same idempotency key again -> the existing rows, replay = true.
-- check_only = true: the same ownership / shareable / scope / caption checks, no rows, 0 connections allowed (the preview).
create or replace function public.social_share_begin(p_owner uuid, p_req jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  conn_ids uuid[]; ev_ids uuid[]; keys text[]; n int; cap text := coalesce(p_req->>'caption', ''); hash text := p_req->>'content_hash';
  idem text := nullif(p_req->>'idempotency_key', ''); dry boolean := coalesce((p_req->>'dry_run')::boolean, false);
  chk boolean := coalesce((p_req->>'check_only')::boolean, false);
  max_day int := greatest(1, least(coalesce((p_req->>'max_per_day')::int, 25), 500)); adm boolean; c public.social_connections;
  rid uuid := gen_random_uuid(); posts jsonb := '[]'; missing text[]; used int; k text; e record; existing jsonb; i int; sid uuid; out jsonb := '[]';
begin
  if p_owner is null or not public.he_can_create(p_owner) then
    raise exception 'Only admins and approved promoters or venues can share' using errcode = '42501', detail = 'he_cannot_create';
  end if;
  adm := exists (select 1 from public.app_admins a where a.user_id = p_owner);
  select coalesce(array_agg(x order by o), '{}') into conn_ids
    from (select distinct on (x::uuid) x::uuid as x, o from jsonb_array_elements_text(coalesce(p_req->'connection_ids', '[]')) with ordinality t(x, o) order by x::uuid, o) d;
  select coalesce(array_agg(x::uuid order by o), '{}') into ev_ids from jsonb_array_elements_text(coalesce(p_req->'event_ids', '[]')) with ordinality t(x, o);
  select coalesce(array_agg(x order by o), '{}') into keys from jsonb_array_elements_text(coalesce(p_req->'flyer_keys', '[]')) with ordinality t(x, o);
  n := cardinality(ev_ids) + cardinality(keys);
  if (cardinality(conn_ids) < 1 and not chk) or cardinality(conn_ids) > 4 then
    raise exception 'Pick 1 to 4 connected accounts' using errcode = '22023', detail = 'validation';
  end if;
  if n < 1 or n > 10 then raise exception 'Pick 1 to 10 flyers or events' using errcode = '22023', detail = 'validation'; end if;
  if (select count(distinct x) from unnest(ev_ids) x) <> cardinality(ev_ids) or (select count(distinct x) from unnest(keys) x) <> cardinality(keys) then
    raise exception 'The same flyer is picked twice' using errcode = '22023', detail = 'validation';
  end if;
  if not chk and (hash is null or hash !~ '^[0-9a-f]{16,64}$') then raise exception 'content_hash required' using errcode = '22023', detail = 'validation'; end if;
  if idem is not null and idem !~ '^[A-Za-z0-9._:-]{8,100}$' then
    raise exception 'idempotency_key is 8-100 of A-Z a-z 0-9 . _ : -' using errcode = '22023', detail = 'validation';
  end if;

  -- one share at a time per user; the checks below see every earlier row
  perform pg_advisory_xact_lock(hashtextextended('social_share:' || p_owner::text, 0));

  if idem is not null and not chk then
    select jsonb_agg(jsonb_build_object('id', s.id, 'connection_id', s.connection_id, 'platform', s.platform, 'status', s.status,
                                        'permalink', s.permalink, 'error_code', s.error_code, 'error', s.error) order by s.created_at), min(s.request_id::text)
      into existing, k
      from public.social_shares s where s.owner_id = p_owner and s.idempotency_key = idem;
    if existing is not null then return jsonb_build_object('request_id', k, 'replay', true, 'posts', existing); end if;
  end if;

  -- a row still 'posting' after 15 minutes: the function died mid-call; we do not know whether Meta published it
  update public.social_shares set status = 'unknown', error_code = 'outcome_unknown',
         error = 'The post may or may not have gone out; check the account before sharing again', finished_at = now(), updated_at = now()
   where owner_id = p_owner and status = 'posting' and created_at < now() - interval '15 minutes';
  if not chk and exists (select 1 from public.social_shares s where s.owner_id = p_owner and s.status = 'posting') then
    raise exception 'Another share is still being posted; wait for it to finish' using errcode = '55P03', detail = 'share_in_progress';
  end if;

  -- per-user limit over 24 hours, counted in posts (one per account); dry runs are not counted
  select count(*) into used from public.social_shares s
   where s.owner_id = p_owner and not s.dry_run and s.status <> 'failed' and s.created_at > now() - interval '24 hours';
  if not dry and not chk and used + cardinality(conn_ids) > max_day then
    raise exception 'Share limit reached: % posts in 24 hours', max_day using errcode = '54000', detail = 'rate_limited';
  end if;

  -- events: own (admins: any), shareable (live, not hidden / cancelled / postponed, has a flyer)
  for e in select x.id, ev.owner_id, ev.id is not null as found, public.he_social_shareable(x.id) as ok
             from unnest(ev_ids) x(id) left join public.events ev on ev.id = x.id loop
    if not e.found then raise exception 'No such event' using errcode = 'P0002', detail = 'not_found', hint = jsonb_build_object('event_id', e.id)::text; end if;
    if not adm and e.owner_id is distinct from p_owner then
      raise exception 'You can only share your own events' using errcode = '42501', detail = 'not_event_owner', hint = jsonb_build_object('event_id', e.id)::text;
    end if;
    if not e.ok then
      raise exception 'This event cannot be shared (hidden, cancelled, postponed, removed or no flyer)' using errcode = '22023', detail = 'not_shareable', hint = jsonb_build_object('event_id', e.id)::text;
    end if;
  end loop;

  -- flyer keys: files you uploaded (u/<your id>/...); admins any user folder. Images only (a video flyer shares its poster image).
  foreach k in array keys loop
    if k !~* '^u/[0-9a-f-]{36}/[A-Za-z0-9._~%@+\-]{1,200}\.(jpe?g|png|webp|avif|gif)$' or k like '%..%'
       or (not adm and split_part(k, '/', 2) <> p_owner::text) then
      raise exception 'You can only share flyers you uploaded' using errcode = '42501', detail = 'flyer_not_yours', hint = jsonb_build_object('flyer_key', k)::text;
    end if;
  end loop;

  -- connections: yours, active, with the publish permission
  for c in select * from public.social_connections sc where sc.id = any(conn_ids) order by array_position(conn_ids, sc.id) loop
    if c.owner_id <> p_owner then raise exception 'No such connection' using errcode = 'P0002', detail = 'connection_not_found'; end if;
    if c.status <> 'active' then
      raise exception 'Reconnect % first', coalesce(c.username, c.platform) using errcode = '22023',
        detail = case when c.status = 'reauth_needed' then 'needs_reconnect' else 'connection_inactive' end;
    end if;
    missing := public.he_share_missing_scopes(c.platform, c.auth_kind, c.scopes);
    if cardinality(missing) > 0 then
      raise exception 'Reconnect % to allow posting (missing %)', coalesce(c.username, c.platform), array_to_string(missing, ', ')
        using errcode = '22023', detail = 'needs_reconnect';
    end if;
    if c.platform = 'instagram' and length(cap) > 2200 then
      raise exception 'The Instagram caption is % characters (limit 2200)', length(cap) using errcode = '22023', detail = 'caption_too_long';
    end if;
    if length(cap) > 5000 then raise exception 'The caption is % characters (limit 5000)', length(cap) using errcode = '22023', detail = 'caption_too_long'; end if;
    if not dry and not chk and not coalesce((p_req->>'allow_repeat')::boolean, false) and exists (
         select 1 from public.social_shares s where s.connection_id = c.id and s.content_hash = hash and s.status in ('posting', 'posted', 'unknown')
            and not s.dry_run and s.created_at > now() - interval '24 hours') then
      raise exception 'This was already posted to % in the last 24 hours', coalesce(c.username, c.platform) using errcode = '23505', detail = 'duplicate_share';
    end if;
    posts := posts || jsonb_build_object('connection_id', c.id, 'platform', c.platform, 'auth_kind', c.auth_kind, 'account_id', c.account_id,
                                         'page_id', c.page_id, 'username', c.username,
                                         'kind', case when n = 1 then 'photo' when c.platform = 'instagram' then 'carousel' else 'album' end);
  end loop;
  if jsonb_array_length(posts) <> cardinality(conn_ids) then
    raise exception 'No such connection' using errcode = 'P0002', detail = 'connection_not_found';
  end if;

  if chk then return jsonb_build_object('check_only', true, 'posts', posts, 'cards', public.he_social_cards(ev_ids), 'used_24h', used, 'max_per_day', max_day); end if;
  for i in 0 .. jsonb_array_length(posts) - 1 loop
    insert into public.social_shares (request_id, owner_id, connection_id, platform, kind, event_ids, flyer_keys, item_count, caption,
                                      content_hash, idempotency_key, dry_run)
    values (rid, p_owner, (posts->i->>'connection_id')::uuid, posts->i->>'platform', posts->i->>'kind', ev_ids, keys, n, cap, hash, idem, dry)
    returning id into sid;
    out := out || jsonb_build_array(posts->i || jsonb_build_object('id', sid));
  end loop;
  return jsonb_build_object('request_id', rid, 'replay', false, 'posts', out, 'cards', public.he_social_cards(ev_ids));
end $$;

-- Outcome of one post. p_status: posted | failed. A posted row is never changed again; 'unknown' (stuck) may still become posted.
create or replace function public.social_share_finish(p_id uuid, p_status text, p_external_id text default null, p_permalink text default null,
  p_error_code text default null, p_error text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_shares;
begin
  if p_status not in ('posted', 'failed') then raise exception 'p_status is posted or failed' using errcode = '22023', detail = 'validation'; end if;
  update public.social_shares set status = p_status,
         external_id = case when p_status = 'posted' then left(p_external_id, 100) end,
         permalink = case when p_status = 'posted' and p_permalink ~ '^https://' then left(p_permalink, 500) end,
         error_code = case when p_status = 'failed' then left(coalesce(p_error_code, 'meta_error'), 60) end,
         error = case when p_status = 'failed' then left(p_error, 300) end,
         finished_at = now(), updated_at = now()
   where id = p_id and (status = 'posting' or (status = 'unknown' and p_status = 'posted'))
  returning * into s;
  if not found then select * into s from public.social_shares where id = p_id; end if;
  if s.id is null then raise exception 'No such share' using errcode = 'P0002', detail = 'not_found'; end if;
  return jsonb_build_object('id', s.id, 'status', s.status, 'permalink', s.permalink);
end $$;

-- Meta data deletion (social_import_delete_meta_user clears meta_user_id): drop the Meta ids we kept for that user's posts.
create or replace function public.he_share_scrub_meta() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.social_shares set external_id = null, permalink = null, updated_at = now() where connection_id = new.id;
  return new;
end $$;
drop trigger if exists social_shares_scrub_meta on public.social_connections;
create trigger social_shares_scrub_meta after update of meta_user_id on public.social_connections
  for each row when (old.meta_user_id is not null and new.meta_user_id is null) execute function public.he_share_scrub_meta();

-- ───────────── 5. grants ─────────────
revoke all on function public.he_share_missing_scopes(text, text, text[]), public.my_share_connections(),
  public.my_shares(integer, timestamptz, boolean), public.social_share_begin(uuid, jsonb),
  public.social_share_finish(uuid, text, text, text, text, text), public.he_share_scrub_meta() from public, anon, authenticated;
grant execute on function public.he_share_missing_scopes(text, text, text[]), public.my_share_connections(),
  public.my_shares(integer, timestamptz, boolean) to authenticated, service_role;
grant execute on function public.social_share_begin(uuid, jsonb), public.social_share_finish(uuid, text, text, text, text, text) to service_role;

notify pgrst, 'reload schema';
