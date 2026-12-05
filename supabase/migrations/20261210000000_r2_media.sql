-- Cloudflare R2 media move (docs/r2-media/DEPLOY.md). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Requires 20261209000000_auth_ownership.sql .. 20261209020000_flyer_dedup_engine.sql (release 2026-12-05).
--
-- What it adds (nothing here changes any event, flyer or URL; the URL rewrite is a separate paste, r2_rewrite.sql):
--   he_private.media_migration       one row per file to copy: R2 key, source URL(s), size, sha256, etag, status
--   he_private.media_source(url)     DB value -> {key, src, alt, origin}; SQL twin of src/lib/mediaKeys.js legacySource
--   media_migration_seed()           fills media_migration from every media column + the Supabase `flyers` bucket
--   media_migration_claim/record/status/config   used only by api/media-migrate.js (service role)
--   he_media_url_ok(url)             new uploads may now point at our R2 public address as well as the flyers bucket
--   he_storage_referenced(path)      also sees R2 URLs, so the daily sweep never deletes a file that is still used
-- The R2 public address is stored in he_private.settings('r2_public_base') by api/media-migrate.js (it is not secret).

create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;
create table if not exists he_private.settings (key text primary key, value text not null, updated_at timestamptz not null default now());
revoke all on he_private.settings from public, anon, authenticated;

create table if not exists he_private.media_migration (
  id           bigserial primary key,
  key          text not null unique,          -- R2 object key, e.g. legacy/storage/flyers/x.jpeg or u/<user>/<file>
  src          text not null,                 -- URL fetched first
  alt          text,                          -- second URL to try (Replit dev hosts -> highenergy.app)
  origin       text not null,                 -- highenergy | replit | supabase
  ref_count    integer not null default 0,    -- DB values pointing at this file when last seeded
  first_ref    text,                          -- e.g. events.flyer_url:<row id>
  status       text not null default 'pending' check (status in ('pending','copied','verified','failed','dead','too_large')),
  attempts     integer not null default 0,
  claimed_at   timestamptz,
  used_src     text,                          -- which URL the bytes came from
  bytes        bigint,
  content_type text,
  sha256       text,                          -- of the source bytes
  etag         text,                          -- R2 ETag after the PUT
  r2_sha256    text,                          -- of the bytes read back from R2 (verify step)
  last_error   text,
  seeded_at    timestamptz not null default now(),
  copied_at    timestamptz,
  verified_at  timestamptz
);
-- Old URL of every row r2_rewrite.sql changes (r2_rewrite_undo.sql puts them back). Empty until the rewrite runs.
create table if not exists he_private.media_url_backup (
  id           bigserial primary key,
  tbl          text not null,
  col          text not null,
  row_id       text not null,
  old_value    text not null,
  new_value    text not null,
  key          text not null,
  rewritten_at timestamptz not null default now(),
  undone_at    timestamptz
);
create unique index if not exists media_url_backup_open_uniq on he_private.media_url_backup (tbl, col, row_id) where undone_at is null;
revoke all on he_private.media_url_backup from public, anon, authenticated;

create index if not exists media_migration_status_idx on he_private.media_migration (status, id);
revoke all on he_private.media_migration from public, anon, authenticated;

-- ───────────── key mapping (keep in step with src/lib/mediaKeys.js legacySource) ─────────────
create or replace function he_private.media_source(p_url text, out key text, out src text, out alt text, out origin text)
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  sb constant text := 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/';
  u text := btrim(p_url); host text; path text;
begin
  if u is null or u = '' or u ~* '^(data|blob):' then return; end if;
  if u like '//%' then u := 'https:' || u; end if;
  if left(u, length(sb)) = sb then
    path := split_part(substr(u, length(sb) + 1), '?', 1);
    if path ~* '^u/[0-9a-f-]{36}/[A-Za-z0-9._~%@+-]{1,200}$' and path not like '%..%' then
      key := path; src := sb || path; origin := 'supabase';
    end if;
    return;
  end if;
  if u ~* '^https?://' then
    host := lower(substring(u from '^[A-Za-z]+://(?:[^@/?#]*@)?([^/:?#]+)'));
    path := coalesce(substring(u from '^[A-Za-z]+://[^/?#]+(/[^?#]*)'), '/');
    if host is null or (host !~ '^(www\.)?highenergy\.app$' and host !~ '(^|\.)(replit\.dev|replit\.app|repl\.co)$') then return; end if;
  else
    path := case when u like '/%' then u else '/' || u end;
    path := split_part(split_part(path, '?', 1), '#', 1);
  end if;
  path := regexp_replace(path, '^/objects//objects/', '/objects/');
  path := regexp_replace(path, '/{2,}', '/', 'g');
  if path like '/flyers/%' then path := '/storage' || path; end if;
  if path !~ '^/(storage|objects)/[A-Za-z0-9._~%@+/-]{1,240}$' or path like '%..%' or path like '%/' or path ~ '[^/]{201,}' then return; end if;
  key := 'legacy' || path;
  if host is not null and host ~ '(^|\.)(replit\.dev|replit\.app|repl\.co)$' then
    src := 'https://' || host || path; alt := 'https://highenergy.app' || path; origin := 'replit';
  else
    src := 'https://highenergy.app' || path; origin := 'highenergy';
  end if;
