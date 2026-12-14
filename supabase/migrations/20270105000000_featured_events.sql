-- Featured events (paid or free "Feature this event"). REPO ONLY: not applied. Idempotent: safe to re-run.
-- Undo: supabase/deploy/featured-events/featured_events_undo.sql. Check: supabase/deploy/featured-events/check_featured_events.sql.
-- Plan: featured-events PLAN.md (owner decisions, Dec 14 2026).
--
-- A promoter (the event's owner) or an admin features an event for whole calendar days in America/Detroit. One price per day covers the
-- swiper pin AND the calendar highlight (and the landing-page badge). The admin sets the price; 0 (the default) = free, live at once.
-- Above 0 the API opens a Stripe Checkout page and the webhook makes the row active. No refunds when an event is cancelled: the feature
-- simply stops showing (featured_active skips cancelled / removed / hidden events). The admin can stop any feature.
--
--   featured_settings        one row: price_per_day_cents (default 0), currency. No browser access (featured_price() reads it).
--   featured_purchases       one row per purchase: event, buyer, first / last Detroit day, status, price at purchase time, Stripe ids.
--                            RLS: the buyer reads their own rows, admins read all; no browser writes at all.
--   featured_active(p_include_test)  public: the event ids featured right now (no buyer, price or Stripe data). Test-mode (livemode = false)
--                            purchases count only when p_include_test (the API passes true on Vercel previews, never in production).
--   featured_price()         public: { price_per_day_cents, currency }.
--   featured_start / featured_attach / featured_release / featured_stripe_apply / featured_pending_lookup / featured_mine / featured_admin_list /
--   featured_admin_stop / featured_admin_set_price    service_role only (api/rsvp/[action].js + api/_lib/featuredActions.js).
-- The legacy events.is_featured column is NOT used (cleared on prod Dec 14, 2026).
-- Optional: a daily pg_cron job marks finished rows 'expired' (tidy reports only; it deletes nothing). Skipped where pg_cron is missing.

do $$
begin
  if to_regprocedure('public.he_session_is_admin()') is null or to_regprocedure('public.he_user_status(uuid)') is null then
    raise exception 'run 20261209000000_auth_ownership.sql and 20261223000000_abuse_protection.sql first';
  end if;
  if to_regclass('public.stripe_events') is null then raise exception 'run 20261226000000_stripe_checkout.sql first'; end if;
end $$;

-- ───────────── 1. tables ─────────────
create table if not exists public.featured_settings (
  id                  boolean primary key default true check (id),           -- one row only
  price_per_day_cents integer not null default 0 check (price_per_day_cents between 0 and 100000),
  currency            text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  updated_by          uuid,
  updated_at          timestamptz not null default now()
);
insert into public.featured_settings (id) values (true) on conflict (id) do nothing;
alter table public.featured_settings enable row level security;
revoke all on public.featured_settings from public, anon, authenticated;

create table if not exists public.featured_purchases (
  id                    uuid primary key default gen_random_uuid(),
  event_id              uuid not null references public.events(id) on delete cascade,
  buyer_id              uuid references auth.users(id) on delete set null,
  start_day             date not null,                 -- first featured day (America/Detroit)
  end_day               date not null,                 -- last featured day, inclusive
  days                  integer generated always as (end_day - start_day + 1) stored,
  starts_at             timestamptz not null,          -- 00:00 Detroit on start_day
  ends_at               timestamptz not null,          -- 00:00 Detroit on the day after end_day
  status                text not null default 'pending' check (status in ('pending', 'active', 'expired', 'stopped', 'refunded')),
  price_per_day_cents   integer not null default 0 check (price_per_day_cents >= 0),
  amount_cents          integer not null default 0 check (amount_cents >= 0),
  currency              text not null default 'usd',
  stripe_session_id     text unique,
  stripe_payment_intent text,
  livemode              boolean,                       -- null = free; false = a Stripe test-mode payment; true = live
  paid_at               timestamptz,
  stopped_by            uuid,
  stopped_at            timestamptz,
  created_at            timestamptz not null default now(),
  constraint featured_days_order check (end_day >= start_day),
  constraint featured_times_order check (ends_at > starts_at)
);
create index if not exists featured_purchases_live_idx on public.featured_purchases (status, starts_at, ends_at);
create index if not exists featured_purchases_event_idx on public.featured_purchases (event_id);
create index if not exists featured_purchases_buyer_idx on public.featured_purchases (buyer_id, created_at desc);
create index if not exists featured_purchases_pi_idx on public.featured_purchases (stripe_payment_intent) where stripe_payment_intent is not null;
alter table public.featured_purchases enable row level security;
revoke all on public.featured_purchases from public, anon, authenticated;
grant select on public.featured_purchases to authenticated;
drop policy if exists featured_read_own on public.featured_purchases;
create policy featured_read_own on public.featured_purchases for select to authenticated using (buyer_id = auth.uid() or public.he_is_admin());

-- ───────────── 2. helpers ─────────────
-- The event's last calendar day: event_date (stored as a UTC-pinned calendar date), end_date, or the latest of event_dates.
create or replace function public.he_event_last_day(p_event_id uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    (e.event_date at time zone 'UTC')::date,
    e.end_date,
    (select max((d->>'date')::date) from jsonb_array_elements(case when jsonb_typeof(e.event_dates) = 'array' then e.event_dates else '[]'::jsonb end) d
      where (d->>'date') ~ '^\d{4}-\d{2}-\d{2}$'))
  from public.events e where e.id = p_event_id
$$;

-- Approved, public (main page), not hidden / discontinued / removed / cancelled.
create or replace function public.he_featured_eligible(e public.events) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select e.removed_at is null and coalesce(e.is_hidden, false) = false and coalesce(e.is_discontinued, false) = false
     and coalesce(e.status, 'active') = 'active' and coalesce(e.moderation_status, 'approved') = 'approved'
     and e.main_page_status = 'approved'
$$;

-- ───────────── 3. public reads ─────────────
create or replace function public.featured_active(p_include_test boolean default false) returns table (event_id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct f.event_id
    from public.featured_purchases f join public.events e on e.id = f.event_id
   where f.status = 'active' and now() >= f.starts_at and now() < f.ends_at
     and (f.livemode is distinct from false or p_include_test)
     and public.he_featured_eligible(e)
$$;

create or replace function public.featured_price() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('price_per_day_cents', coalesce(s.price_per_day_cents, 0), 'currency', coalesce(s.currency, 'usd'))
    from (select 1) one left join public.featured_settings s on s.id
$$;

-- ───────────── 4. buying (service role: the API checked the caller's token and he_can_manage first) ─────────────
-- Errors are "<code>: message" (the API maps the code to an HTTP status).
create or replace function public.featured_start(p_event_id uuid, p_user_id uuid, p_start_day date, p_end_day date) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e public.events; s public.featured_settings; v_today date := (now() at time zone 'America/Detroit')::date;
  v_last date; v_days int; v_admin boolean; v_status text; v_amount int; r public.featured_purchases;
begin
  if p_user_id is null then raise exception 'unauthorized: Sign in first'; end if;
  v_admin := exists (select 1 from public.app_admins a where a.user_id = p_user_id);
  if not v_admin then
    if public.he_user_status(p_user_id) <> 'active' then raise exception 'forbidden: This account can’t feature events right now.'; end if;
    if exists (select 1 from public.user_content_standing c where c.user_id = p_user_id and c.suspended_at is not null) then
      raise exception 'forbidden: Posting is paused on this account, so it can’t feature events.';
    end if;
  end if;
  select * into e from public.events where id = p_event_id;
  if e.id is null then raise exception 'not_found: Event not found'; end if;
  if not v_admin and e.owner_id is distinct from p_user_id then raise exception 'forbidden: Only the event’s owner or an admin can feature it'; end if;
  if not public.he_featured_eligible(e) then raise exception 'closed: Only approved, public events can be featured.'; end if;
  v_last := public.he_event_last_day(e.id);
  if v_last is null or v_last < v_today then raise exception 'closed: This event is over.'; end if;
  if p_start_day is null or p_end_day is null or p_end_day < p_start_day then raise exception 'validation: Pick a first and last day'; end if;
  if p_start_day < v_today then raise exception 'validation: The first day can’t be in the past'; end if;
  if p_end_day > v_last then raise exception 'validation: The last day can’t be after the event'; end if;
  v_days := p_end_day - p_start_day + 1;
  if v_days > 60 then raise exception 'validation: Feature at most 60 days at a time'; end if;
  -- one feature per event per day: refuse an overlap with a live one, or a checkout that is still open (35 minutes)
  if exists (select 1 from public.featured_purchases f where f.event_id = e.id and f.start_day <= p_end_day and f.end_day >= p_start_day
               and (f.status = 'active' or (f.status = 'pending' and f.created_at > now() - interval '35 minutes'))) then
    raise exception 'conflict: This event is already featured on some of those days';
  end if;
  select * into s from public.featured_settings where id;
  v_amount := coalesce(s.price_per_day_cents, 0) * v_days;
  v_status := case when v_amount = 0 then 'active' else 'pending' end;
  insert into public.featured_purchases (event_id, buyer_id, start_day, end_day, starts_at, ends_at, status, price_per_day_cents, amount_cents, currency)
  values (e.id, p_user_id, p_start_day, p_end_day,
          p_start_day::timestamp at time zone 'America/Detroit', (p_end_day + 1)::timestamp at time zone 'America/Detroit',
          v_status, coalesce(s.price_per_day_cents, 0), v_amount, coalesce(s.currency, 'usd'))
  returning * into r;
  return jsonb_build_object('id', r.id, 'event_id', r.event_id, 'status', r.status, 'start_day', r.start_day, 'end_day', r.end_day, 'days', r.days,
    'price_per_day_cents', r.price_per_day_cents, 'amount_cents', r.amount_cents, 'currency', r.currency, 'event_title', e.title);
end $$;

create or replace function public.featured_attach(p_id uuid, p_session_id text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.featured_purchases set stripe_session_id = p_session_id where id = p_id and status = 'pending'
$$;

-- Stripe could not open a page (or the buyer left it): the pending row will never be paid.
create or replace function public.featured_release(p_id uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.featured_purchases set status = 'expired' where id = p_id and status = 'pending'
$$;

-- One Stripe event (each applied once, logged in stripe_events). p_stripe_event null = a read-back (no log row).
create or replace function public.featured_stripe_apply(p_stripe_event text, p_type text, p_featured_id uuid default null, p_session_id text default null,
  p_payment_intent text default null, p_amount integer default null, p_paid boolean default false, p_livemode boolean default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.featured_purchases;
begin
  if p_stripe_event is not null then
    insert into public.stripe_events (id, type) values (p_stripe_event, coalesce(p_type, '')) on conflict (id) do nothing;
    if not found then return jsonb_build_object('status', 'duplicate'); end if;
  end if;
  if p_type in ('checkout.session.completed', 'checkout.session.expired') then
    if p_featured_id is not null then select * into r from public.featured_purchases where id = p_featured_id for update; end if;
    if r.id is null and p_session_id is not null then select * into r from public.featured_purchases where stripe_session_id = p_session_id for update; end if;
  elsif p_type = 'charge.refunded' and p_payment_intent is not null then
    select * into r from public.featured_purchases where stripe_payment_intent = p_payment_intent for update;
  end if;
  if r.id is null then return jsonb_build_object('status', 'ignored'); end if;

  if p_type = 'checkout.session.completed' then
    if p_paid is not true then return jsonb_build_object('status', 'ignored', 'featured_id', r.id); end if;
    if r.status in ('pending', 'expired') then   -- paid after the page timed out: the money was taken, so it still goes live
      update public.featured_purchases set status = 'active', paid_at = now(), livemode = p_livemode,
             stripe_session_id = coalesce(stripe_session_id, p_session_id), stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent)
       where id = r.id;
      return jsonb_build_object('status', 'active', 'featured_id', r.id);
    end if;
    return jsonb_build_object('status', r.status, 'featured_id', r.id);
  elsif p_type = 'checkout.session.expired' then
    update public.featured_purchases set status = 'expired' where id = r.id and status = 'pending';
    return jsonb_build_object('status', case when r.status = 'pending' then 'expired' else r.status end, 'featured_id', r.id);
  elsif p_type = 'charge.refunded' then
    update public.featured_purchases set status = 'refunded' where id = r.id;
    return jsonb_build_object('status', 'refunded', 'featured_id', r.id);
  end if;
  return jsonb_build_object('status', 'ignored');
end $$;

-- ───────────── 5. lists and admin ─────────────
create or replace function public.featured_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'event_id', f.event_id, 'event_title', e.title, 'start_day', f.start_day, 'end_day', f.end_day,
           'days', f.days, 'status', case when f.status = 'active' and f.ends_at <= now() then 'expired' else f.status end,
           'amount_cents', f.amount_cents, 'currency', f.currency, 'created_at', f.created_at) order by f.created_at desc), '[]'::jsonb)
    from public.featured_purchases f join public.events e on e.id = f.event_id
   where f.buyer_id = p_user_id and (f.status <> 'pending' or f.created_at > now() - interval '35 minutes')
$$;

create or replace function public.featured_admin_list(p_limit integer default 200) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('price', public.featured_price(), 'purchases', coalesce((
    select jsonb_agg(x order by x->>'created_at' desc) from (
      select jsonb_build_object('id', f.id, 'event_id', f.event_id, 'event_title', e.title, 'start_day', f.start_day, 'end_day', f.end_day, 'days', f.days,
               'status', case when f.status = 'active' and f.ends_at <= now() then 'expired' else f.status end,
               'live_now', f.status = 'active' and now() >= f.starts_at and now() < f.ends_at and public.he_featured_eligible(e),
               'amount_cents', f.amount_cents, 'currency', f.currency, 'livemode', f.livemode, 'created_at', f.created_at) x
        from public.featured_purchases f join public.events e on e.id = f.event_id
       where f.status <> 'pending' or f.created_at > now() - interval '35 minutes'
       order by f.created_at desc limit greatest(1, least(coalesce(p_limit, 200), 500))) t), '[]'::jsonb))
$$;

-- Stop a feature (no refund: owner decision). p_admin is recorded.
create or replace function public.featured_admin_stop(p_id uuid, p_admin uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.featured_purchases;
begin
  update public.featured_purchases set status = 'stopped', stopped_by = p_admin, stopped_at = now()
   where id = p_id and status in ('active', 'pending') returning * into r;
  if r.id is null then raise exception 'not_found: That feature is not running'; end if;
  return jsonb_build_object('id', r.id, 'status', r.status);
end $$;

create or replace function public.featured_admin_set_price(p_cents integer, p_admin uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_cents is null or p_cents < 0 or p_cents > 100000 then raise exception 'validation: Price per day is 0 to 1000.00'; end if;
  insert into public.featured_settings (id, price_per_day_cents, updated_by, updated_at) values (true, p_cents, p_admin, now())
  on conflict (id) do update set price_per_day_cents = excluded.price_per_day_cents, updated_by = excluded.updated_by, updated_at = now();
  return public.featured_price();
end $$;

-- The buyer's own open checkout (to cancel it when they leave the Stripe page) -> { id, status, stripe_session_id } or null.
create or replace function public.featured_pending_lookup(p_id uuid, p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', f.id, 'status', f.status, 'stripe_session_id', f.stripe_session_id)
    from public.featured_purchases f where f.id = p_id and f.buyer_id = p_user_id
$$;

-- ───────────── 6. grants ─────────────
revoke all on function public.he_event_last_day(uuid), public.he_featured_eligible(public.events), public.featured_active(boolean), public.featured_price(),
  public.featured_start(uuid, uuid, date, date), public.featured_attach(uuid, text), public.featured_release(uuid),
  public.featured_stripe_apply(text, text, uuid, text, text, integer, boolean, boolean), public.featured_mine(uuid), public.featured_admin_list(integer),
  public.featured_admin_stop(uuid, uuid), public.featured_admin_set_price(integer, uuid), public.featured_pending_lookup(uuid, uuid) from public, anon, authenticated;
grant execute on function public.featured_active(boolean), public.featured_price() to anon, authenticated, service_role;
grant execute on function public.he_event_last_day(uuid), public.he_featured_eligible(public.events),
  public.featured_start(uuid, uuid, date, date), public.featured_attach(uuid, text), public.featured_release(uuid),
  public.featured_stripe_apply(text, text, uuid, text, text, integer, boolean, boolean), public.featured_mine(uuid), public.featured_admin_list(integer),
  public.featured_admin_stop(uuid, uuid), public.featured_admin_set_price(integer, uuid), public.featured_pending_lookup(uuid, uuid) to service_role;

-- ───────────── 7. optional daily tidy-up (marks finished rows expired; deletes nothing) ─────────────
create or replace function public.featured_expire_tick() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  update public.featured_purchases set status = 'expired'
   where (status = 'active' and ends_at <= now()) or (status = 'pending' and created_at < now() - interval '1 day');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.featured_expire_tick() from public, anon, authenticated;
grant execute on function public.featured_expire_tick() to service_role;
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('he-featured-expire', '15 9 * * *', 'select public.featured_expire_tick()');   -- 09:15 UTC = 04:15 / 05:15 Detroit
  end if;
end $$;
