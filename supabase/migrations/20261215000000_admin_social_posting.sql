-- Admin social posting: share sets (filtered, hand-ordered events), posts to the brand Facebook Page / Instagram account,
-- scheduling, and the Tuesday weekend roundup. Contract: docs/admin-social/API.md.
-- Additive and idempotent: safe to run any number of times. Run AFTER 20261213000000_admin_event_tools.sql.
-- Touches no existing table, function or policy (only reads events / venues / people / event_people / app_admins, and
-- writes admin_audit_log and notifications rows).
--
-- Who can do what:
--   admin (app_admins)   every social_* RPC listed under "admin RPCs" (he_require_admin() inside each one)
--   service_role         the claim / finish / roundup RPCs used by the Vercel function (api/social/[action].js)
--   anyone else          nothing: no table grants, no RPC grants
-- No Meta token is stored anywhere in the database.

-- ───────────── 1. tables ─────────────
create table if not exists public.social_sets (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null default 'manual',
  name             text not null,
  status           text not null default 'draft',
  filter           jsonb not null default '{}'::jsonb,
  caption          text,                                  -- admin override; null = auto-built from flyer fields at post time
  caption_edited   boolean not null default false,        -- true only when the admin typed the caption; auto captions follow set order
  include_hashtags boolean not null default false,
  platforms        text[] not null default '{}',
  scheduled_for    timestamptz,
  weekend_start    date,                                  -- roundups: the Thursday of that weekend (Thu–Sun)
  content_hash     text,
  needs_review     boolean not null default false,
  approved_at      timestamptz,
  approved_by      uuid,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.social_sets drop constraint if exists social_sets_kind_check;
alter table public.social_sets add constraint social_sets_kind_check check (kind in ('manual', 'roundup'));
alter table public.social_sets drop constraint if exists social_sets_status_check;
alter table public.social_sets add constraint social_sets_status_check check (status in ('draft', 'scheduled', 'posting', 'posted', 'failed', 'cancelled'));
alter table public.social_sets drop constraint if exists social_sets_platforms_check;
alter table public.social_sets add constraint social_sets_platforms_check check (platforms <@ array['facebook', 'instagram']::text[]);
create index if not exists social_sets_status_idx on public.social_sets (status, scheduled_for);
create unique index if not exists social_sets_roundup_weekend_key on public.social_sets (weekend_start) where kind = 'roundup';
alter table public.social_sets add column if not exists caption_edited boolean not null default false;

create table if not exists public.social_set_items (
  id          uuid primary key default gen_random_uuid(),
  set_id      uuid not null references public.social_sets(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  sort_order  integer not null,
  created_at  timestamptz not null default now(),
  constraint social_set_items_set_event_key unique (set_id, event_id),
  constraint social_set_items_set_order_key unique (set_id, sort_order) deferrable initially deferred
);
create index if not exists social_set_items_event_idx on public.social_set_items (event_id);

create table if not exists public.social_posts (
  id               uuid primary key default gen_random_uuid(),
  set_id           uuid not null references public.social_sets(id) on delete cascade,
  platform         text not null,
  kind             text not null,
  status           text not null default 'scheduled',
  scheduled_for    timestamptz,
  caption          text,
  event_ids        uuid[] not null default '{}',
  external_id      text,
  permalink        text,
  error            text,
  idempotency_key  text not null,
  attempt          integer not null default 0,
  claimed_at       timestamptz,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  posted_at        timestamptz,
  constraint social_posts_idempotency_key unique (idempotency_key)
);
alter table public.social_posts drop constraint if exists social_posts_platform_check;
alter table public.social_posts add constraint social_posts_platform_check check (platform in ('facebook', 'instagram'));
alter table public.social_posts drop constraint if exists social_posts_kind_check;
alter table public.social_posts add constraint social_posts_kind_check check (kind in ('photo', 'carousel', 'album'));
alter table public.social_posts drop constraint if exists social_posts_status_check;
alter table public.social_posts add constraint social_posts_status_check check (status in ('scheduled', 'posting', 'posted', 'failed', 'cancelled'));
create index if not exists social_posts_due_idx on public.social_posts (status, scheduled_for);
create index if not exists social_posts_set_idx on public.social_posts (set_id, created_at);
-- The hard guarantee against double-posting: at most ONE live (scheduled / posting / posted) row per set and platform.
create unique index if not exists social_posts_one_live_key on public.social_posts (set_id, platform) where status in ('scheduled', 'posting', 'posted');

-- RLS: admins read; nobody writes directly (every write goes through the RPCs below).
alter table public.social_sets enable row level security;
alter table public.social_set_items enable row level security;
alter table public.social_posts enable row level security;
revoke all on public.social_sets, public.social_set_items, public.social_posts from public, anon, authenticated;
grant select on public.social_sets, public.social_set_items, public.social_posts to authenticated;
drop policy if exists social_sets_admin_read on public.social_sets;
create policy social_sets_admin_read on public.social_sets for select to authenticated using (public.he_is_admin());
drop policy if exists social_set_items_admin_read on public.social_set_items;
create policy social_set_items_admin_read on public.social_set_items for select to authenticated using (public.he_is_admin());
drop policy if exists social_posts_admin_read on public.social_posts;
create policy social_posts_admin_read on public.social_posts for select to authenticated using (public.he_is_admin());

-- ───────────── 2. helpers (internal) ─────────────
-- SQL editor (no JWT) or the service role. The claim / finish / roundup RPCs require it.
create or replace function public.he_social_is_service() returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare claims jsonb; r text;
begin
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then claims := null; end;
  r := coalesce(nullif(claims->>'role', ''), nullif(current_setting('request.jwt.claim.role', true), ''));
  return r is null or r in ('service_role', 'postgres', 'supabase_admin');
end $$;

create or replace function public.he_social_require_service() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.he_social_is_service() then raise exception 'Admins only' using errcode = '42501'; end if;
end $$;

-- Today in Detroit (event days are calendar dates, see he_event_day).
create or replace function public.he_social_today() returns date
language sql stable set search_path = public, pg_temp as $$ select (now() at time zone 'America/Detroit')::date $$;

-- An event that may be promoted: live, visible, not cancelled / postponed, and with a flyer.
create or replace function public.he_social_shareable(p_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.events e
                  where e.id = p_id and e.removed_at is null
                    and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
                    and coalesce(e.status, 'active') not in ('cancelled', 'postponed', 'removed')
                    and nullif(btrim(coalesce(e.flyer_url, '')), '') is not null)
$$;

create or replace function public.he_social_uuids(p jsonb, k text) returns uuid[]
language plpgsql immutable set search_path = public, pg_temp as $$
declare out uuid[] := '{}'; x text;
begin
  if p is null or jsonb_typeof(p->k) is distinct from 'array' then return out; end if;
  for x in select jsonb_array_elements_text(p->k) loop
    if x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'validation: % has a value that is not an id', k using errcode = '22023';
    end if;
    out := out || x::uuid;
  end loop;
  return out;
end $$;

create or replace function public.he_social_day(p jsonb, k text) returns date
language plpgsql immutable set search_path = public, pg_temp as $$
declare v text := nullif(btrim(coalesce(p->>k, '')), '');
begin
  if v is null then return null; end if;
  if v !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'validation: % must be YYYY-MM-DD', k using errcode = '22023'; end if;
  begin return v::date; exception when others then raise exception 'validation: % is not a real date', k using errcode = '22023'; end;
end $$;

-- Shareable event ids matching the filter. p_skip = one dimension to ignore ('venue' | 'promoter' | 'dj'), for facet counts.
-- AND across dimensions, OR within one. No dates -> today (Detroit) onward. Lineup filters use confirmed event_people rows.
create or replace function public.he_social_match(p_filter jsonb, p_skip text default null) returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v uuid[] := public.he_social_uuids(p_filter, 'venue_ids');
  pr uuid[] := public.he_social_uuids(p_filter, 'promoter_ids');
  dj uuid[] := public.he_social_uuids(p_filter, 'dj_ids');
  d_from date := public.he_social_day(p_filter, 'date_from');
  d_to date := public.he_social_day(p_filter, 'date_to');
begin
  if d_from is not null and d_to is not null and d_from > d_to then
    raise exception 'validation: date_from is after date_to' using errcode = '22023';
  end if;
  if d_from is null then d_from := public.he_social_today(); end if;
  return query
    select e.id from public.events e
     where e.removed_at is null and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
       and coalesce(e.status, 'active') not in ('cancelled', 'postponed', 'removed')
       and nullif(btrim(coalesce(e.flyer_url, '')), '') is not null
       and e.event_date is not null
       and public.he_event_day(e.event_date) >= d_from
       and (d_to is null or public.he_event_day(e.event_date) <= d_to)
       and (p_skip = 'venue' or cardinality(v) = 0 or e.venue_id = any (v))
       and (p_skip = 'promoter' or cardinality(pr) = 0 or exists (
             select 1 from public.event_people ep where ep.event_id = e.id and ep.role = 'promoter' and ep.status = 'confirmed' and ep.person_id = any (pr)))
       and (p_skip = 'dj' or cardinality(dj) = 0 or exists (
             select 1 from public.event_people ep where ep.event_id = e.id and ep.role = 'entertainer' and ep.status = 'confirmed' and ep.person_id = any (dj)));
end $$;

-- Event cards in the given order. Lineup names are the spelling on this flyer (raw_name), else people.name.
create or replace function public.he_social_cards(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'title', e.title, 'description', e.description, 'special_details', e.special_details, 'slug', e.slug,
           'event_date', to_char(public.he_event_day(e.event_date), 'YYYY-MM-DD'),
           'start_time', e.start_time, 'end_time', e.end_time,
           'venue', e.venue, 'venue_id', e.venue_id, 'city', vn.city,
           'flyer_url', e.flyer_url, 'flyer_hash', e.flyer_hash, 'status', e.status,
           'performers', e.performers, 'promoter', e.promoter,
           'ticket_pricing_tiers', e.ticket_pricing_tiers, 'ticket_price_raw', e.ticket_price_raw,
           'shareable', public.he_social_shareable(e.id),
           'entertainers', coalesce((select jsonb_agg(jsonb_build_object('id', ep.person_id, 'name', coalesce(nullif(btrim(ep.raw_name), ''), p.name))
                                                      order by ep.billing_order nulls last, ep.id)
                                       from public.event_people ep left join public.people p on p.id = ep.person_id
                                      where ep.event_id = e.id and ep.role = 'entertainer' and ep.status = 'confirmed'
                                        and coalesce(nullif(btrim(ep.raw_name), ''), p.name) is not null), '[]'::jsonb),
           'promoters', coalesce((select jsonb_agg(jsonb_build_object('id', ep.person_id, 'name', coalesce(nullif(btrim(ep.raw_name), ''), p.name))
                                                   order by ep.billing_order nulls last, ep.id)
                                    from public.event_people ep left join public.people p on p.id = ep.person_id
                                   where ep.event_id = e.id and ep.role = 'promoter' and ep.status = 'confirmed'
                                     and coalesce(nullif(btrim(ep.raw_name), ''), p.name) is not null), '[]'::jsonb)
         ) order by x.n), '[]'::jsonb)
    from unnest(p_ids) with ordinality x(id, n)
    join public.events e on e.id = x.id
    left join public.venues vn on vn.id = e.venue_id