end $$;
revoke all on function he_private.media_source(text) from public, anon, authenticated;

-- Media columns: (table, column, rewrite?). Provenance columns (flyer_original_url, original_url) are copied so the
-- files survive, but never rewritten: they record what the old system stored.
create or replace function he_private.media_columns()
returns table (tbl text, col text, rewrite boolean) language sql immutable set search_path = pg_catalog, pg_temp as $$
  values ('events','flyer_url',true), ('events','flyer_media_url',true), ('events','flyer_original_url',false),
         ('event_media','url',true), ('event_media','poster_url',true), ('event_media','thumbnail_url',true), ('event_media','original_url',false),
         ('flyer_history','url',true), ('flyer_history','original_url',false),
         ('flyer_corrections','flyer_url',true),
         ('people','image_url',true), ('venues','logo_url',true)
$$;
revoke all on function he_private.media_columns() from public, anon, authenticated;

-- All current references: (tbl, col, row_id, value, key, src, alt, origin). Only columns that exist are read.
create or replace function he_private.media_refs()
returns table (tbl text, col text, rewrite boolean, row_id text, val text, key text, src text, alt text, origin text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c record;
begin
  for c in select m.* from he_private.media_columns() m
            where exists (select 1 from information_schema.columns ic where ic.table_schema = 'public' and ic.table_name = m.tbl and ic.column_name = m.col)
  loop
    return query execute format(
      'select %L::text, %L::text, %L::boolean, t.id::text, t.%I::text, s.key, s.src, s.alt, s.origin
         from public.%I t cross join lateral he_private.media_source(t.%I::text) s
        where t.%I is not null and s.key is not null', c.tbl, c.col, c.rewrite, c.col, c.tbl, c.col, c.col);
  end loop;
end $$;
revoke all on function he_private.media_refs() from public, anon, authenticated;

-- ───────────── service-role API for api/media-migrate.js ─────────────
create or replace function public.media_migration_seed() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n_new int; n_all int;
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  with refs as (select * from he_private.media_refs()),
  bucket as (
    select o.name as key, 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/' || o.name as src
      from storage.objects o
     where to_regclass('storage.objects') is not null and o.bucket_id = 'flyers' and o.name ~* '^u/[0-9a-f-]{36}/[A-Za-z0-9._~%@+-]{1,200}$'),
  g as (
    select r.key,
           coalesce(min(r.src) filter (where r.origin <> 'replit'), min(r.src)) as src,
           case when bool_or(r.origin <> 'replit') then min(r.src) filter (where r.origin = 'replit') else min(r.alt) end as alt,
           case when bool_or(r.origin = 'highenergy') then 'highenergy' when bool_or(r.origin = 'supabase') then 'supabase' else 'replit' end as origin,
           count(*)::int as ref_count, min(r.tbl || '.' || r.col || ':' || r.row_id) as first_ref
      from refs r group by r.key
    union all
    select b.key, b.src, null, 'supabase', 0, 'storage.objects:flyers' from bucket b where not exists (select 1 from refs r where r.key = b.key)),
  ins as (
    insert into he_private.media_migration as m (key, src, alt, origin, ref_count, first_ref)
    select key, src, alt, origin, ref_count, first_ref from g
    on conflict (key) do update set ref_count = excluded.ref_count, alt = coalesce(m.alt, excluded.alt), seeded_at = now(),
      -- a dead / failed file gets another chance after a re-seed
      status = case when m.status in ('dead','failed') then 'pending' else m.status end,
      attempts = case when m.status in ('dead','failed') then 0 else m.attempts end
    returning (xmax = 0) as inserted)
  select count(*) filter (where inserted), count(*) into n_new, n_all from ins;
  return jsonb_build_object('seeded', n_all, 'new', n_new, 'total', (select count(*) from he_private.media_migration));
end $$;

-- storage.objects does not exist outside Supabase (local tests); fall back to refs only there.
do $$
begin
  if to_regclass('storage.objects') is null then
    execute $f$
    create or replace function public.media_migration_seed() returns jsonb
    language plpgsql security definer set search_path = public, pg_temp as $g$
    declare n_new int; n_all int;
    begin
      if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
      with refs as (select * from he_private.media_refs()),
      g as (
        select r.key,
               coalesce(min(r.src) filter (where r.origin <> 'replit'), min(r.src)) as src,
               case when bool_or(r.origin <> 'replit') then min(r.src) filter (where r.origin = 'replit') else min(r.alt) end as alt,
               case when bool_or(r.origin = 'highenergy') then 'highenergy' when bool_or(r.origin = 'supabase') then 'supabase' else 'replit' end as origin,
               count(*)::int as ref_count, min(r.tbl || '.' || r.col || ':' || r.row_id) as first_ref
          from refs r group by r.key),
      ins as (
        insert into he_private.media_migration as m (key, src, alt, origin, ref_count, first_ref)
        select key, src, alt, origin, ref_count, first_ref from g
        on conflict (key) do update set ref_count = excluded.ref_count, alt = coalesce(m.alt, excluded.alt), seeded_at = now(),
          status = case when m.status in ('dead','failed') then 'pending' else m.status end,
          attempts = case when m.status in ('dead','failed') then 0 else m.attempts end
        returning (xmax = 0) as inserted)
      select count(*) filter (where inserted), count(*) into n_new, n_all from ins;
      return jsonb_build_object('seeded', n_all, 'new', n_new, 'total', (select count(*) from he_private.media_migration));
    end $g$ $f$;
  end if;
end $$;

-- Next batch to work on. copy: pending / failed (fewer than 5 tries); verify: copied. A claim lasts 15 minutes.
create or replace function public.media_migration_claim(p_mode text default 'copy', p_limit integer default 10)
returns table (id bigint, key text, src text, alt text, bytes bigint, sha256 text, content_type text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  if p_mode not in ('copy', 'verify') then raise exception 'mode must be copy or verify'; end if;
  return query
    update he_private.media_migration m set claimed_at = now(), attempts = m.attempts + case when p_mode = 'copy' then 1 else 0 end
     where m.id in (select x.id from he_private.media_migration x
                     where (x.claimed_at is null or x.claimed_at < now() - interval '15 minutes')
                       and ((p_mode = 'copy' and (x.status = 'pending' or (x.status = 'failed' and x.attempts < 5)))
                         or (p_mode = 'verify' and x.status = 'copied'))
                     order by x.id limit greatest(1, least(coalesce(p_limit, 10), 50))
                     for update skip locked)
    returning m.id, m.key, m.src, m.alt, m.bytes, m.sha256, m.content_type;
end $$;

-- Result of one file. p_info: copy ok {used_src, bytes, content_type, sha256, etag}; copy fail {error, dead?, too_large?};
-- verify {r2_sha256, bytes}. Verify succeeds only when the bytes read back from R2 hash to the source sha256.
create or replace function public.media_migration_record(p_id bigint, p_mode text, p_ok boolean, p_info jsonb default '{}')
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare m he_private.media_migration; st text;
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  select * into m from he_private.media_migration where id = p_id for update;
  if not found then raise exception 'no such file %', p_id; end if;
  p_info := coalesce(p_info, '{}');
  if p_mode = 'copy' and p_ok then
    if coalesce(p_info->>'sha256', '') !~ '^[0-9a-f]{64}$' then raise exception 'sha256 missing'; end if;
    update he_private.media_migration set status = 'copied', used_src = p_info->>'used_src', bytes = (p_info->>'bytes')::bigint,
      content_type = left(p_info->>'content_type', 100), sha256 = p_info->>'sha256', etag = left(p_info->>'etag', 100),
      r2_sha256 = null, last_error = null, claimed_at = null, copied_at = now(), verified_at = null where id = p_id;
    st := 'copied';
  elsif p_mode = 'copy' then
    st := case when (p_info->>'too_large')::boolean then 'too_large' when (p_info->>'dead')::boolean then 'dead' else 'failed' end;
    update he_private.media_migration set status = st, last_error = left(p_info->>'error', 500), claimed_at = null where id = p_id;
  elsif p_mode = 'verify' then
    if p_ok and p_info->>'r2_sha256' = m.sha256 and (p_info->>'bytes')::bigint = m.bytes then
      update he_private.media_migration set status = 'verified', r2_sha256 = p_info->>'r2_sha256', verified_at = now(), last_error = null, claimed_at = null where id = p_id;
      st := 'verified';
    else
      update he_private.media_migration set status = 'failed', r2_sha256 = p_info->>'r2_sha256',
        last_error = left(coalesce(p_info->>'error', 'checksum mismatch after copy'), 500), claimed_at = null where id = p_id;
      st := 'failed';
    end if;
  else raise exception 'mode must be copy or verify';
  end if;
  return st;
end $$;

create or replace function public.media_migration_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total', (select count(*) from he_private.media_migration),
    'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from he_private.media_migration group by 1) s), '{}'),
    'bytes_copied', coalesce((select sum(bytes) from he_private.media_migration where status in ('copied','verified')), 0),
    'public_base', (select value from he_private.settings where key = 'r2_public_base'),
    'problems', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'status', status, 'error', last_error, 'src', src) order by id)
                            from (select * from he_private.media_migration where status in ('failed','dead','too_large') order by id limit 50) p), '[]'));
