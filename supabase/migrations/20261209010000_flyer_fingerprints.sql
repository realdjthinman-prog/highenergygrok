-- Phase B: flyer fingerprints (exact SHA-256 + 64-bit dHash + size) on events and event_media, plus the tables the
-- dedup engine (20261209020000) uses: config, match log, storage cleanup queue, notifications.
-- Requires 20261209000000_auth_ownership.sql. Safe to re-run. Paste the whole file in the SQL editor.
-- Fingerprints are written ONLY by submit_flyer (from api/fingerprint.js results) and by the backfill paste file.

do $$ begin
  if to_regprocedure('public.he_can_manage(uuid)') is null then raise exception 'Run 20261209000000_auth_ownership.sql first'; end if;
end $$;

-- ───────────── 1. columns ─────────────
alter table public.events
  add column if not exists flyer_hash          text,      -- sha256 of the stored primary flyer (video: of the original)
  add column if not exists flyer_phash         text,      -- dHash (16 hex) of the flyer image / video poster
  add column if not exists flyer_width         integer,
  add column if not exists flyer_height        integer,
  add column if not exists flyer_bytes         bigint,
  add column if not exists flyer_mime          text,
  add column if not exists flyer_fp_version    smallint,
  add column if not exists flyer_fp_verified   boolean not null default false, -- true = made by api/fingerprint.js (signed) or the backfill
  add column if not exists flyer_storage_paths text[] not null default '{}',     -- our bucket objects of the primary flyer (for cleanup)
  add column if not exists primary_extracted   jsonb,     -- what the analysis read from the primary flyer
  add column if not exists field_sources       jsonb not null default '{}'::jsonb, -- {"start_time": "<media id>" | "primary" | "owner"}
  add column if not exists media_count         integer not null default 0;

alter table public.event_media
  add column if not exists sha256         text,
  add column if not exists phash          text,
  add column if not exists width          integer,
  add column if not exists height         integer,
  add column if not exists bytes          bigint,
  add column if not exists mime           text,
  add column if not exists fp_version     smallint,
  add column if not exists fp_verified    boolean not null default false,
  add column if not exists storage_paths  text[] not null default '{}',
  add column if not exists poster_url     text,
  add column if not exists source         text,          -- upload | legacy | primary (a former primary flyer)
  add column if not exists is_flyer       boolean not null default false, -- a promo flyer (counts in the "every flyer once" set)
  add column if not exists extracted      jsonb,         -- what the analysis read from THIS flyer
  add column if not exists diff           jsonb,         -- for pending items: what it would change on the event
  add column if not exists uploaded_by    uuid,
  add column if not exists reviewed_by    uuid,
  add column if not exists reviewed_at    timestamptz,
  add column if not exists rejected_reason text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'events_flyer_fp_format') then
    alter table public.events add constraint events_flyer_fp_format check (
      (flyer_hash is null or flyer_hash ~ '^[0-9a-f]{64}$') and (flyer_phash is null or flyer_phash ~ '^[0-9a-f]{16}$')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'event_media_fp_format') then
    alter table public.event_media add constraint event_media_fp_format check (
      (sha256 is null or sha256 ~ '^[0-9a-f]{64}$') and (phash is null or phash ~ '^[0-9a-f]{16}$')) not valid;
  end if;
end $$;

-- Calendar day of an event row: event_date is a UTC-midnight timestamptz on live (date / timestamp / text elsewhere).
do $$
declare dtype text; expr text;
begin
  select format_type(a.atttypid, a.atttypmod) into dtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'event_date' and not a.attisdropped;
  expr := case
    when dtype = 'date' then 'd'
    when dtype like 'timestamp with time zone%' then '(d at time zone ''UTC'')::date'
    when dtype like 'timestamp%' then 'd::date'
    else 'left(d::text, 10)::date' end;
  execute format('create or replace function public.he_event_day(d %s) returns date language sql immutable parallel safe set search_path = public, pg_temp as %L',
                 dtype, 'select ' || expr);
end $$;

