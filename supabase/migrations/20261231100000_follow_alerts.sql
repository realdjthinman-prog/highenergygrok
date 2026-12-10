-- Follow alerts: when an event becomes publicly visible (or a visible upcoming event gets a new DJ / promoter / venue), tell the
-- users who follow any of its DJs, its venue or its promoters: in-app (public.notifications, kind follow_alert), by email
-- (default on, one-click unsubscribe) and by web push (opt-in). Additive and idempotent: safe to run any number of times.
-- Undo: supabase/deploy/follow-alerts/follow_alerts_undo.sql. Check: supabase/deploy/follow-alerts/check_follow_alerts.sql.
-- Run AFTER 20261218000000_user_follows.sql and 20261209010000_flyer_fingerprints.sql (public.notifications).
--
-- INERT UNTIL SWITCHED ON: he_private.alert_config.enabled is false. While it is off the triggers still queue changes and the
-- 5-minute tick still keeps each event's "last seen lineup" snapshot up to date, but nobody is notified and nothing is sent.
-- Switch on with supabase/deploy/follow-alerts/enable_follow_alerts.sql after the frontend ships.
--
-- How it works
--   1. Triggers on events / event_people queue an outbox row (he_private.alert_outbox) when an event BECOMES live (insert or
--      update: active, not hidden / discontinued / removed / memorial, main_page_status approved, moderation approved, last day
--      >= today in Detroit) or when a live event's lineup text, venue, or confirmed entertainer / promoter rows change.
--      Any other edit (title, flyer, price, description ...) queues nothing. A trigger error never blocks the event write.
--   2. he_private.alerts_tick() (pg_cron, every 5 minutes) handles events whose queue rows are older than the debounce
--      (10 minutes: a publish plus its lineup inserts become ONE alert) and no more than 60 days before the event (horizon).
--      It compares the event's followable names (DJs, venue, promoters: the same normalizeName() keys the app's follow
--      buttons store in user_follows.target_key) with the snapshot from last time:
--        newly live  -> every linked name counts;  already live -> only names that were not there before.
--      Matching followers (never the event's owner) get ONE alert per event, ever (unique user + event), with every match
--      batched into one message. Past / no-longer-live events are skipped at send time.
--   3. Email / push are queued on he_private.alert_deliveries and sent by the follow-alerts edge function (pg_net call from
--      the tick, only when something is waiting). The function is a no-op without RESEND_API_KEY / VAPID keys.
--   4. Users: public.notification_settings (own row: email_alerts default on, push_alerts default off) through RPCs, and
--      public.push_subscriptions (own rows; saved through save_push_subscription). alerts_unsubscribe(token) is the
--      one-click email opt-out (anon may call it; it can only switch alert email OFF for the token's owner).

do $$
begin
  if to_regclass('public.user_follows') is null then raise exception 'run 20261218000000_user_follows.sql first'; end if;
  if to_regclass('public.notifications') is null then raise exception 'run 20261209010000_flyer_fingerprints.sql first (notifications)'; end if;
end $$;

create schema if not exists he_private;   -- exists on prod already; its schema grants are left as they are

-- ───────────── 1. config, queue, snapshots, deliveries (private) ─────────────
create table if not exists he_private.alert_config (
  id         boolean primary key default true check (id),
  enabled    boolean not null default false,
  enabled_at timestamptz,
  debounce   interval not null default interval '10 minutes',
  horizon    interval not null default interval '60 days',
  send_url   text,                                        -- the follow-alerts edge function, called when email / push waits
  site_url   text not null default 'https://highenergy.app',
  updated_at timestamptz not null default now());
insert into he_private.alert_config (id) values (true) on conflict (id) do nothing;

create table if not exists he_private.alert_outbox (
  id           bigserial primary key,
  event_id     uuid not null,
  reason       text not null check (reason in ('published', 'lineup', 'venue')),
  created_at   timestamptz not null default now(),
  not_before   timestamptz not null default now(),
  processed_at timestamptz,
  result       text);
create index if not exists alert_outbox_open_idx on he_private.alert_outbox (event_id) where processed_at is null;

create table if not exists he_private.alert_event_state (
  event_id   uuid primary key,
  targets    text[] not null default '{}',                -- 'kind:key' of every followable name last time we looked
  updated_at timestamptz not null default now());

create table if not exists he_private.alert_deliveries (
  id           bigserial primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  event_id     uuid not null,
  mode         text not null check (mode in ('new', 'added')),
  title        text not null,
  body         text,
  url          text not null,
  matched      jsonb not null default '[]',
  created_at   timestamptz not null default now(),
  email_status text not null default 'off' check (email_status in ('off', 'pending', 'sent', 'failed', 'skipped')),
  email_at     timestamptz,
  email_error  text,
  push_status  text not null default 'off' check (push_status in ('off', 'pending', 'sent', 'failed', 'skipped')),
  push_at      timestamptz,
  push_error   text,
  claimed_at   timestamptz,
  attempts     integer not null default 0,
  constraint alert_deliveries_user_event_key unique (user_id, event_id));
create index if not exists alert_deliveries_waiting_idx on he_private.alert_deliveries (id) where email_status = 'pending' or push_status = 'pending';

alter table he_private.alert_config      enable row level security;
alter table he_private.alert_outbox      enable row level security;
alter table he_private.alert_event_state enable row level security;
alter table he_private.alert_deliveries  enable row level security;
revoke all on he_private.alert_config, he_private.alert_outbox, he_private.alert_event_state, he_private.alert_deliveries from public, anon, authenticated;

-- ───────────── 2. user settings + push subscriptions (own rows only) ─────────────
create table if not exists public.notification_settings (
  user_id           uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  email_alerts      boolean not null default true,
  push_alerts       boolean not null default false,
  unsubscribe_token uuid not null default gen_random_uuid() unique,
  updated_at        timestamptz not null default now());
alter table public.notification_settings enable row level security;
drop policy if exists notification_settings_own on public.notification_settings;
create policy notification_settings_own on public.notification_settings for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.notification_settings from public, anon, authenticated;
grant select (user_id, email_alerts, push_alerts, updated_at) on public.notification_settings to authenticated;   -- writes: RPCs
grant all on public.notification_settings to service_role;

create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  endpoint        text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh          text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}=*$'),
  auth            text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}=*$'),
  user_agent      text check (length(user_agent) <= 300),
  created_at      timestamptz not null default now(),
  last_success_at timestamptz,
  failures        integer not null default 0);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_own_read on public.push_subscriptions;