end $$;

-- Records the R2 public address (from Vercel env R2_PUBLIC_BASE). Not secret.
create or replace function public.media_migration_config(p_public_base text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare b text := rtrim(btrim(p_public_base), '/');
begin
  if not public.he_session_is_admin() then raise exception 'service role only' using errcode = '42501'; end if;
  if b !~ '^https://[a-z0-9.-]+$' then raise exception 'public base must look like https://pub-xxxx.r2.dev or https://media.highenergy.app'; end if;
  insert into he_private.settings (key, value) values ('r2_public_base', b)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return b;
end $$;

revoke all on function public.media_migration_seed(), public.media_migration_claim(text, integer), public.media_migration_record(bigint, text, boolean, jsonb),
  public.media_migration_status(), public.media_migration_config(text) from public, anon, authenticated;
grant execute on function public.media_migration_seed(), public.media_migration_claim(text, integer), public.media_migration_record(bigint, text, boolean, jsonb),
  public.media_migration_status(), public.media_migration_config(text) to service_role;

-- ───────────── new uploads may live in R2 ─────────────
-- A public object of the flyers bucket, or (once r2_public_base is set) <r2_public_base>/u/<user>/<file>.
create or replace function public.he_media_url_ok(u text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare b text;
begin
  if u is null or length(u) > 2000 or u like '%..%' then return false; end if;
  if u ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/flyers/[A-Za-z0-9._~%@+/-]{1,255}$' then return true; end if;
  select value into b from he_private.settings where key = 'r2_public_base';
  return b is not null and left(u, length(b) + 1) = b || '/'
     and substr(u, length(b) + 2) ~* '^u/[0-9a-f-]{36}/[A-Za-z0-9._~%@+-]{1,200}$';
end $$;
revoke all on function public.he_media_url_ok(text) from public, anon, authenticated;

-- Same as 20261209000000_auth_ownership.sql, except the URL check (he_media_url_ok).
create or replace function public.he_apply_flyer_media(p_event_id uuid, p_fp jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t text := p_fp->>'flyer_media_type'; u text := p_fp->>'flyer_media_url';
begin
  if p_fp is null or t is null or t = 'image' then
    if p_fp ? 'flyer_media_type' then update public.events set flyer_media_type = 'image', flyer_media_url = null where id = p_event_id; end if;
    return;
  end if;
  if t not in ('gif', 'video') then raise exception 'flyer_media_type must be image, gif or video'; end if;
  if not public.he_media_url_ok(u) then
    raise exception 'flyer_media_url must be a public object of the flyers bucket or of our R2 media address';
  end if;
  update public.events set flyer_media_type = t, flyer_media_url = u where id = p_event_id;
end $$;
revoke all on function public.he_apply_flyer_media(uuid, jsonb) from public, anon, authenticated;

-- Same as 20261209020000_flyer_dedup_engine.sql, plus: a URL ending in /<path> (R2 address) also counts as a use.
create or replace function public.he_storage_referenced(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.events e where e.flyer_url like '%/flyers/' || p_path or e.flyer_media_url like '%/flyers/' || p_path
                                                  or e.flyer_url like '%/' || p_path or e.flyer_media_url like '%/' || p_path
                                                  or p_path = any (e.flyer_storage_paths))
      or exists (select 1 from public.event_media m where m.status <> 'rejected'
                   and (m.url like '%/flyers/' || p_path or m.poster_url like '%/flyers/' || p_path
                        or m.url like '%/' || p_path or m.poster_url like '%/' || p_path or p_path = any (m.storage_paths)))
$$;
revoke all on function public.he_storage_referenced(text) from public, anon, authenticated;

select 'r2 media ready' as result,
       (select count(*) from he_private.media_migration) as files_listed,
       (select value from he_private.settings where key = 'r2_public_base') as r2_public_base;