-- the same file can be attached to an event only once (rejected rows don't count)
create unique index if not exists event_media_event_sha_uniq on public.event_media (event_id, sha256) where sha256 is not null and status <> 'rejected';
-- the same file is the primary flyer of at most one live event per date (same file on another date = a new event)
create unique index if not exists events_flyer_hash_day_uniq on public.events (flyer_hash, public.he_event_day(event_date)) where flyer_hash is not null and removed_at is null;
create index if not exists events_flyer_hash_idx on public.events (flyer_hash) where flyer_hash is not null;
create index if not exists events_event_day_idx on public.events (public.he_event_day(event_date));
create index if not exists event_media_sha_idx on public.event_media (sha256) where sha256 is not null;

-- ───────────── 2. private settings, config, logs, queues ─────────────
create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;
create table if not exists he_private.settings (key text primary key, value text not null, updated_at timestamptz not null default now());
revoke all on he_private.settings from public, anon, authenticated;
-- To verify fingerprints from api/fingerprint.js, set the same random key here and in Vercel (FINGERPRINT_HMAC_KEY):
--   insert into he_private.settings(key, value) values ('fingerprint_hmac_key', '<64 hex chars>')
--   on conflict (key) do update set value = excluded.value, updated_at = now();

create table if not exists public.he_dedup_config (key text primary key, value numeric not null, note text);
insert into public.he_dedup_config (key, value, note) values
  ('dhash_threshold', 10, 'max Hamming distance (of 64 bits) that counts as the same picture'),
  ('score_likely', 70, 'similarity score >= this: likely the same flyer'),
  ('score_strong', 90, 'similarity score >= this: strong match'),
  ('date_window_days', 1, 'a same-file upload within this many days of an event date asks instead of creating')
on conflict (key) do nothing;
alter table public.he_dedup_config enable row level security;
revoke all on public.he_dedup_config from anon, authenticated;

create table if not exists public.flyer_match_log (
  id bigserial primary key, at timestamptz not null default now(), user_id uuid, sha256 text, phash text,
  event_id uuid, candidate_event_id uuid, distance integer, score integer, action text, detail jsonb);
alter table public.flyer_match_log enable row level security;
revoke all on public.flyer_match_log from anon, authenticated;
create index if not exists flyer_match_log_at_idx on public.flyer_match_log (at desc);

-- Files to delete later. Only the service-role sweep (api/storage-sweep.js) deletes, and only if nothing references them.
create table if not exists public.storage_cleanup (
  id bigserial primary key, bucket text not null default 'flyers', path text not null, reason text, event_id uuid,
  queued_by uuid, queued_at timestamptz not null default now(), not_before timestamptz not null default now() + interval '24 hours',
  done_at timestamptz, attempts integer not null default 0, last_error text, kept_reason text);
create unique index if not exists storage_cleanup_open_uniq on public.storage_cleanup (bucket, path) where done_at is null;
alter table public.storage_cleanup enable row level security;
revoke all on public.storage_cleanup from anon, authenticated;

create table if not exists public.notifications (
  id bigserial primary key, user_id uuid not null, kind text not null, event_id uuid, media_id uuid,
  title text not null, body text, created_at timestamptz not null default now(), read_at timestamptz);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
drop policy if exists notifications_own on public.notifications;
create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());

create or replace function public.mark_notifications_read(p_ids bigint[] default null) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  perform public.he_require_user();
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.mark_notifications_read(bigint[]) from public, anon;
grant execute on function public.mark_notifications_read(bigint[]) to authenticated, service_role;

-- ───────────── 3. helpers ─────────────
create or replace function public.he_hamming(a text, b text) returns integer
language sql immutable parallel safe set search_path = public, pg_temp as $$
  select case when a ~ '^[0-9a-f]{16}$' and b ~ '^[0-9a-f]{16}$'
              then bit_count(('x' || a)::bit(64) # ('x' || b)::bit(64))::integer end
$$;
create or replace function public.he_similarity(a text, b text) returns integer
language sql immutable parallel safe set search_path = public, pg_temp as $$
  select case when public.he_hamming(a, b) is null then null else greatest(0, round(100 * (1 - public.he_hamming(a, b) / 32.0)))::integer end
$$;
create or replace function public.he_dedup_value(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select value from public.he_dedup_config where key = p_key), p_default)
$$;
revoke all on function public.he_dedup_value(text, numeric) from public, anon, authenticated;