$$;

-- Ordered event ids of a set.
create or replace function public.he_social_set_ids(p_set uuid) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(event_id order by sort_order), '{}') from public.social_set_items where set_id = p_set
$$;

-- Hash of what would be posted: order + each event's title, day, times, venue, flyer, status and lineup.
-- A change (new flyer, lineup edit, cancellation, ...) after a draft was made forces a fresh review.
create or replace function public.he_social_hash(p_set uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select md5(coalesce(string_agg(concat_ws('|', e.id, e.title, public.he_event_day(e.event_date), e.start_time, e.end_time, e.venue,
                                            e.flyer_url, coalesce(e.status, 'active'), coalesce(e.is_hidden, false), e.removed_at,
                                            (select string_agg(ep.role || ':' || coalesce(nullif(btrim(ep.raw_name), ''), p.name, ''), ',' order by ep.role, ep.billing_order nulls last, ep.id)
                                               from public.event_people ep left join public.people p on p.id = ep.person_id
                                              where ep.event_id = e.id and ep.status = 'confirmed' and ep.role in ('entertainer', 'promoter'))),
                             '#' order by i.sort_order), ''))
    from public.social_set_items i join public.events e on e.id = i.event_id
   where i.set_id = p_set
$$;

-- 1..10 distinct shareable events, else a validation error.
create or replace function public.he_social_check_events(p_ids uuid[]) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare bad uuid;
begin
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'validation: pick at least one event' using errcode = '22023'; end if;
  if cardinality(p_ids) > 10 then raise exception 'validation: a set holds at most 10 events' using errcode = '22023'; end if;
  if (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids) then raise exception 'validation: an event is listed twice' using errcode = '22023'; end if;
  select x into bad from unnest(p_ids) x where not exists (select 1 from public.events e where e.id = x) limit 1;
  if bad is not null then raise exception 'not_found: event % does not exist', bad using errcode = 'P0002'; end if;
  select x into bad from unnest(p_ids) x join public.events e on e.id = x where nullif(btrim(coalesce(e.flyer_url, '')), '') is null limit 1;
  if bad is not null then raise exception 'no_flyer: event % has no flyer', bad using errcode = '22023'; end if;
  select x into bad from unnest(p_ids) x where not public.he_social_shareable(x) limit 1;
  if bad is not null then raise exception 'event_not_shareable: event % is hidden, removed, cancelled or postponed', bad using errcode = '22023'; end if;
end $$;

create or replace function public.he_social_write_items(p_set uuid, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.social_set_items where set_id = p_set;
  insert into public.social_set_items (set_id, event_id, sort_order)
  select p_set, x.id, x.n from unnest(p_ids) with ordinality x(id, n);
end $$;

create or replace function public.he_social_platforms(p text[]) returns text[]
language plpgsql immutable set search_path = public, pg_temp as $$
declare out text[];
begin
  select coalesce(array_agg(distinct lower(btrim(x)) order by lower(btrim(x))), '{}') into out from unnest(coalesce(p, '{}')) x where nullif(btrim(x), '') is not null;
  if cardinality(out) = 0 then raise exception 'validation: pick facebook, instagram or both' using errcode = '22023'; end if;
  if not out <@ array['facebook', 'instagram'] then raise exception 'validation: unknown platform (use facebook or instagram)' using errcode = '22023'; end if;
  return out;
end $$;

create or replace function public.he_social_kind(p_platform text, p_n integer) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when p_n <= 1 then 'photo' when p_platform = 'instagram' then 'carousel' else 'album' end
$$;

-- Admin audit row for a set action (event_id null; the set id is in `after`).
create or replace function public.he_social_audit(p_action text, p_set uuid, p_after jsonb default '{}'::jsonb, p_actor uuid default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after)
  values (coalesce(auth.uid(), p_actor), case when auth.uid() is not null then 'admin' else 'sql' end, p_action, null, null,
          jsonb_build_object('set_id', p_set) || coalesce(p_after, '{}'::jsonb));
end $$;

create or replace function public.he_social_post_json(p public.social_posts) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'set_id', p.set_id, 'platform', p.platform, 'kind', p.kind, 'status', p.status,
    'scheduled_for', p.scheduled_for, 'caption', p.caption, 'event_ids', to_jsonb(p.event_ids), 'external_id', p.external_id,
    'permalink', p.permalink, 'error', p.error, 'idempotency_key', p.idempotency_key, 'attempt', p.attempt,
    'claimed_at', p.claimed_at, 'created_at', p.created_at, 'posted_at', p.posted_at)
$$;

create or replace function public.he_social_set_json(p_set uuid, p_full boolean default true) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
      'id', s.id, 'kind', s.kind, 'name', s.name, 'status', s.status, 'filter', s.filter,
      'caption', s.caption, 'caption_is_auto', s.caption is null, 'caption_edited', s.caption_edited, 'include_hashtags', s.include_hashtags,
      'platforms', to_jsonb(s.platforms), 'scheduled_for', s.scheduled_for,
      'weekend_start', s.weekend_start, 'weekend_end', s.weekend_start + 3,
      'content_hash', s.content_hash, 'needs_review', s.needs_review, 'approved_at', s.approved_at,
      'item_count', (select count(*) from public.social_set_items i where i.set_id = s.id),
      'created_at', s.created_at, 'updated_at', s.updated_at)
    || case when p_full then jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_build_object('event_id', c->>'id', 'sort_order', c.n, 'event', c.c) order by c.n)
                           from jsonb_array_elements(public.he_social_cards(public.he_social_set_ids(s.id))) with ordinality c(c, n)), '[]'::jsonb),
      'posts', coalesce((select jsonb_agg(public.he_social_post_json(p) order by p.created_at, p.platform)
                           from public.social_posts p where p.set_id = s.id), '[]'::jsonb))
      else '{}'::jsonb end
    from public.social_sets s where s.id = p_set