drop policy if exists push_subscriptions_own_delete on public.push_subscriptions;
create policy push_subscriptions_own_read   on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy push_subscriptions_own_delete on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select (id, user_id, endpoint, user_agent, created_at, last_success_at), delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

-- ───────────── 3. matching helpers ─────────────
-- SQL twin of normalizeName() in src/lib/entertainers.js (the key user_follows.target_key holds).
create or replace function he_private.alert_key(p text) returns text
language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
  with a as (select btrim(regexp_replace(regexp_replace(replace(lower(regexp_replace(normalize(coalesce(p, ''), NFKD), '[\u0300-\u036f]', '', 'g')),
                    '&', ' and '), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g')) s),
       b as (select s, regexp_replace(s, '^(dj|mc|deejay|selecta|the)\s+', '') t from a)
  select replace(case when t <> '' then t else s end, ' ', '') from b
$$;

create or replace function he_private.alert_is_placeholder(p text) returns boolean
language sql immutable parallel safe as $$ select btrim(coalesce(p, '')) ~* '^unnamed\s+(promoter|entertainer|host|sponsor|person)\y' $$;

-- parseNames() twin: JSON array text ('["DJ A", {"name": "B"}]') or "A, B; C | D" text.
create or replace function he_private.alert_parse_names(p text) returns setof text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare j jsonb; v text;
begin
  if p is null or btrim(p) = '' then return; end if;
  if left(btrim(p), 1) = '[' then
    begin j := btrim(p)::jsonb; exception when others then j := null; end;
    if j is not null and jsonb_typeof(j) = 'array' then
      for v in select case jsonb_typeof(x) when 'string' then x #>> '{}' when 'object' then x ->> 'name' when 'number' then x #>> '{}' end
                 from jsonb_array_elements(j) x loop
        v := btrim(coalesce(v, ''));
        if v <> '' and not he_private.alert_is_placeholder(v) then return next v; end if;
      end loop;
      return;
    end if;
  end if;
  for v in select btrim(s) from regexp_split_to_table(btrim(p), '[,;\n|]+') s loop
    if v <> '' and not he_private.alert_is_placeholder(v) then return next v; end if;
  end loop;
end $$;

-- "BEST OF THE BEST" -> "Best of the Best"-ish (only shouted text is touched; DJ / MC stay upper case).
create or replace function he_private.alert_tidy(p text) returns text
language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
  select case when s ~ '[A-Z]' and s = upper(s)
              then regexp_replace(regexp_replace(initcap(lower(s)), '\mDj\M', 'DJ', 'g'), '\mMc\M', 'MC', 'g') else s end
    from (select btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')) s) x
$$;

-- The event's day in Detroit: starts_at when known, else event_date (stored as the calendar date at 00:00 UTC).
create or replace function he_private.alert_event_day(e public.events) returns date
language sql stable set search_path = pg_catalog, pg_temp as $$
  select coalesce((e.starts_at at time zone 'America/Detroit')::date, (e.event_date at time zone 'UTC')::date)
$$;

-- Publicly visible + not over yet (src/lib/feed.js visibilityFilters, plus removed / memorial / past).
create or replace function he_private.alert_event_live(e public.events) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $$
  select e.id is not null
     and coalesce(e.status, 'active') = 'active'
     and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
     and e.main_page_status = 'approved' and e.moderation_status = 'approved'
     and e.removed_at is null and e.memorial_group_id is null
     and coalesce(e.end_date, he_private.alert_event_day(e)) >= (now() at time zone 'America/Detroit')::date
$$;

-- Followable names on an event: (kind, key, name, ord). Same sources as the app: confirmed event_people (entertainer /
-- promoter) win; with none, the events.performers / events.promoter text. Venue: events.venue and the linked venues row.
create or replace function he_private.alert_event_targets(p_event uuid)
returns table (kind text, key text, name text, ord integer)
language sql stable security definer set search_path = public, pg_temp as $$
  with ev as (select * from public.events where id = p_event),
  ep as (
    select x.role, coalesce(nullif(btrim(x.raw_name), ''), btrim(p.name)) nm,
           row_number() over (partition by x.role order by x.billing_order nulls last, x.id)::integer o
      from public.event_people x left join public.people p on p.id = x.person_id
     where x.event_id = p_event and x.status = 'confirmed' and x.role in ('entertainer', 'promoter')),
  ep2 as (select * from ep where coalesce(nm, '') <> '' and not he_private.alert_is_placeholder(nm)),
  u as (
    select 'entertainer'::text k, nm n, o from ep2 where role = 'entertainer'
    union all
    select 'entertainer', t.n, t.o::integer from ev, lateral he_private.alert_parse_names(ev.performers) with ordinality t(n, o)
     where not exists (select 1 from ep2 where role = 'entertainer')
    union all
    select 'promoter', nm, o from ep2 where role = 'promoter'
    union all
    select 'promoter', btrim(ev.promoter), 1 from ev
     where coalesce(btrim(ev.promoter), '') <> '' and not exists (select 1 from ep2 where role = 'promoter')
    union all
    select 'venue', btrim(ev.venue), 1 from ev where coalesce(btrim(ev.venue), '') <> ''
    union all
    select 'venue', btrim(v.name), 2 from ev join public.venues v on v.id = ev.venue_id where coalesce(btrim(v.name), '') <> '')
  select distinct on (t.k, t.key) t.k, t.key, he_private.alert_tidy(t.n), t.o
    from (select k, he_private.alert_key(n) key, n, o from u) t
   where t.key ~ '^[a-z0-9]{1,120}$'
   order by t.k, t.key, t.o
$$;

-- "A", "A and B", "A, B and 2 more"
create or replace function he_private.alert_names(p text[]) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case coalesce(cardinality(a), 0) when 0 then '' when 1 then a[1] when 2 then a[1] || ' and ' || a[2]
              when 3 then a[1] || ', ' || a[2] || ' and ' || a[3]
              else a[1] || ', ' || a[2] || ' and ' || (cardinality(a) - 2) || ' more' end
    from (select array_agg(n order by i) a
            from (select distinct on (lower(n)) n, i from unnest(p) with ordinality x(n, i)
                   where coalesce(n, '') <> '' order by lower(n), i) z) l
$$;

-- One message per user per event. Examples:
--   new,   DJ match     "DJ Traxtion is playing Afro Plus Dancehall · Sat Dec 19 at Club Caribbean"
--   added, DJ match     "DJ Traxtion was just added to Afro Plus Dancehall · Sat Dec 19 at Club Caribbean"
--   new,   venue only   "New event at Club Caribbean: Afro Plus Dancehall · Sat Dec 19"
--   new,   promoter     "New event from Snapplez Promotions: Jeans & Blazers · Sat Dec 12 at 876 Community Center"
create or replace function he_private.alert_message(p_new boolean, p_event text, p_day date, p_venue text,
                                                    p_djs text[], p_venues text[], p_promos text[], out title text, out body text)
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  ev  text := coalesce(nullif(btrim(p_event), ''), 'New event') || ' · ' || to_char(p_day, 'Dy Mon FMDD');
  at  text := case when coalesce(btrim(p_venue), '') <> '' then ' at ' || btrim(p_venue) else '' end;
  djs text := he_private.alert_names(p_djs);
  n   integer := coalesce(cardinality(p_djs), 0);
  ven text := he_private.alert_names(p_venues[1:1]);
  pro text := he_private.alert_names(p_promos);
begin
  if djs <> '' then
    title := djs || case when p_new then case when n = 1 then ' is playing ' else ' are playing ' end
                         else case when n = 1 then ' was just added to ' else ' were just added to ' end end || ev || at;
  elsif ven <> '' then
    title := case when p_new then 'New event at ' || ven || ': ' || ev else ev || ' is now at ' || ven end;
  else
    title := case when p_new then 'New event from ' || pro || ': ' || ev || at else pro || ' joined ' || ev || at end;
  end if;
  body := 'You follow ' || he_private.alert_names(coalesce(p_djs, '{}') || coalesce(p_venues[1:1], '{}') || coalesce(p_promos, '{}')) || '.';
  title := left(title, 240);
end $$;

-- ───────────── 4. queue (triggers) ─────────────
create or replace function he_private.alert_enqueue(p_event uuid, p_reason text, p_day date) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c he_private.alert_config; nb timestamptz;
begin
  select * into c from he_private.alert_config where id;
  nb := greatest(now() + coalesce(c.debounce, interval '10 minutes'),
                 coalesce((p_day::timestamp at time zone 'America/Detroit') - coalesce(c.horizon, interval '60 days'), now()));
  update he_private.alert_outbox set created_at = now(), not_before = greatest(not_before, nb)
   where event_id = p_event and reason = p_reason and processed_at is null;
  if not found then
    insert into he_private.alert_outbox (event_id, reason, not_before) values (p_event, p_reason, nb);
  end if;
end $$;

create or replace function he_private.alert_events_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r text;
begin
  begin
    if not he_private.alert_event_live(new) then return null; end if;
    if tg_op = 'INSERT' or not he_private.alert_event_live(old) then r := 'published';
    elsif new.venue is distinct from old.venue or new.venue_id is distinct from old.venue_id then r := 'venue';
    elsif new.performers is distinct from old.performers or new.promoter is distinct from old.promoter then r := 'lineup';
    else return null;                                       -- title, flyer, price, description ... never alert
    end if;
    perform he_private.alert_enqueue(new.id, r, he_private.alert_event_day(new));
  exception when others then
    raise warning 'follow alerts (events): %', sqlerrm;    -- never block an event write
  end;
  return null;
end $$;

create or replace function he_private.alert_event_people_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.events; eid uuid := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
begin
  begin
    if tg_op = 'UPDATE' and new.event_id is not distinct from old.event_id and new.role is not distinct from old.role
       and new.status is not distinct from old.status and new.raw_name is not distinct from old.raw_name
       and new.person_id is not distinct from old.person_id then return null; end if;
    if not ((tg_op <> 'DELETE' and new.role in ('entertainer', 'promoter')) or (tg_op <> 'INSERT' and old.role in ('entertainer', 'promoter'))) then
      return null;
    end if;
    select * into e from public.events where id = eid;
    if e.id is null or not he_private.alert_event_live(e) then return null; end if;
    perform he_private.alert_enqueue(eid, 'lineup', he_private.alert_event_day(e));
  exception when others then
    raise warning 'follow alerts (event_people): %', sqlerrm;
  end;
  return null;
end $$;

revoke all on function he_private.alert_events_trg(), he_private.alert_event_people_trg(),
  he_private.alert_enqueue(uuid, text, date) from public, anon, authenticated;

drop trigger if exists he_events_z_follow_alerts on public.events;
create trigger he_events_z_follow_alerts after insert or update on public.events
  for each row execute function he_private.alert_events_trg();
drop trigger if exists he_event_people_z_follow_alerts on public.event_people;
create trigger he_event_people_z_follow_alerts after insert or update or delete on public.event_people
  for each row execute function he_private.alert_event_people_trg();

-- ───────────── 5. processing ─────────────
-- Who would be told about an event, and what: one row per user (owner excluded). p_targets: 'kind:key' to count (null = all).
create or replace function he_private.alert_recipients(p_event uuid, p_targets text[] default null)
returns table (user_id uuid, djs text[], venues text[], promos text[], matched jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
  with ev as (select owner_id, created_by from public.events where id = p_event),
  t as (select * from he_private.alert_event_targets(p_event) x where p_targets is null or (x.kind || ':' || x.key) = any (p_targets)),
  m as (select f.user_id, t.kind, t.name, t.ord from public.user_follows f join t on f.kind = t.kind and f.target_key = t.key, ev
         where f.user_id is distinct from ev.owner_id and f.user_id is distinct from ev.created_by)
  select m.user_id,
         coalesce(array_agg(m.name order by m.ord) filter (where m.kind = 'entertainer'), '{}'),
         coalesce(array_agg(m.name order by m.ord) filter (where m.kind = 'venue'), '{}'),
         coalesce(array_agg(m.name order by m.ord) filter (where m.kind = 'promoter'), '{}'),
         jsonb_agg(jsonb_build_object('kind', m.kind, 'name', m.name) order by m.kind, m.ord)
    from m group by m.user_id
$$;

-- Turn one event's queue into alerts. Returns the number of users alerted.
create or replace function he_private.alert_process_event(p_event uuid, p_send boolean) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e public.events; c he_private.alert_config; reasons text[]; max_id bigint; cur text[]; snap text[]; is_new boolean;
  add text[]; n integer := 0; res text; venue_name text;
begin
  select * into c from he_private.alert_config where id;
  select array_agg(distinct reason), max(id) into reasons, max_id
    from he_private.alert_outbox where event_id = p_event and processed_at is null;
  if max_id is null then return 0; end if;
  select * into e from public.events where id = p_event;
  cur := coalesce((select array_agg(kind || ':' || key order by kind, key) from he_private.alert_event_targets(p_event)), '{}');
  select targets into snap from he_private.alert_event_state where event_id = p_event;
  is_new := 'published' = any (reasons) or snap is null;
  add := case when is_new then cur else coalesce((select array_agg(x) from unnest(cur) x where not (x = any (snap))), '{}') end;

  if e.id is null or not he_private.alert_event_live(e) then res := 'not_live';
  elsif not p_send then res := 'disabled';
  elsif cardinality(add) = 0 then res := 'no_change';
  else
    venue_name := (select name from he_private.alert_event_targets(p_event) where kind = 'venue' order by ord limit 1);
    -- every recipient gets a settings row (the unsubscribe token) before the email is queued
    insert into public.notification_settings (user_id)
      select r.user_id from he_private.alert_recipients(p_event, add) r on conflict (user_id) do nothing;
    with r as (select * from he_private.alert_recipients(p_event, add)),
    ins as (
      insert into he_private.alert_deliveries (user_id, event_id, mode, title, body, url, matched, email_status, push_status)
      select r.user_id, p_event, case when is_new then 'new' else 'added' end, msg.title, msg.body,
             rtrim(c.site_url, '/') || '/e/' || p_event, r.matched,
             case when coalesce(s.email_alerts, true) and u.email is not null and u.email_confirmed_at is not null then 'pending' else 'off' end,
             case when coalesce(s.push_alerts, false) and exists (select 1 from public.push_subscriptions p where p.user_id = r.user_id) then 'pending' else 'off' end
        from r
        join auth.users u on u.id = r.user_id
        left join public.notification_settings s on s.user_id = r.user_id
        cross join lateral he_private.alert_message(is_new, he_private.alert_tidy(e.title), he_private.alert_event_day(e), venue_name,
                                                    r.djs, r.venues, r.promos) msg
      on conflict (user_id, event_id) do nothing
      returning user_id, event_id, title, body),
    note as (insert into public.notifications (user_id, kind, event_id, title, body)
             select user_id, 'follow_alert', event_id, title, body from ins returning 1)
    select count(*) into n from note;
    res := 'alerted:' || n;
  end if;

  insert into he_private.alert_event_state (event_id, targets, updated_at) values (p_event, cur, now())
    on conflict (event_id) do update set targets = excluded.targets, updated_at = now();
  update he_private.alert_outbox set processed_at = now(), result = res
   where event_id = p_event and processed_at is null and id <= max_id;
  return n;
end $$;

-- The 5-minute job. Safe to run by hand: select he_private.alerts_tick();
create or replace function he_private.alerts_tick(p_max_events integer default 100) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c he_private.alert_config; ev uuid; n_ev integer := 0; n_users integer := 0; waiting boolean; called boolean := false;
begin
  if not pg_try_advisory_xact_lock(hashtext('he_alerts_tick')) then return jsonb_build_object('skipped', 'busy'); end if;
  select * into c from he_private.alert_config where id;
  for ev in select event_id from he_private.alert_outbox where processed_at is null
             group by event_id having max(not_before) <= now() order by min(created_at) limit p_max_events loop
    n_users := n_users + he_private.alert_process_event(ev, coalesce(c.enabled, false));
    n_ev := n_ev + 1;
  end loop;
  -- stale email / push (two days unsent) are dropped, never sent late
  update he_private.alert_deliveries set email_status = 'skipped', email_error = coalesce(email_error, 'expired')
   where email_status = 'pending' and created_at < now() - interval '2 days';
  update he_private.alert_deliveries set push_status = 'skipped', push_error = coalesce(push_error, 'expired')
   where push_status = 'pending' and created_at < now() - interval '2 days';
  waiting := exists (select 1 from he_private.alert_deliveries where email_status = 'pending' or push_status = 'pending');
  if coalesce(c.enabled, false) and waiting and c.send_url is not null and to_regnamespace('net') is not null then
    begin
      execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
        using c.send_url, '{"source":"tick"}'::jsonb, '{"Content-Type":"application/json"}'::jsonb;
      called := true;
    exception when others then raise warning 'follow alerts: could not call the sender: %', sqlerrm;
    end;
  end if;
  return jsonb_build_object('events', n_ev, 'alerted', n_users, 'waiting', waiting, 'sender_called', called, 'enabled', coalesce(c.enabled, false));
end $$;

-- Baseline: every event that is live right now gets its current names as the snapshot, so the first edit after this
-- migration only alerts for names that are really new (re-running keeps existing snapshots).
insert into he_private.alert_event_state (event_id, targets)
select e.id, coalesce((select array_agg(t.kind || ':' || t.key order by t.kind, t.key) from he_private.alert_event_targets(e.id) t), '{}')
  from public.events e where he_private.alert_event_live(e)
on conflict (event_id) do nothing;

-- Admin / SQL-editor dry run: who WOULD be told for the next upcoming live events (counts only, nothing written or sent).
create or replace function he_private.alerts_dry_run(p_limit integer default 10)
returns table (event_id uuid, event_day date, dj_names integer, venue_names integer, promoter_names integer, recipients integer,
               would_email integer, would_push integer)
language sql stable security definer set search_path = public, pg_temp as $$
  with ev as (select e.id, he_private.alert_event_day(e) d from public.events e where he_private.alert_event_live(e)
               order by he_private.alert_event_day(e), e.id limit p_limit)
  select ev.id, ev.d,
         (select count(*)::integer from he_private.alert_event_targets(ev.id) t where t.kind = 'entertainer'),
         (select count(*)::integer from he_private.alert_event_targets(ev.id) t where t.kind = 'venue'),
         (select count(*)::integer from he_private.alert_event_targets(ev.id) t where t.kind = 'promoter'),
         (select count(*)::integer from he_private.alert_recipients(ev.id) r),
         (select count(*)::integer from he_private.alert_recipients(ev.id) r join auth.users u on u.id = r.user_id
            left join public.notification_settings s on s.user_id = r.user_id
           where coalesce(s.email_alerts, true) and u.email is not null and u.email_confirmed_at is not null),
         (select count(*)::integer from he_private.alert_recipients(ev.id) r join public.notification_settings s on s.user_id = r.user_id
           where s.push_alerts and exists (select 1 from public.push_subscriptions p where p.user_id = r.user_id))
    from ev order by ev.d, ev.id
$$;

revoke all on function he_private.alert_event_targets(uuid), he_private.alert_recipients(uuid, text[]),
  he_private.alert_process_event(uuid, boolean), he_private.alerts_tick(integer), he_private.alerts_dry_run(integer)
  from public, anon, authenticated;

-- ───────────── 6. RPCs: the user's own settings and devices ─────────────
create or replace function public.get_notification_settings() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); s public.notification_settings;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000', detail = 'not_signed_in'; end if;
  select * into s from public.notification_settings where user_id = uid;
  return jsonb_build_object('email_alerts', coalesce(s.email_alerts, true), 'push_alerts', coalesce(s.push_alerts, false),
    'push_devices', (select count(*) from public.push_subscriptions where user_id = uid),
    'email_ready', exists (select 1 from auth.users u where u.id = uid and u.email is not null and u.email_confirmed_at is not null));
end $$;

create or replace function public.set_notification_settings(p_email_alerts boolean default null, p_push_alerts boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000', detail = 'not_signed_in'; end if;
  insert into public.notification_settings (user_id, email_alerts, push_alerts)
  values (uid, coalesce(p_email_alerts, true), coalesce(p_push_alerts, false))
  on conflict (user_id) do update set email_alerts = coalesce(p_email_alerts, notification_settings.email_alerts),
                                      push_alerts  = coalesce(p_push_alerts, notification_settings.push_alerts), updated_at = now();
  return public.get_notification_settings();
end $$;

-- This device's push subscription. An endpoint belongs to one browser, so whoever is signed in on it now owns it.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000', detail = 'not_signed_in'; end if;
  if (select count(*) from public.push_subscriptions where user_id = uid and endpoint <> p_endpoint) >= 20 then
    raise exception 'Too many devices' using errcode = '22023', detail = 'push_limit';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update set user_id = uid, p256dh = excluded.p256dh, auth = excluded.auth,
                                       user_agent = excluded.user_agent, failures = 0;
  return public.set_notification_settings(null, true);
end $$;

create or replace function public.delete_push_subscription(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000', detail = 'not_signed_in'; end if;
  delete from public.push_subscriptions where user_id = uid and endpoint = p_endpoint;
  if not exists (select 1 from public.push_subscriptions where user_id = uid) then
    perform public.set_notification_settings(null, false);
  end if;
  return public.get_notification_settings();
end $$;

-- One-click email opt-out (email link / List-Unsubscribe-Post). Only ever switches alert email OFF.
create or replace function public.alerts_unsubscribe(p_token uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid;
begin
  update public.notification_settings set email_alerts = false, updated_at = now() where unsubscribe_token = p_token
  returning user_id into uid;
  if uid is null then return false; end if;
  update he_private.alert_deliveries set email_status = 'skipped', email_error = 'unsubscribed' where user_id = uid and email_status = 'pending';
  return true;
end $$;

-- ───────────── 7. RPCs: the sender (service_role only) ─────────────
create or replace function public.alerts_claim(p_limit integer default 40) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  with c as (
    select d.id from he_private.alert_deliveries d
     where (d.email_status = 'pending' or d.push_status = 'pending')
       and (d.claimed_at is null or d.claimed_at < now() - interval '10 minutes') and d.attempts < 5
     order by d.id limit least(greatest(coalesce(p_limit, 40), 1), 100) for update skip locked),
  u as (update he_private.alert_deliveries d set claimed_at = now(), attempts = d.attempts + 1 from c where d.id = c.id returning d.*)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'event_id', u.event_id, 'title', u.title, 'body', u.body, 'url', u.url,
           'email', case when u.email_status = 'pending' and coalesce(s.email_alerts, true) and au.email_confirmed_at is not null then au.email end,
           'unsubscribe_token', s.unsubscribe_token,
           'push', case when u.push_status = 'pending' and coalesce(s.push_alerts, false) then
                     (select coalesce(jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)), '[]')
                        from public.push_subscriptions p where p.user_id = u.user_id) end,
           'email_pending', u.email_status = 'pending', 'push_pending', u.push_status = 'pending') order by u.id), '[]')
    into v_out
    from u join auth.users au on au.id = u.user_id left join public.notification_settings s on s.user_id = u.user_id;
  return v_out;
end $$;

-- p_results: [{ id, email: sent|failed|skipped|retry|null, email_error, push: ..., push_error, gone: [endpoint], ok: [endpoint] }]
create or replace function public.alerts_report(p_results jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb; d he_private.alert_deliveries; n integer := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_results, '[]')) loop
    select * into d from he_private.alert_deliveries where id = (r ->> 'id')::bigint;
    if d.id is null then continue; end if;
    update he_private.alert_deliveries set
      email_status = case when email_status = 'pending' and r ->> 'email' in ('sent', 'failed', 'skipped') then r ->> 'email' else email_status end,
      email_at     = case when r ->> 'email' = 'sent' then now() else email_at end,
      email_error  = coalesce(left(r ->> 'email_error', 300), email_error),
      push_status  = case when push_status = 'pending' and r ->> 'push' in ('sent', 'failed', 'skipped') then r ->> 'push' else push_status end,
      push_at      = case when r ->> 'push' = 'sent' then now() else push_at end,
      push_error   = coalesce(left(r ->> 'push_error', 300), push_error),
      claimed_at   = case when r ->> 'email' = 'retry' or r ->> 'push' = 'retry' then null else claimed_at end
     where id = d.id;
    -- expired browser subscriptions (404 / 410 from the push service) go; working ones are stamped
    delete from public.push_subscriptions where user_id = d.user_id
       and endpoint in (select jsonb_array_elements_text(coalesce(r -> 'gone', '[]')));
    update public.push_subscriptions set last_success_at = now(), failures = 0 where user_id = d.user_id
       and endpoint in (select jsonb_array_elements_text(coalesce(r -> 'ok', '[]')));
    update public.push_subscriptions set failures = failures + 1 where user_id = d.user_id
       and endpoint in (select jsonb_array_elements_text(coalesce(r -> 'failed_endpoints', '[]')));
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.get_notification_settings(), public.set_notification_settings(boolean, boolean),
  public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text), public.alerts_unsubscribe(uuid),
  public.alerts_claim(integer), public.alerts_report(jsonb) from public, anon, authenticated;
grant execute on function public.get_notification_settings(), public.set_notification_settings(boolean, boolean),
  public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text) to authenticated, service_role;
grant execute on function public.alerts_unsubscribe(uuid) to anon, authenticated, service_role;
grant execute on function public.alerts_claim(integer), public.alerts_report(jsonb) to service_role;

-- ───────────── 8. the 5-minute job (Supabase: pg_cron + pg_net; skipped where they are not available) ─────────────
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('he-follow-alerts', '*/5 * * * *', 'select he_private.alerts_tick()');
  end if;
end $$;