-- Same string as fpPayload() in api/_lib/fingerprint.js
create or replace function public.he_fp_payload(p_fp jsonb, p_url text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select concat_ws('|', coalesce(p_fp->>'v', '1'), p_fp->>'sha256', coalesce(p_fp->>'phash', ''), coalesce(p_fp->>'width', ''),
                   coalesce(p_fp->>'height', ''), coalesce(p_fp->>'bytes', ''), coalesce(p_url, ''))
$$;

-- true when p_fp carries a valid signature from api/fingerprint.js
create or replace function public.he_fp_verified(p_fp jsonb) returns boolean
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare k text; want text;
begin
  if p_fp is null or coalesce(p_fp->>'sig', '') = '' then return false; end if;
  select value into k from he_private.settings where key = 'fingerprint_hmac_key';
  if k is null then return false; end if;
  want := encode(hmac(public.he_fp_payload(p_fp, p_fp->>'url'), k, 'sha256'), 'hex');
  return want = lower(p_fp->>'sig');
end $$;
revoke all on function public.he_fp_verified(jsonb) from public, anon, authenticated;

-- Normalised fingerprint from a client payload; null when it's malformed.
create or replace function public.he_fp_clean(p_fp jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select case when p_fp is null or coalesce(p_fp->>'sha256', '') !~ '^[0-9a-f]{64}$' then null
         else jsonb_strip_nulls(jsonb_build_object(
           'sha256', p_fp->>'sha256',
           'phash', case when p_fp->>'phash' ~ '^[0-9a-f]{16}$' then p_fp->>'phash' end,
           'width', case when p_fp->>'width' ~ '^\d{1,6}$' then (p_fp->>'width')::int end,
           'height', case when p_fp->>'height' ~ '^\d{1,6}$' then (p_fp->>'height')::int end,
           'bytes', case when p_fp->>'bytes' ~ '^\d{1,12}$' then (p_fp->>'bytes')::bigint end,
           'mime', left(p_fp->>'mime', 60), 'v', case when p_fp->>'v' ~ '^\d{1,3}$' then (p_fp->>'v')::int end)) end
$$;

-- Every flyer of an event (primary + promo flyers that aren't rejected): the "each flyer once" set.
create or replace function public.he_event_flyers(p_event_id uuid)
returns table (kind text, media_id uuid, sha256 text, phash text, width integer, height integer, bytes bigint, status text)
language sql stable security definer set search_path = public, pg_temp as $$
  select 'primary', null::uuid, e.flyer_hash, e.flyer_phash, e.flyer_width, e.flyer_height, e.flyer_bytes, 'approved'
    from public.events e where e.id = p_event_id and (e.flyer_hash is not null or e.flyer_phash is not null)
  union all
  select 'promo', m.id, m.sha256, m.phash, m.width, m.height, m.bytes, m.status
    from public.event_media m where m.event_id = p_event_id and m.is_flyer and m.status <> 'rejected'
$$;
revoke all on function public.he_event_flyers(uuid) from public, anon, authenticated;

-- ───────────── 4. pre-check (browser SHA before upload; a WARNING only, never blocks) ─────────────
-- -> [{event_id, title, event_date, venue, same_date, near_date, mine}]  (live events with that exact file)
create or replace function public.check_flyer_duplicate(p_sha256 text, p_event_date date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare win int := public.he_dedup_value('date_window_days', 1)::int;
begin
  perform public.he_require_user();
  if coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'event_date' desc) from (
      select jsonb_build_object('event_id', e.id, 'title', e.title, 'event_date', public.he_event_day(e.event_date), 'venue', e.venue,
               'same_date', p_event_date is not null and public.he_event_day(e.event_date) = p_event_date,
               'near_date', p_event_date is not null and abs(public.he_event_day(e.event_date) - p_event_date) <= win,
               'mine', e.owner_id = auth.uid(), 'as', h.kind) as x
        from (select ev.id as event_id, 'primary' as kind from public.events ev where ev.flyer_hash = p_sha256
              union select m.event_id, 'promo' from public.event_media m where m.sha256 = p_sha256 and m.status <> 'rejected') h
        join public.events e on e.id = h.event_id
       where e.removed_at is null
       limit 10) s), '[]'::jsonb);
end $$;
revoke all on function public.check_flyer_duplicate(text, date) from public, anon;
grant execute on function public.check_flyer_duplicate(text, date) to authenticated, service_role;

-- ───────────── 5. media_count (all approved media types) ─────────────
create or replace function public.he_refresh_media_count(p_event_id uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.events e set media_count = (select count(*) from public.event_media m where m.event_id = e.id and m.status = 'approved')
   where e.id = p_event_id
$$;
revoke all on function public.he_refresh_media_count(uuid) from public, anon, authenticated;

create or replace function public.he_event_media_count_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.he_refresh_media_count(old.event_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.event_id is distinct from old.event_id or new.status is distinct from old.status) then
    perform public.he_refresh_media_count(new.event_id);
  end if;
  return null;
end $$;
revoke all on function public.he_event_media_count_trg() from public, anon, authenticated;
drop trigger if exists he_event_media_count on public.event_media;
create trigger he_event_media_count after insert or update of status, event_id or delete on public.event_media
  for each row execute function public.he_event_media_count_trg();
update public.events e set media_count = c.n
  from (select event_id, count(*) n from public.event_media where status = 'approved' group by event_id) c
 where c.event_id = e.id and e.media_count is distinct from c.n;

-- ───────────── 6. read-only view for the backfill / calibration (SQL editor only) ─────────────
create or replace view public.he_flyer_fingerprints as
  select e.id as event_id, 'primary'::text as kind, null::uuid as media_id, public.he_event_day(e.event_date) as event_day, e.recurring_group_id, e.flyer_url as url,
         e.flyer_hash as sha256, e.flyer_phash as phash, e.flyer_width as width, e.flyer_height as height, e.flyer_bytes as bytes
    from public.events e
  union all
  select m.event_id, 'promo', m.id, public.he_event_day(e.event_date), e.recurring_group_id, m.url, m.sha256, m.phash, m.width, m.height, m.bytes
    from public.event_media m join public.events e on e.id = m.event_id where m.is_flyer;
revoke all on public.he_flyer_fingerprints from public, anon, authenticated;

-- ───────────── 7. storing fingerprints from submit_flyer ─────────────
-- Only a fingerprint SIGNED by api/fingerprint.js for this very file is stored (else someone could claim another
-- flyer's hash and make real uploads of it "match" their event). Unsigned -> nothing stored, the event still posts.
-- -> the cleaned fingerprint that was stored, or null
create or replace function public.he_store_primary_fp(p_event_id uuid, p_fp jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; fp jsonb := public.he_fp_clean(p_fp); paths text[]; uid text := coalesce(auth.uid()::text, '');
begin
  select id, flyer_url, flyer_media_url into e from public.events where id = p_event_id;
  if not found then return null; end if;
  -- our bucket objects of this flyer (only the caller's own folder; legacy highenergy.app files are never listed)
  select coalesce(array_agg(x), '{}') into paths
    from jsonb_array_elements_text(case when jsonb_typeof(p_fp->'storage_paths') = 'array' then p_fp->'storage_paths' else '[]' end) x
   where x ~ ('^u/' || uid || '/[A-Za-z0-9._~%@+-]{1,200}$') and uid <> '';
  update public.events set flyer_storage_paths = paths where id = p_event_id and paths <> '{}';
  if fp is null or not public.he_fp_verified(p_fp) or (p_fp->>'url') is distinct from coalesce(e.flyer_media_url, e.flyer_url) then
    insert into public.flyer_match_log (user_id, sha256, event_id, action, detail)
      values (auth.uid(), fp->>'sha256', p_event_id, 'fp_not_stored', jsonb_build_object('signed', coalesce(p_fp->>'sig', '') <> ''));
    return null;
  end if;
  update public.events set flyer_hash = fp->>'sha256', flyer_phash = fp->>'phash', flyer_width = (fp->>'width')::int,
         flyer_height = (fp->>'height')::int, flyer_bytes = (fp->>'bytes')::bigint, flyer_mime = fp->>'mime',
         flyer_fp_version = coalesce((fp->>'v')::int, 1), flyer_fp_verified = true
   where id = p_event_id;
  return fp;
end $$;
revoke all on function public.he_store_primary_fp(uuid, jsonb) from public, anon, authenticated;

-- submit_flyer, Phase B: create + owner + media + fingerprint. (20261209020000 replaces it with attach-or-create.)
-- (skipped when the dedup engine 20261209020000 is installed, so re-running this file never downgrades it)
do $x$ begin
  if to_regprocedure('public.he_find_candidate(jsonb,jsonb,jsonb,jsonb)') is null then
    execute $fn$
create or replace function public.submit_flyer(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb,
  p_fp jsonb default null, p_extracted jsonb default null, p_choice jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid; v jsonb; eid uuid;
begin
  uid := public.he_require_user();
  v := public.publish_event(p_event, p_venue, p_people, p_corrections);
  eid := (v->>'event_id')::uuid;
  update public.events set owner_id = uid, primary_extracted = p_extracted where id = eid and owner_id is null;
  perform public.he_apply_flyer_media(eid, p_fp);
  perform public.he_store_primary_fp(eid, p_fp);
  return v || jsonb_build_object('action', 'created');
end $$
    $fn$;
  end if;
end $x$;
revoke all on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated, service_role;