$$;

-- A set that is mid-post or posted cannot be edited.
create or replace function public.he_social_lock_set(p_set uuid, p_editable boolean default true) returns public.social_sets
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets;
begin
  select * into s from public.social_sets where id = p_set for update;
  if not found then raise exception 'not_found: set % does not exist', p_set using errcode = 'P0002'; end if;
  if p_editable and s.status in ('posting', 'posted') then raise exception 'conflict: the set is % and can no longer change', s.status using errcode = '55000'; end if;
  return s;
end $$;

-- ───────────── 3. admin RPCs ─────────────
create or replace function public.social_filter_options(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare f jsonb := coalesce(p_filter, '{}'::jsonb);
begin
  perform public.he_require_admin();
  return jsonb_build_object(
    'venues', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'count', v.n) order by lower(v.name), v.id)
                          from (select vn.id, vn.name, count(*) n from public.he_social_match(f, 'venue') m(id)
                                  join public.events e on e.id = m.id join public.venues vn on vn.id = e.venue_id
                                 group by vn.id, vn.name) v), '[]'::jsonb),
    'promoters', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'count', x.n) order by lower(x.name), x.id)
                             from (select p.id, p.name, count(distinct m.id) n from public.he_social_match(f, 'promoter') m(id)
                                     join public.event_people ep on ep.event_id = m.id and ep.role = 'promoter' and ep.status = 'confirmed'
                                     join public.people p on p.id = ep.person_id
                                    group by p.id, p.name) x), '[]'::jsonb),
    'djs', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'count', x.n) order by lower(x.name), x.id)
                       from (select p.id, p.name, count(distinct m.id) n from public.he_social_match(f, 'dj') m(id)
                               join public.event_people ep on ep.event_id = m.id and ep.role = 'entertainer' and ep.status = 'confirmed'
                               join public.people p on p.id = ep.person_id
                              group by p.id, p.name) x), '[]'::jsonb));
end $$;

create or replace function public.social_search_events(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare ids uuid[];
begin
  perform public.he_require_admin();
  select coalesce(array_agg(x.id order by x.d, x.st nulls last, lower(x.title), x.id), '{}') into ids
    from (select e.id, public.he_event_day(e.event_date) d, e.start_time st, coalesce(e.title, '') title
            from public.he_social_match(coalesce(p_filter, '{}'::jsonb)) m(id) join public.events e on e.id = m.id
           order by 2, 3 nulls last, lower(coalesce(e.title, '')), e.id limit 100) x;
  return public.he_social_cards(ids);
end $$;

-- Any events (in this order) with a `shareable` flag: used by the caption endpoint and the preview.
create or replace function public.social_event_cards(p_event_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  if cardinality(coalesce(p_event_ids, '{}')) > 10 then raise exception 'validation: at most 10 events' using errcode = '22023'; end if;
  return public.he_social_cards(coalesce(p_event_ids, '{}'));
end $$;

create or replace function public.social_create_set(p_name text, p_event_ids uuid[], p_filter jsonb default '{}'::jsonb,
                                                     p_include_hashtags boolean default false, p_caption text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sid uuid; nm text := nullif(btrim(coalesce(p_name, '')), '');
begin
  perform public.he_require_admin();
  if nm is null then raise exception 'validation: give the set a name' using errcode = '22023'; end if;
  perform public.he_social_check_events(p_event_ids);
  insert into public.social_sets (kind, name, filter, include_hashtags, caption, caption_edited, created_by)
  values ('manual', left(nm, 120), coalesce(p_filter, '{}'::jsonb), coalesce(p_include_hashtags, false),
          nullif(btrim(coalesce(p_caption, '')), ''), nullif(btrim(coalesce(p_caption, '')), '') is not null, auth.uid())
  returning id into sid;
  perform public.he_social_write_items(sid, p_event_ids);
  update public.social_sets set content_hash = public.he_social_hash(sid) where id = sid;
  perform public.he_social_audit('social_create', sid, jsonb_build_object('name', nm, 'event_ids', to_jsonb(p_event_ids)));
  return jsonb_build_object('id', sid);
end $$;

-- null = leave as is. p_caption_auto = true goes back to the auto caption. Any call re-hashes and clears needs_review
-- (calling it with only p_id is how an admin says "I've looked at it again").
create or replace function public.social_update_set(p_id uuid, p_name text default null, p_caption text default null,
                                                     p_include_hashtags boolean default null, p_event_ids uuid[] default null,
                                                     p_filter jsonb default null, p_caption_auto boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets;
begin
  perform public.he_require_admin();
  s := public.he_social_lock_set(p_id);
  if s.status = 'scheduled' and p_event_ids is not null then
    raise exception 'conflict: cancel the schedule before changing the events' using errcode = '55000';
  end if;
  if p_event_ids is not null then
    perform public.he_social_check_events(p_event_ids);
    perform public.he_social_write_items(p_id, p_event_ids);
  end if;
  update public.social_sets set
    name = coalesce(left(nullif(btrim(p_name), ''), 120), name),
    caption = case when coalesce(p_caption_auto, false) then null when p_caption is not null then nullif(btrim(p_caption), '') else caption end,
    caption_edited = case when coalesce(p_caption_auto, false) then false
                          when p_caption is not null then nullif(btrim(p_caption), '') is not null
                          else caption_edited end,
    include_hashtags = coalesce(p_include_hashtags, include_hashtags),
    filter = coalesce(p_filter, filter),
    content_hash = public.he_social_hash(p_id),
    needs_review = false,
    updated_at = now()
  where id = p_id;
  perform public.he_social_audit('social_update', p_id, jsonb_strip_nulls(jsonb_build_object('name', p_name, 'caption_changed', p_caption is not null or p_caption_auto,
    'include_hashtags', p_include_hashtags, 'event_ids', to_jsonb(p_event_ids))));
  return public.he_social_set_json(p_id);
end $$;

-- p_event_ids = exactly the current members, in the new order. If caption_edited is false, the caption stays auto (null) so the
-- next post / POST /api/social/caption uses the new order. A hand-edited caption is left alone.
create or replace function public.social_reorder_set(p_id uuid, p_event_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets; cur uuid[];
begin
  perform public.he_require_admin();
  s := public.he_social_lock_set(p_id);
  if s.status = 'scheduled' then raise exception 'conflict: cancel the schedule before reordering' using errcode = '55000'; end if;
  cur := public.he_social_set_ids(p_id);
  if p_event_ids is null or cardinality(p_event_ids) <> cardinality(cur)
     or (select count(distinct x) from unnest(p_event_ids) x) <> cardinality(cur)
     or exists (select 1 from unnest(p_event_ids) x where not x = any (cur)) then
    raise exception 'validation: send exactly the events already in the set, in the new order' using errcode = '22023';
  end if;
  update public.social_set_items i set sort_order = x.n from unnest(p_event_ids) with ordinality x(id, n)
   where i.set_id = p_id and i.event_id = x.id;
  update public.social_sets set content_hash = public.he_social_hash(p_id), needs_review = false, updated_at = now() where id = p_id;
  perform public.he_social_audit('social_reorder', p_id, jsonb_build_object('event_ids', to_jsonb(p_event_ids)));
  return public.he_social_set_json(p_id);
end $$;

create or replace function public.social_get_set(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  perform public.he_require_admin();
  r := public.he_social_set_json(p_id);
  if r is null then raise exception 'not_found: set % does not exist', p_id using errcode = 'P0002'; end if;
  return r;
end $$;

create or replace function public.social_list_sets(p_kind text default null, p_limit integer default 20, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  if p_kind is not null and p_kind not in ('manual', 'roundup') then raise exception 'validation: kind is manual or roundup' using errcode = '22023'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.social_sets where p_kind is null or kind = p_kind),
    'sets', coalesce((select jsonb_agg(public.he_social_set_json(x.id, false) order by x.created_at desc, x.id)
                        from (select id, created_at from public.social_sets where p_kind is null or kind = p_kind
                               order by created_at desc, id limit greatest(1, least(coalesce(p_limit, 20), 100)) offset greatest(0, coalesce(p_offset, 0))) x), '[]'::jsonb));
end $$;

-- Re-check the hash; a drift marks needs_review and raises (the admin looks again, then approves / posts again).
create or replace function public.he_social_require_fresh(p_set uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare h text := public.he_social_hash(p_set);
begin
  if h is distinct from (select content_hash from public.social_sets where id = p_set) then
    update public.social_sets set needs_review = true, updated_at = now() where id = p_set;
    raise exception 'needs_review: an event in this set changed since it was saved; look it over and save again' using errcode = '55000';
  end if;
  if (select needs_review from public.social_sets where id = p_set) then
    raise exception 'needs_review: look the set over and save it again first' using errcode = '55000';
  end if;
end $$;

-- One scheduled row per platform. The idempotency key uses the scheduled minute (UTC).
create or replace function public.he_social_schedule_rows(p_set uuid, p_platforms text[], p_when timestamptz, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare pl text; ids uuid[] := public.he_social_set_ids(p_set); k text; key text; out jsonb := '[]'::jsonb; r public.social_posts;
begin
  foreach pl in array p_platforms loop
    if exists (select 1 from public.social_posts where set_id = p_set and platform = pl and status in ('scheduled', 'posting', 'posted')) then
      raise exception 'conflict: % already has a % post for this set (cancel it first, or make a new set)', pl,
        (select status from public.social_posts where set_id = p_set and platform = pl and status in ('scheduled', 'posting', 'posted') limit 1) using errcode = '55000';
    end if;
    k := public.he_social_kind(pl, cardinality(ids));
    key := format('%s:%s:%s:%s', p_set, pl, k, to_char(p_when at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'));
    insert into public.social_posts (set_id, platform, kind, status, scheduled_for, event_ids, idempotency_key, created_by)
    values (p_set, pl, k, 'scheduled', p_when, ids, key, p_actor)
    on conflict (idempotency_key) do nothing
    returning * into r;
    if r.id is null then
      raise exception 'conflict: this exact post (%) was already made', key using errcode = '55000';
    end if;
    out := out || public.he_social_post_json(r);
    r := null;
  end loop;
  return out;
end $$;

create or replace function public.social_schedule(p_id uuid, p_platforms text[], p_scheduled_for timestamptz) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets; pls text[] := public.he_social_platforms(p_platforms); posts jsonb;
begin
  perform public.he_require_admin();
  s := public.he_social_lock_set(p_id);
  if s.status = 'scheduled' then raise exception 'conflict: already scheduled (cancel it first)' using errcode = '55000'; end if;
  if s.kind = 'roundup' and s.approved_at is null then raise exception 'not_ready: approve the roundup first' using errcode = '55000'; end if;
  if p_scheduled_for is null or p_scheduled_for <= now() then raise exception 'validation: pick a time in the future' using errcode = '22023'; end if;
  perform public.he_social_check_events(public.he_social_set_ids(p_id));
  if cardinality(public.he_social_set_ids(p_id)) > 10 then raise exception 'validation: at most 10 events' using errcode = '22023'; end if;
  perform public.he_social_require_fresh(p_id);
  posts := public.he_social_schedule_rows(p_id, pls, p_scheduled_for, auth.uid());
  update public.social_sets set status = 'scheduled', platforms = pls, scheduled_for = p_scheduled_for, updated_at = now() where id = p_id;
  perform public.he_social_audit('social_schedule', p_id, jsonb_build_object('platforms', to_jsonb(pls), 'scheduled_for', p_scheduled_for));
  return jsonb_build_object('set', public.he_social_set_json(p_id, false), 'posts', posts);
end $$;

create or replace function public.social_cancel_schedule(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets; n integer;
begin
  perform public.he_require_admin();
  s := public.he_social_lock_set(p_id, false);
  update public.social_posts set status = 'cancelled' where set_id = p_id and status = 'scheduled';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'conflict: nothing is scheduled on this set' using errcode = '55000'; end if;
  update public.social_sets set status = case when exists (select 1 from public.social_posts where set_id = p_id and status in ('posting')) then 'posting'
                                              when exists (select 1 from public.social_posts where set_id = p_id and status = 'posted') then 'posted'
                                              else 'cancelled' end,
                                scheduled_for = null, updated_at = now() where id = p_id;
  perform public.he_social_audit('social_cancel', p_id, jsonb_build_object('cancelled_posts', n));
  return jsonb_build_object('id', p_id, 'status', (select status from public.social_sets where id = p_id), 'cancelled_posts', n);
end $$;

-- This weekend's roundup (the latest one whose Sunday = weekend_start + 3 is today or later), or null.
create or replace function public.social_roundup_get() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare sid uuid;
begin
  perform public.he_require_admin();
  select id into sid from public.social_sets where kind = 'roundup' and weekend_start + 3 >= public.he_social_today()
   order by weekend_start limit 1;
  return case when sid is null then null else public.he_social_set_json(sid) end;
end $$;

-- p_when: 'now' or an ISO timestamp with offset. 'now' adds rows due immediately; POST /api/social/post (or the next tick) publishes.
create or replace function public.social_roundup_approve(p_id uuid, p_platforms text[], p_when text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets; pls text[] := public.he_social_platforms(p_platforms); t timestamptz; posts jsonb;
begin
  perform public.he_require_admin();
  s := public.he_social_lock_set(p_id, false);
  if s.kind <> 'roundup' then raise exception 'not_approvable: only a roundup is approved here (post or schedule a manual set)' using errcode = '55000'; end if;
  if s.status not in ('draft', 'cancelled', 'failed') then raise exception 'not_approvable: the roundup is %', s.status using errcode = '55000'; end if;
  if lower(btrim(coalesce(p_when, ''))) = 'now' then t := now();
  else
    begin t := p_when::timestamptz; exception when others then raise exception 'validation: when is "now" or an ISO time' using errcode = '22023'; end;
    if t <= now() then raise exception 'validation: pick a time in the future' using errcode = '22023'; end if;
  end if;
  perform public.he_social_check_events(public.he_social_set_ids(p_id));
  perform public.he_social_require_fresh(p_id);
  posts := public.he_social_schedule_rows(p_id, pls, t, auth.uid());
  update public.social_sets set status = 'scheduled', platforms = pls, scheduled_for = t, approved_at = now(), approved_by = auth.uid(), updated_at = now() where id = p_id;
  perform public.he_social_audit('social_roundup_approve', p_id, jsonb_build_object('platforms', to_jsonb(pls), 'when', p_when));
  return jsonb_build_object('set', public.he_social_set_json(p_id, false), 'posts', posts);
end $$;

-- ───────────── 4. service RPCs (Vercel function only) ─────────────
-- Post now: lock the set, check it, and claim one row per platform (an approved "now" row is claimed; otherwise a new row
-- with key <set>:<platform>:<kind>:now, or :now-<n> when retrying after a failure). Raises conflict instead of ever making a
-- second live post for the same set and platform. Returns { set, posts (claimed), events (cards in order) }.
create or replace function public.social_post_begin(p_set_id uuid, p_platforms text[] default null, p_actor uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.social_sets; pls text[]; pl text; ids uuid[]; r public.social_posts; live public.social_posts; k text; key text; n integer; out jsonb := '[]'::jsonb;
begin
  perform public.he_social_require_service();
  s := public.he_social_lock_set(p_set_id, false);
  if s.status = 'posted' then raise exception 'conflict: this set was already posted' using errcode = '55000'; end if;
  pls := public.he_social_platforms(coalesce(p_platforms, nullif(s.platforms, '{}')));
  if s.kind = 'roundup' and s.approved_at is null then raise exception 'not_ready: approve the roundup first' using errcode = '55000'; end if;
  ids := public.he_social_set_ids(p_set_id);
  perform public.he_social_check_events(ids);
  perform public.he_social_require_fresh(p_set_id);
  foreach pl in array pls loop
    select * into live from public.social_posts where set_id = p_set_id and platform = pl and status in ('scheduled', 'posting', 'posted') for update;
    if live.id is not null then
      if live.status = 'scheduled' and live.scheduled_for <= now() + interval '1 minute' then
        update public.social_posts set status = 'posting', claimed_at = now(), attempt = attempt + 1, event_ids = ids,
               kind = public.he_social_kind(pl, cardinality(ids))
         where id = live.id and status = 'scheduled' returning * into r;
        if r.id is null then raise exception 'conflict: % is already being posted', pl using errcode = '55000'; end if;
      else
        raise exception 'conflict: % already has a % post for this set', pl, live.status using errcode = '55000';
      end if;
    else
      k := public.he_social_kind(pl, cardinality(ids));
      select count(*) into n from public.social_posts where set_id = p_set_id and platform = pl and idempotency_key like p_set_id || ':' || pl || ':%:now%';
      key := format('%s:%s:%s:%s', p_set_id, pl, k, case when n = 0 then 'now' else 'now-' || (n + 1) end);
      insert into public.social_posts (set_id, platform, kind, status, scheduled_for, event_ids, idempotency_key, attempt, claimed_at, created_by)
      values (p_set_id, pl, k, 'posting', now(), ids, key, 1, now(), p_actor)
      on conflict do nothing
      returning * into r;
      if r.id is null then raise exception 'conflict: % is already being posted', pl using errcode = '55000'; end if;
    end if;
    out := out || public.he_social_post_json(r);
    r := null; live := null;
  end loop;
  update public.social_sets set status = 'posting', platforms = (select coalesce(array_agg(distinct x order by x), '{}') from unnest(platforms || pls) x), updated_at = now() where id = p_set_id;
  perform public.he_social_audit('social_post', p_set_id, jsonb_build_object('platforms', to_jsonb(pls)), p_actor);
  return jsonb_build_object('set', public.he_social_set_json(p_set_id, false), 'posts', out, 'events', public.he_social_cards(ids));
end $$;

-- The scheduler: claim due rows under a row lock (FOR UPDATE SKIP LOCKED, so two ticks never take the same row).
-- A set whose content drifted is not posted: its rows fail with needs_review and the admins get a notice.
-- Returns [{ post, set, events }].
create or replace function public.social_posts_claim_due(p_limit integer default 5) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.social_posts; c public.social_posts; s public.social_sets; out jsonb := '[]'::jsonb; ids uuid[];
begin
  perform public.he_social_require_service();
  for r in select * from public.social_posts where status = 'scheduled' and scheduled_for <= now()
            order by scheduled_for, created_at limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked loop
    select * into s from public.social_sets where id = r.set_id;
    if public.he_social_hash(r.set_id) is distinct from s.content_hash then
      update public.social_posts set status = 'failed', error = 'needs_review: an event changed after this was scheduled; look it over and schedule again' where id = r.id;
      update public.social_sets set needs_review = true, status = 'failed', updated_at = now() where id = r.set_id;
      insert into public.notifications (user_id, kind, title, body)
      select a.user_id, 'social_needs_review', 'A scheduled post needs a look', s.name || ': an event changed after it was scheduled, so it was not posted.'
        from public.app_admins a;
      continue;
    end if;
    ids := public.he_social_set_ids(r.set_id);
    update public.social_posts set status = 'posting', claimed_at = now(), attempt = attempt + 1, event_ids = ids,
           kind = public.he_social_kind(r.platform, cardinality(ids)) where id = r.id returning * into c;
    update public.social_sets set status = 'posting', updated_at = now() where id = c.set_id;
    out := out || jsonb_build_object('post', public.he_social_post_json(c), 'set', public.he_social_set_json(c.set_id, false), 'events', public.he_social_cards(ids));
  end loop;
  return out;
end $$;

-- Finish one claimed row. p_requeue (Instagram quota full on a scheduled post): back to scheduled in an hour.
-- The set rolls up: every live row posted -> posted; anything still scheduled / posting -> that; else failed.
create or replace function public.social_post_finish(p_id uuid, p_ok boolean, p_external_id text default null, p_permalink text default null,
                                                      p_error text default null, p_caption text default null, p_requeue boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.social_posts; sid uuid; st text;
begin
  perform public.he_social_require_service();
  select * into r from public.social_posts where id = p_id for update;
  if not found then raise exception 'not_found: post % does not exist', p_id using errcode = 'P0002'; end if;
  if r.status <> 'posting' then raise exception 'conflict: post % is %, not posting', p_id, r.status using errcode = '55000'; end if;
  if p_ok then
    update public.social_posts set status = 'posted', external_id = p_external_id, permalink = p_permalink, error = null,
           caption = coalesce(p_caption, caption), posted_at = now() where id = p_id returning * into r;
  elsif coalesce(p_requeue, false) then
    update public.social_posts set status = 'scheduled', scheduled_for = now() + interval '1 hour', claimed_at = null,
           error = left(p_error, 500), caption = coalesce(p_caption, caption) where id = p_id returning * into r;
  else
    update public.social_posts set status = 'failed', error = left(coalesce(p_error, 'failed'), 500), caption = coalesce(p_caption, caption)
     where id = p_id returning * into r;
  end if;
  sid := r.set_id;
  st := case
    when exists (select 1 from public.social_posts where set_id = sid and status = 'posting') then 'posting'
    when exists (select 1 from public.social_posts where set_id = sid and status = 'scheduled') then 'scheduled'
    when exists (select 1 from public.social_posts f where f.set_id = sid and f.status = 'failed'
                  and not exists (select 1 from public.social_posts q where q.set_id = sid and q.platform = f.platform and q.status = 'posted')) then 'failed'
    when exists (select 1 from public.social_posts where set_id = sid and status = 'posted') then 'posted'
    else 'failed' end;
  update public.social_sets set status = st, updated_at = now() where id = sid;
  return jsonb_build_object('post', public.he_social_post_json(r), 'set_status', st);
end $$;

-- Rows stuck in "posting" (a function that died mid-post) are never retried automatically, because Meta may have
-- published them: they fail with a clear note so an admin checks the Page first.
create or replace function public.social_posts_mark_stuck(p_minutes integer default 15) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; sids uuid[];
begin
  perform public.he_social_require_service();
  with u as (
    update public.social_posts set status = 'failed',
           error = 'interrupted: the post did not finish; check the Page / Instagram before posting again'
     where status = 'posting' and claimed_at < now() - make_interval(mins => greatest(5, coalesce(p_minutes, 15)))
    returning set_id)
  select count(*), array_agg(distinct set_id) into n, sids from u;
  if n > 0 then
    update public.social_sets s set status = 'failed', updated_at = now()
     where s.id = any (sids) and not exists (select 1 from public.social_posts p where p.set_id = s.id and p.status in ('posting', 'scheduled'));
  end if;
  return n;
end $$;

-- The coming weekend's roundup: Tuesday from 09:00 Detroit (Wednesday all day, or Thursday before the first Thursday event
-- starts, if a tick was missed) builds a draft for that Thursday..Sunday, once. Never builds Friday or later. Members: every
-- shareable event on those days, by day, start time, title (max 10). Admins get an in-app notice.
-- Returns { roundup: created | exists | skipped | empty, id? }.
create or replace function public.social_roundup_ensure(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  local timestamp := p_now at time zone 'America/Detroit';
  today date := local::date;
  dow integer := extract(isodow from local);   -- 1 = Monday .. 7 = Sunday
  thu date; first_start time; ids uuid[]; sid uuid; total integer;
begin
  perform public.he_social_require_service();
  if dow = 2 and local::time >= time '09:00' then null;
  elsif dow = 3 then null;
  elsif dow = 4 then
    -- catch-up only before the first shareable Thursday event starts; all day Thursday if none have a start time
    select min(e.start_time) into first_start
      from public.he_social_match(jsonb_build_object('date_from', today, 'date_to', today)) m(id)
      join public.events e on e.id = m.id
     where e.start_time is not null;
    if first_start is not null and local::time >= first_start then
      return jsonb_build_object('roundup', 'skipped');
    end if;
  else
    return jsonb_build_object('roundup', 'skipped');
  end if;
  thu := today + (4 - dow);
  select id into sid from public.social_sets where kind = 'roundup' and weekend_start = thu;
  if sid is not null then return jsonb_build_object('roundup', 'exists', 'id', sid); end if;
  select count(*) into total from public.he_social_match(jsonb_build_object('date_from', thu, 'date_to', thu + 3));
  select coalesce(array_agg(x.id order by x.d, x.st nulls last, x.t, x.id), '{}') into ids
    from (select e.id, public.he_event_day(e.event_date) d, e.start_time st, lower(coalesce(e.title, '')) t
            from public.he_social_match(jsonb_build_object('date_from', thu, 'date_to', thu + 3)) m(id) join public.events e on e.id = m.id
           order by 2, 3 nulls last, 4, e.id limit 10) x;
  if cardinality(ids) = 0 then return jsonb_build_object('roundup', 'empty', 'weekend_start', thu, 'weekend_end', thu + 3); end if;
  insert into public.social_sets (kind, name, filter, weekend_start)
  values ('roundup', 'This weekend, ' || trim(to_char(thu, 'Mon')) || ' ' || extract(day from thu)::int,
          jsonb_build_object('venue_ids', '[]'::jsonb, 'promoter_ids', '[]'::jsonb, 'dj_ids', '[]'::jsonb, 'date_from', thu, 'date_to', thu + 3), thu)
  on conflict do nothing
  returning id into sid;
  if sid is null then
    select id into sid from public.social_sets where kind = 'roundup' and weekend_start = thu;
    return jsonb_build_object('roundup', 'exists', 'id', sid);
  end if;
  perform public.he_social_write_items(sid, ids);
  update public.social_sets set content_hash = public.he_social_hash(sid) where id = sid;
  insert into public.notifications (user_id, kind, title, body)
  select a.user_id, 'social_roundup', 'This weekend is ready to review',
         cardinality(ids) || ' events for ' || to_char(thu, 'Mon DD') || '–' || to_char(thu + 3, 'Mon DD')
         || case when total > 10 then ' (first 10 of ' || total || ')' else '' end || '. Approve it before it posts.'
    from public.app_admins a;
  perform public.he_social_audit('social_roundup_create', sid, jsonb_build_object('weekend_start', thu, 'weekend_end', thu + 3, 'event_ids', to_jsonb(ids), 'matched', total));
  return jsonb_build_object('roundup', 'created', 'id', sid, 'weekend_start', thu, 'weekend_end', thu + 3, 'events', cardinality(ids), 'matched', total);
end $$;

-- Read-only payload for GET /api/social/status (admin check happens in the function via he_is_admin).
create or replace function public.social_post_status(p_set_id uuid default null, p_post_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare sid uuid := p_set_id;
begin
  perform public.he_require_admin();
  if sid is null and p_post_id is not null then select set_id into sid from public.social_posts where id = p_post_id; end if;
  if sid is null or not exists (select 1 from public.social_sets where id = sid) then raise exception 'not_found: no such set or post' using errcode = 'P0002'; end if;
  return jsonb_build_object('set_id', sid, 'set_status', (select status from public.social_sets where id = sid),
    'needs_review', (select needs_review from public.social_sets where id = sid),
    'posts', coalesce((select jsonb_agg(public.he_social_post_json(p) order by p.created_at, p.platform) from public.social_posts p
                        where p.set_id = sid and (p_post_id is null or p.id = p_post_id)), '[]'::jsonb));
end $$;

-- ───────────── 5. grants ─────────────
revoke all on function public.he_social_is_service(), public.he_social_require_service(), public.he_social_today(), public.he_social_shareable(uuid),
  public.he_social_uuids(jsonb, text), public.he_social_day(jsonb, text), public.he_social_match(jsonb, text), public.he_social_cards(uuid[]),
  public.he_social_set_ids(uuid), public.he_social_hash(uuid), public.he_social_check_events(uuid[]), public.he_social_write_items(uuid, uuid[]),
  public.he_social_platforms(text[]), public.he_social_kind(text, integer), public.he_social_audit(text, uuid, jsonb, uuid),
  public.he_social_post_json(public.social_posts), public.he_social_set_json(uuid, boolean), public.he_social_lock_set(uuid, boolean),
  public.he_social_require_fresh(uuid), public.he_social_schedule_rows(uuid, text[], timestamptz, uuid)
  from public, anon, authenticated;

revoke all on function public.social_filter_options(jsonb), public.social_search_events(jsonb), public.social_event_cards(uuid[]),
  public.social_create_set(text, uuid[], jsonb, boolean, text), public.social_update_set(uuid, text, text, boolean, uuid[], jsonb, boolean),
  public.social_reorder_set(uuid, uuid[]), public.social_get_set(uuid), public.social_list_sets(text, integer, integer),
  public.social_schedule(uuid, text[], timestamptz), public.social_cancel_schedule(uuid), public.social_roundup_get(),
  public.social_roundup_approve(uuid, text[], text), public.social_post_status(uuid, uuid)
  from public, anon;
grant execute on function public.social_filter_options(jsonb), public.social_search_events(jsonb), public.social_event_cards(uuid[]),
  public.social_create_set(text, uuid[], jsonb, boolean, text), public.social_update_set(uuid, text, text, boolean, uuid[], jsonb, boolean),
  public.social_reorder_set(uuid, uuid[]), public.social_get_set(uuid), public.social_list_sets(text, integer, integer),
  public.social_schedule(uuid, text[], timestamptz), public.social_cancel_schedule(uuid), public.social_roundup_get(),
  public.social_roundup_approve(uuid, text[], text), public.social_post_status(uuid, uuid)
  to authenticated, service_role;

revoke all on function public.social_post_begin(uuid, text[], uuid), public.social_posts_claim_due(integer),
  public.social_post_finish(uuid, boolean, text, text, text, text, boolean), public.social_posts_mark_stuck(integer),
  public.social_roundup_ensure(timestamptz)
  from public, anon, authenticated;
grant execute on function public.social_post_begin(uuid, text[], uuid), public.social_posts_claim_due(integer),
  public.social_post_finish(uuid, boolean, text, text, text, text, boolean), public.social_posts_mark_stuck(integer),
  public.social_roundup_ensure(timestamptz)
  to service_role;

-- Check (SQL editor): select count(*) from pg_proc where proname like 'social\_%';  -> 18
