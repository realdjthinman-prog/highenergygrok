-- Promoter passes: pre-priced guest links, comp batches a DJ hands out one by one, the ledger behind them, and the giveaway cap.
-- Sits ON the ticketing engine (deploy/ticketing-engine 01-12) and birthday packages (#140). Safe to re-run (idempotent). UNDO: promoter_passes_undo.sql.
--
--   ticket_pass_settings   ONE row: mode (off | admins | owners), the giveaway cap per event (default $400) and one-free-pass-per-account. The admin changes them.
--   ticket_passes          a deal: label, kind (link | bundle | person), tier, face price, the price the claimer pays (LOCKED), qty, hold, per_account, expiry.
--   ticket_pass_links      the tokens: kind multi (one link, many uses), bundle (one claimer takes the whole batch), seat (one unit, one person).
--   ticket_pass_events     the ledger (issued, bundle_claimed, sent, claimed, paid, scanned, refunded ...). Also where resale will write later.
--   ticket_seats           + pass_id, pass_link_id, pass_holder_id (who holds an unclaimed unit), pass_from (who sent it to the claimer);
--                          + status 'issued' (a held unit nobody owns yet; it takes a spot while its hold runs, like a pending seat).
--
-- Rules the database enforces (not the page): the price of a pass seat can never change; a pass seat is never 'reserved' (no pay at the door);
-- a pass seat can never be sent on (ticket_transfers insert is refused); the giveaway cap and one free pass per account at claim; capacity and the
-- tier quantity count held units; 0 or at least $0.50 is paid. Every function is service-role only except pass_link_preview (a link preview).
-- Needs: ticketing engine 01-12 and deploy/birthday-packages/birthday_packages.sql.

do $pre$ begin
  if to_regprocedure('public.tkt_party_book(uuid, uuid, text, text, text, jsonb, text, boolean)') is null then raise exception 'run deploy/birthday-packages/birthday_packages.sql first'; end if;
  if to_regprocedure('public.tkt_tier_limit(jsonb, jsonb, text)') is null then raise exception 'run deploy/ticketing-engine 11_tier_quantity.sql first'; end if;
end $pre$;

------------------------------------------------------------------------------------------------------------------------------
-- 1. tables
------------------------------------------------------------------------------------------------------------------------------
create table if not exists public.ticket_pass_settings (
  id          boolean primary key default true check (id),
  mode        text not null default 'off' check (mode in ('off', 'admins', 'owners')),
  cap_cents   integer not null default 40000 check (cap_cents between 0 and 100000000),
  one_comp    boolean not null default true,
  updated_by  uuid,
  updated_at  timestamptz not null default now()
);
insert into public.ticket_pass_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.ticket_passes (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events(id) on delete cascade,
  created_by   uuid not null references auth.users(id) on delete cascade,
  from_name    text check (from_name is null or length(from_name) <= 120),
  label        text not null check (length(btrim(label)) between 1 and 40),
  kind         text not null check (kind in ('link', 'bundle', 'person')),
  tier_id      text check (tier_id is null or length(tier_id) between 1 and 64),
  tier_name    text check (tier_name is null or length(tier_name) <= 200),
  tier_notes   text check (tier_notes is null or length(tier_notes) <= 200),
  face_cents   integer not null default 0 check (face_cents >= 0),
  due_cents    integer not null default 0 check (due_cents = 0 or due_cents >= 50),
  qty          integer not null check (qty between 1 and 500),
  hold         boolean not null default false,
  per_account  integer not null default 1 check (per_account between 1 and 10),
  max_depth    integer not null default 2 check (max_depth between 1 and 5),     -- 2 = promoter -> holder -> guest. More levels later: a column, not a migration
  slug         text check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  partner_id   uuid references auth.users(id) on delete set null,
  view_token   text not null unique default public.tkt_rand62(32) check (view_token ~ '^[0-9A-Za-z]{32}$'),
  opens        integer not null default 0 check (opens >= 0),
  livemode     boolean,
  status       text not null default 'open' check (status in ('open', 'paused', 'closed')),
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  closed_at    timestamptz,
  check (due_cents <= face_cents),
  check (kind = 'link' or hold)
);
create unique index if not exists ticket_passes_slug_uniq on public.ticket_passes (slug) where slug is not null and status <> 'closed';
create index if not exists ticket_passes_event_idx on public.ticket_passes (event_id, created_at);
create index if not exists ticket_passes_creator_idx on public.ticket_passes (created_by);
create index if not exists ticket_passes_partner_idx on public.ticket_passes (partner_id) where partner_id is not null;

create table if not exists public.ticket_pass_links (
  id           uuid primary key default gen_random_uuid(),
  token        text not null unique default public.tkt_rand62(32) check (token ~ '^[0-9A-Za-z]{32}$'),
  pass_id      uuid not null references public.ticket_passes(id) on delete cascade,
  kind         text not null check (kind in ('multi', 'bundle', 'seat')),
  seat_id      uuid references public.ticket_seats(id) on delete cascade,
  from_user    uuid references auth.users(id) on delete set null,
  from_name    text check (from_name is null or length(from_name) <= 120),
  status       text not null default 'open' check (status in ('open', 'claimed', 'revoked', 'expired')),
  claimed_by   uuid references auth.users(id) on delete set null,
  claimed_name text check (claimed_name is null or length(claimed_name) <= 120),
  claimed_at   timestamptz,
  created_at   timestamptz not null default now(),
  check ((kind = 'seat') = (seat_id is not null))
);
create index if not exists ticket_pass_links_pass_idx on public.ticket_pass_links (pass_id);
create unique index if not exists ticket_pass_links_one_open_seat on public.ticket_pass_links (seat_id) where kind = 'seat' and status = 'open';

create table if not exists public.ticket_pass_events (
  id         bigint generated always as identity primary key,
  pass_id    uuid not null references public.ticket_passes(id) on delete cascade,
  seat_id    uuid references public.ticket_seats(id) on delete set null,
  kind       text not null check (length(kind) between 1 and 40),         -- open vocabulary: 'resold' etc. need no migration
  actor      uuid,
  from_user  uuid,
  to_user    uuid,
  cents      integer,
  meta       jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ticket_pass_events_pass_idx on public.ticket_pass_events (pass_id, id);
create index if not exists ticket_pass_events_actor_idx on public.ticket_pass_events (actor, created_at) where kind = 'claimed';

do $rls$
declare t text;
begin
  foreach t in array array['ticket_pass_settings', 'ticket_passes', 'ticket_pass_links', 'ticket_pass_events'] loop
    execute 'alter table public.' || t || ' enable row level security';
    execute 'revoke all on public.' || t || ' from public, anon, authenticated';
    execute 'grant all on public.' || t || ' to service_role';
  end loop;
end $rls$;
grant usage, select on sequence public.ticket_pass_events_id_seq to service_role;

------------------------------------------------------------------------------------------------------------------------------
-- 2. seats: the 'issued' status and the pass columns
------------------------------------------------------------------------------------------------------------------------------
alter table public.ticket_seats add column if not exists pass_id uuid references public.ticket_passes(id) on delete set null;
alter table public.ticket_seats add column if not exists pass_link_id uuid references public.ticket_pass_links(id) on delete set null;
alter table public.ticket_seats add column if not exists pass_holder_id uuid references auth.users(id) on delete set null;
alter table public.ticket_seats add column if not exists pass_from uuid references auth.users(id) on delete set null;
create index if not exists ticket_seats_pass_idx on public.ticket_seats (pass_id) where pass_id is not null;
create index if not exists ticket_seats_pass_holder_idx on public.ticket_seats (pass_holder_id) where pass_holder_id is not null;
create index if not exists ticket_seats_pass_from_idx on public.ticket_seats (pass_from) where pass_from is not null;
alter table public.ticket_seats drop constraint if exists ticket_seats_status_check;
alter table public.ticket_seats add constraint ticket_seats_status_check
  check (status in ('reserved', 'pending', 'paid', 'free', 'comp', 'refunded', 'void', 'expired', 'issued'));

-- A held unit takes a spot while its hold runs (hold_until = the pass expiry), exactly like a pending checkout.
create or replace function public.tkt_live(p_status text, p_hold timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_status in ('reserved', 'paid', 'free', 'comp') or (p_status in ('pending', 'issued') and p_hold > now())
$$;
create or replace function public.tkt_seat_holds(p_status text, p_hold timestamptz, p_from_reserve boolean) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select public.tkt_eff_status(p_status, p_hold, p_from_reserve) in ('reserved', 'paid', 'free', 'comp') or (p_status in ('pending', 'issued') and p_hold > now())
$$;
-- the tier quantity trigger now also looks at an issued unit
create or replace function public.tkt_seats_tier_quantity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; lim integer; used integer; others integer;
begin
  if new.kind is distinct from 'event' or new.event_id is null or nullif(btrim(coalesce(new.tier_id, '')), '') is null then return new; end if;
  if new.status not in ('reserved', 'pending', 'free', 'comp', 'issued') then return new; end if;                -- paid / refunded / expired / void
  if new.status in ('pending', 'issued') and (new.hold_until is null or new.hold_until <= now()) and not new.from_reserve then return new; end if;
  if new.legacy and new.created_at < now() - interval '10 minutes' then return new; end if;            -- an old order being backfilled
  select id, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = new.event_id for update;
  if not found then return new; end if;
  lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, new.tier_id);
  if lim is null then return new; end if;
  used := public.tkt_tier_taken(new.event_id, new.tier_id);
  if used + 1 > lim then
    select count(*) into others from public.ticket_seats s where s.event_id = new.event_id and s.kind = 'event' and s.tier_id = btrim(new.tier_id)
       and s.order_id is distinct from new.order_id and public.tkt_seat_holds(s.status, s.hold_until, s.from_reserve);
    raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(new.tier_name, others >= lim);
  end if;
  return new;
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 3. guards and the ledger (triggers)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_pass_seat_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.pass_id is null and (tg_op = 'INSERT' or old.pass_id is null) then return new; end if;
  if tg_op = 'UPDATE' and old.pass_id is not null then
    if new.price_cents is distinct from old.price_cents or new.discount_cents is distinct from old.discount_cents then
      raise exception 'forbidden: The price of a pass is locked';
    end if;
    if new.pass_id is distinct from old.pass_id then raise exception 'forbidden: A pass seat stays in its pass'; end if;
  end if;
  if new.pass_id is not null and new.status = 'reserved' then raise exception 'validation: A pass is paid when it is claimed, never at the door'; end if;
  return new;
end $$;
drop trigger if exists he_pass_seat_guard on public.ticket_seats;
create trigger he_pass_seat_guard before insert or update on public.ticket_seats for each row execute function public.he_pass_seat_guard();

create or replace function public.he_pass_no_transfer() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.ticket_seats s where s.id = new.seat_id and s.pass_id is not null) then
    raise exception 'not_transferable: A pass can not be sent on. The person who sent it can send it to one guest from My passes';
  end if;
  return new;
end $$;
drop trigger if exists he_pass_no_transfer on public.ticket_transfers;
create trigger he_pass_no_transfer before insert on public.ticket_transfers for each row execute function public.he_pass_no_transfer();

-- the money and the door reach the ledger by themselves (the payment and the scan are made by the engine, not by these functions)
create or replace function public.he_pass_seat_events() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.pass_id is null then return new; end if;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    insert into public.ticket_pass_events (pass_id, seat_id, kind, actor, from_user, to_user, cents) values (new.pass_id, new.id, 'paid', new.holder_id, new.pass_from, new.holder_id, new.paid_cents);
  elsif new.status = 'refunded' and old.status is distinct from 'refunded' then
    insert into public.ticket_pass_events (pass_id, seat_id, kind, to_user, cents) values (new.pass_id, new.id, 'refunded', new.holder_id, new.refunded_cents);
  end if;
  if new.entry_state = 'in' and old.entry_state is distinct from 'in' then
    insert into public.ticket_pass_events (pass_id, seat_id, kind, to_user) values (new.pass_id, new.id, 'scanned', new.holder_id);
  end if;
  return new;
end $$;
drop trigger if exists he_pass_seat_events on public.ticket_seats;
create trigger he_pass_seat_events after update on public.ticket_seats for each row execute function public.he_pass_seat_events();

------------------------------------------------------------------------------------------------------------------------------
-- 4. helpers (service role only)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_pass_first(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(nullif(left(split_part(btrim(coalesce(p, '')), ' ', 1), 24), ''), 'Guest')
$$;

create or replace function public.he_pass_ledger(p_pass uuid, p_seat uuid, p_kind text, p_actor uuid, p_from uuid, p_to uuid, p_cents integer default null, p_meta jsonb default null)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.ticket_pass_events (pass_id, seat_id, kind, actor, from_user, to_user, cents, meta) values (p_pass, p_seat, p_kind, p_actor, p_from, p_to, p_cents, p_meta)
$$;

-- Is the deal taking claims now?
create or replace function public.he_pass_open(p public.ticket_passes) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p.status = 'open' and p.expires_at > now()
$$;

-- What a deal is, for the people who made it (include_private adds the stats link key).
create or replace function public.he_pass_json(p public.ticket_passes, p_private boolean default false) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'event_id', p.event_id, 'label', p.label, 'kind', p.kind, 'tier_id', p.tier_id, 'tier_name', p.tier_name,
           'face_cents', p.face_cents, 'due_cents', p.due_cents, 'discount_cents', p.face_cents - p.due_cents,
           'pct_off', case when p.face_cents > 0 then round((p.face_cents - p.due_cents) * 100.0 / p.face_cents)::integer else 0 end,
           'qty', p.qty, 'hold', p.hold, 'per_account', p.per_account, 'max_depth', p.max_depth, 'slug', p.slug,
           'status', case when p.status = 'open' and p.expires_at <= now() then 'expired' else p.status end, 'expires_at', p.expires_at, 'opens', p.opens,
           'from_short', public.he_pass_first(p.from_name), 'created_at', p.created_at)
         || case when p_private then jsonb_build_object('view_token', p.view_token, 'partner_linked', p.partner_id is not null) else '{}'::jsonb end
$$;

-- The seats of a deal that count as claimed: held by a person and paid, free, or paying now.
create or replace function public.he_pass_claimed_count(p_pass uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::integer from public.ticket_seats s
   where s.pass_id = p_pass and s.holder_id is not null and (s.status in ('paid', 'comp', 'free') or (s.status = 'pending' and s.hold_until > now()))
$$;

-- The discount a promoter has given away or may still give away on an event, in cents: unexpired deals count their whole quantity, finished ones what was claimed.
create or replace function public.tkt_pass_giveaway(p_event_id uuid) returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(case when p.status = 'closed' or p.expires_at <= now() then public.he_pass_claimed_count(p.id)::bigint else p.qty::bigint end * (p.face_cents - p.due_cents)), 0)
    from public.ticket_passes p where p.event_id = p_event_id
$$;

create or replace function public.he_pass_dollars(p integer) returns text
language sql immutable set search_path = public, pg_temp as $$
  select '$' || case when p % 100 = 0 then (p / 100)::text else to_char(p / 100.0, 'FM999999990.00') end
$$;

------------------------------------------------------------------------------------------------------------------------------
-- 5. settings
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_pass_settings_get() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('mode', mode, 'cap_cents', cap_cents, 'one_comp', one_comp, 'updated_at', updated_at) from public.ticket_pass_settings where id
$$;

create or replace function public.tkt_pass_settings_set(p_actor uuid, p_mode text default null, p_cap_cents integer default null, p_one_comp boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_mode is not null and p_mode not in ('off', 'admins', 'owners') then raise exception 'validation: Mode is off, admins or owners'; end if;
  if p_cap_cents is not null and (p_cap_cents < 0 or p_cap_cents > 100000000) then raise exception 'validation: That limit is not valid'; end if;
  update public.ticket_pass_settings set mode = coalesce(p_mode, mode), cap_cents = coalesce(p_cap_cents, cap_cents), one_comp = coalesce(p_one_comp, one_comp),
         updated_by = p_actor, updated_at = now() where id;
  return public.tkt_pass_settings_get();
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 6. create a deal (a link, a batch for a DJ, or one pass for one person)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_pass_create(p_event_id uuid, p_user_id uuid, p_is_admin boolean, p_kind text, p_label text, p_tier_id text,
    p_due_cents integer, p_qty integer, p_hold boolean, p_slug text, p_expires_at timestamptz, p_name text, p_email text, p_livemode boolean default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare st public.ticket_pass_settings; e record; tq jsonb; t jsonb; face integer := 0; due integer := coalesce(p_due_cents, 0); q integer := p_qty;
  lbl text := btrim(coalesce(p_label, '')); sl text := nullif(lower(btrim(coalesce(p_slug, ''))), ''); nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, '')));
  qmax integer := case when p_kind = 'link' then 500 else 50 end; hold boolean; exp timestamptz; ends timestamptz; used bigint; pot bigint; taken integer; lim integer; tused integer; p public.ticket_passes; j integer := 0; chunk integer;
  i integer; o public.reservations; sid uuid; links jsonb := '[]'::jsonb; sn integer := 0;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  select * into st from public.ticket_pass_settings where id;
  if st.mode = 'off' then raise exception 'not_ready: Promoter passes are not switched on yet'; end if;
  if st.mode = 'admins' and not coalesce(p_is_admin, false) then raise exception 'forbidden: Promoter passes are not open to everyone yet'; end if;
  if p_kind not in ('link', 'bundle', 'person') then raise exception 'validation: Pick link, batch or one person'; end if;
  if lbl = '' or length(lbl) > 40 then raise exception 'validation: Give it a name under 40 characters'; end if;
  if nm = '' or length(nm) > 120 then nm := 'Host'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Your account needs an email address'; end if;
  if q is null or q < 1 or q > qmax then raise exception 'validation: Pick between 1 and % passes', qmax; end if;
  if due < 0 or (due > 0 and due < 50) then raise exception 'validation: Card payments start at $0.50. Make it free or $0.50 and up'; end if;
  if sl is not null and (p_kind <> 'link' or sl !~ '^[a-z0-9][a-z0-9-]{1,29}$') then raise exception 'validation: A link name is 2 to 30 letters, numbers or dashes (links only)'; end if;
  if (select count(*) from public.ticket_passes where created_by = p_user_id and created_at > now() - interval '1 hour') >= 30 then raise exception 'rate_limited: Too many at once. Try again later'; end if;
  hold := p_kind <> 'link' or coalesce(p_hold, false);
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p_event_id::text, 0));
  select id, title, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, ticket_tier_quantities, sell_tickets
    into e from public.events where id = p_event_id for update;
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Tickets are not open for this event'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if due > 0 and e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event. Hand out free passes only'; end if;
  if nullif(btrim(coalesce(p_tier_id, '')), '') is not null then
    tq := public.tkt_tier_pick(e.ticket_pricing_tiers, btrim(p_tier_id));
    if tq is null then raise exception 'validation: That ticket changed. Pick again'; end if;
    select x.v into t from jsonb_array_elements(case when jsonb_typeof(e.ticket_pricing_tiers) = 'array' then e.ticket_pricing_tiers else '[]'::jsonb end) as x(v)
     where jsonb_typeof(x.v) = 'object' and x.v->>'id' = btrim(p_tier_id) limit 1;
    if jsonb_typeof(t->'package') = 'object' then raise exception 'validation: A package can not be handed out as a pass'; end if;
    face := coalesce((tq->>'due_cents')::integer, 0);                  -- what a regular buyer pays: the pass is priced against it
  end if;
  if due > face then raise exception 'validation: A pass can not cost more than the regular ticket'; end if;
  ends := (public.tkt_event_ref(e.id)->>'ends_at')::timestamptz;
  exp := least(coalesce(p_expires_at, ends), ends);
  if exp is null or exp <= now() + interval '1 minute' then raise exception 'validation: Pick an end time in the future'; end if;
  -- the giveaway cap, per event, set by the admin
  pot := q::bigint * (face - due);
  used := public.tkt_pass_giveaway(e.id);
  if pot > 0 and used + pot > st.cap_cents then
    raise exception 'over_cap: That would give away % in discounts on this event (the limit is %, % is already handed out). Ask an admin to raise the limit',
      public.he_pass_dollars(((used + pot) / 1)::integer), public.he_pass_dollars(st.cap_cents), public.he_pass_dollars(used::integer);
  end if;
  -- held units take spots now: the event's capacity and the tier's own quantity
  if hold then
    select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
    if e.rsvp_capacity is not null and taken + q > e.rsvp_capacity then
      raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else 'Not enough spots left' end;
    end if;
    if tq is not null then
      lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, btrim(p_tier_id));
      if lim is not null then
        tused := public.tkt_tier_taken(p_event_id, btrim(p_tier_id));
        if tused + q > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(coalesce(tq->>'name', ''), tused >= lim); end if;
      end if;
    end if;
  end if;
  begin
    insert into public.ticket_passes (event_id, created_by, from_name, label, kind, tier_id, tier_name, tier_notes, face_cents, due_cents, qty, hold, per_account, slug, livemode, expires_at)
    values (p_event_id, p_user_id, nm, lbl, p_kind, tq->>'id', tq->>'name', tq->>'notes', face, due, q, hold, 1, sl, p_livemode, exp) returning * into p;
  exception when unique_violation then raise exception 'conflict: That link name is taken. Pick another';
  end;
  if hold then
    perform set_config('he.tkt_sync', 'on', true);
    while j < q loop
      chunk := least(10, q - j);
      insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency)
      values (p_event_id, left('Pass: ' || lbl, 120), em, chunk, p_user_id, tq->>'id', tq->>'name', face::numeric / 100, tq->>'notes', null, 'usd') returning * into o;
      for i in 1..chunk loop
        sn := sn + 1;
        insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents, status, from_reserve, hold_until,
                                         holder_id, original_holder_id, holder_name, pass_id)
        values (o.id, 'event', p_event_id, i, chunk, tq->>'id', tq->>'name', tq->>'notes', face, face - due, 'issued', false, exp, null, null, null, p.id) returning id into sid;
        perform public.he_pass_ledger(p.id, sid, 'issued', p_user_id, null, null, face - due);
        if p_kind = 'person' then
          insert into public.ticket_pass_links (pass_id, kind, seat_id, from_user, from_name) values (p.id, 'seat', sid, p_user_id, nm);
        end if;
      end loop;
      perform public.tkt_sync_order(o.id);
      j := j + chunk;
    end loop;
    perform set_config('he.tkt_sync', 'off', true);
  end if;
  if p_kind = 'link' then
    insert into public.ticket_pass_links (pass_id, kind, from_user, from_name) values (p.id, 'multi', p_user_id, nm);
  elsif p_kind = 'bundle' then
    insert into public.ticket_pass_links (pass_id, kind, from_user, from_name) values (p.id, 'bundle', p_user_id, nm);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('token', l.token, 'kind', l.kind, 'seat_no', s.seat_no, 'order_seat', s.id) order by s.created_at, s.seat_no), '[]'::jsonb) into links
    from public.ticket_pass_links l left join public.ticket_seats s on s.id = l.seat_id where l.pass_id = p.id;
  return jsonb_build_object('pass', public.he_pass_json(p, true), 'links', links, 'event', public.tkt_event_ref(p_event_id),
                            'giveaway', jsonb_build_object('used_cents', public.tkt_pass_giveaway(p_event_id), 'cap_cents', st.cap_cents));
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 7. a link, what it shows, and claiming it
------------------------------------------------------------------------------------------------------------------------------
-- A token (32 characters) or a link name (/p/benga, the one many-use link of a live deal).
create or replace function public.he_pass_link_for(p_key text) returns public.ticket_pass_links
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare k text := btrim(coalesce(p_key, '')); l public.ticket_pass_links;
begin
  if k ~ '^[0-9A-Za-z]{32}$' then select * into l from public.ticket_pass_links where token = k;
  elsif k ~ '^[0-9A-Za-z-]{2,30}$' then
    select x.* into l from public.ticket_pass_links x join public.ticket_passes p on p.id = x.pass_id
     where p.slug = lower(k) and p.status <> 'closed' and x.kind = 'multi' limit 1;
  end if;
  if l.id is null then return null; end if;
  return l;
end $$;

-- The answer after a claim (or when the guest already has one).
create or replace function public.he_pass_claim_answer(p_seat uuid, p_user uuid, p_state text default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; p public.ticket_passes; st text;
begin
  select * into s from public.ticket_seats where id = p_seat;
  select * into p from public.ticket_passes where id = s.pass_id;
  st := coalesce(p_state, case when s.status = 'pending' then 'pay' else 'claimed' end);
  if st = 'already' and s.status = 'pending' then st := 'pay'; end if;
  return jsonb_build_object('state', st, 'seat_id', s.id, 'amount_cents', s.price_cents - s.discount_cents, 'seat', public.tkt_seat_json(s.id, p_user, true),
                            'pass', public.he_pass_json(p), 'event', public.tkt_event_ref(s.event_id));
end $$;

create or replace function public.tkt_pass_info(p_key text, p_user_id uuid default null, p_count boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.ticket_pass_links; p public.ticket_passes; ev jsonb; st text; lft integer; taken integer; cap integer; mine public.ticket_seats; pool integer; ended boolean;
begin
  l := public.he_pass_link_for(p_key);
  if l.id is null then return null; end if;
  select * into p from public.ticket_passes where id = l.pass_id;
  ev := public.tkt_event_ref(p.event_id);
  if ev is null or coalesce((ev->>'is_hidden')::boolean, false) or ev->>'status' <> 'active' then return null; end if;
  ended := coalesce((ev->>'ended')::boolean, false);
  if p_count and l.kind = 'multi' then update public.ticket_passes set opens = opens + 1 where id = p.id; end if;
  select count(*)::integer into pool from public.ticket_seats s where s.pass_id = p.id and s.status = 'issued' and s.hold_until > now() and s.pass_holder_id is null;
  if l.kind = 'multi' then
    lft := greatest(0, p.qty - public.he_pass_claimed_count(p.id));
    if p.hold then lft := least(lft, pool);
    else
      select rsvp_capacity into cap from public.events where id = p.event_id;
      if cap is not null then
        select count(*)::integer into taken from public.ticket_seats s where s.event_id = p.event_id and public.tkt_live(s.status, s.hold_until);
        lft := least(lft, greatest(0, cap - taken));
      end if;
    end if;
  elsif l.kind = 'bundle' then lft := pool;
  else lft := case when exists (select 1 from public.ticket_seats s where s.id = l.seat_id and s.status = 'issued' and s.hold_until > now()) then 1 else 0 end;
  end if;
  st := case when l.status = 'claimed' then 'claimed' when l.status in ('revoked', 'expired') then l.status
             when p.status = 'paused' then 'paused' when p.status = 'closed' then 'closed' when p.expires_at <= now() or ended then 'expired'
             when lft = 0 then 'sold_out' else 'open' end;
  if p_user_id is not null then
    select * into mine from public.ticket_seats s where s.pass_id = p.id and s.holder_id = p_user_id and s.status in ('pending', 'paid', 'comp', 'free') order by s.created_at desc limit 1;
  end if;
  return jsonb_build_object('kind', l.kind, 'state', st, 'pass', public.he_pass_json(p), 'left', lft, 'event', ev,
           'from_short', public.he_pass_first(coalesce(l.from_name, p.from_name)), 'own', p_user_id is not null and l.from_user = p_user_id,
           'mine', case when mine.id is null then null else public.he_pass_claim_answer(mine.id, p_user_id) end);
end $$;

-- For link previews (anon): only an open deal, its label, price and the event's public facts.
create or replace function public.pass_link_preview(p_slug text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('label', i->'pass'->>'label', 'pct_off', i->'pass'->'pct_off', 'due_cents', i->'pass'->'due_cents', 'face_cents', i->'pass'->'face_cents',
           'event_id', i->'event'->>'id', 'event', jsonb_build_object('title', i->'event'->>'title', 'event_date', i->'event'->>'event_date', 'start_time', i->'event'->>'start_time', 'venue', i->'event'->>'venue'))
    from (select public.tkt_pass_info(p_slug, null, false) i) q where i is not null and i->>'state' = 'open' and i->>'kind' = 'multi'
$$;

-- Make a held unit (or a fresh one) someone's: free -> comp (a QR now), priced -> pending with a 35 minute hold until they pay.
create or replace function public.he_pass_finalize(p_seat uuid, p_user uuid, p_name text, p_from uuid, p_link uuid, p_kept boolean default false) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; st public.ticket_pass_settings; due integer; mine integer;
begin
  select * into s from public.ticket_seats where id = p_seat for update;
  select * into st from public.ticket_pass_settings where id;
  due := s.price_cents - s.discount_cents;
  if due = 0 and st.one_comp and exists (select 1 from public.ticket_seats x where x.event_id = s.event_id and x.pass_id is not null and x.holder_id = p_user and x.status = 'comp' and x.id <> s.id) then
    raise exception 'over_limit: You already have a free pass for this event';
  end if;
  select count(*) into mine from public.ticket_seats x where x.event_id = s.event_id and x.holder_id = p_user and public.tkt_live(x.status, x.hold_until) and x.id <> s.id;
  if mine + 1 > 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
  update public.ticket_seats set holder_id = p_user, original_holder_id = p_user, holder_name = left(btrim(p_name), 120), pass_holder_id = null, pass_from = p_from, pass_link_id = p_link,
         status = case when due = 0 then 'comp' else 'pending' end, hold_until = case when due = 0 then null else now() + interval '35 minutes' end, paid_cents = 0, updated_at = now()
   where id = s.id;
  perform public.he_pass_ledger(s.pass_id, s.id, 'claimed', p_user, p_from, p_user, due, jsonb_build_object('kept', p_kept));
  perform public.tkt_sync_order(s.order_id);
end $$;

create or replace function public.tkt_pass_claim(p_user_id uuid, p_key text, p_name text, p_email text, p_livemode boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.ticket_pass_links; p public.ticket_passes; e record; s public.ticket_seats; mine public.ticket_seats; nm text := left(btrim(coalesce(p_name, '')), 120);
  em text := lower(btrim(coalesce(p_email, ''))); have integer; taken integer; o public.reservations; n integer; ev jsonb;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  l := public.he_pass_link_for(p_key);
  if l.id is null then raise exception 'not_found: That link is not valid'; end if;
  if (select count(*) from public.ticket_pass_events where actor = p_user_id and kind = 'claimed' and created_at > now() - interval '1 minute') >= 6 then
    raise exception 'rate_limited: Too many at once. Try again in a minute';
  end if;
  select * into p from public.ticket_passes where id = l.pass_id;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p.event_id::text, 0));
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, sell_tickets into e from public.events where id = p.event_id for update;
  select count(*) into have from public.ticket_seats where pass_id = p.id and holder_id = p_user_id and status in ('pending', 'paid', 'comp', 'free');
  if have >= p.per_account and l.kind <> 'bundle' then
    select * into mine from public.ticket_seats where pass_id = p.id and holder_id = p_user_id and status in ('pending', 'paid', 'comp', 'free') order by created_at desc limit 1;
    return public.he_pass_claim_answer(mine.id, p_user_id, 'already');
  end if;
  if l.kind = 'bundle' and l.status = 'claimed' and l.claimed_by = p_user_id then
    select count(*) into n from public.ticket_seats where pass_id = p.id and pass_holder_id = p_user_id and status = 'issued' and hold_until > now();
    return jsonb_build_object('state', 'held', 'kind', 'bundle', 'count', n, 'pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id));
  end if;
  if l.from_user = p_user_id then raise exception 'own_ticket: This is your own link. Send it to someone else'; end if;
  if l.status = 'claimed' then raise exception 'already_claimed: Someone already claimed this one'; end if;
  if l.status = 'revoked' then raise exception 'revoked: The sender took this pass back'; end if;
  if p.status = 'paused' then raise exception 'closed: This link is paused for now'; end if;
  if p.status = 'closed' or l.status = 'expired' then raise exception 'closed: This link is closed'; end if;
  if p.expires_at <= now() then raise exception 'expired: This link expired'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Tickets are not open for this event'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if p.due_cents > 0 and e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
  if l.kind = 'bundle' then
    update public.ticket_seats set pass_holder_id = p_user_id, updated_at = now() where pass_id = p.id and status = 'issued' and hold_until > now() and pass_holder_id is null;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'gone: These passes are no longer available'; end if;
    update public.ticket_pass_links set status = 'claimed', claimed_by = p_user_id, claimed_name = nm, claimed_at = now() where id = l.id;
    perform public.he_pass_ledger(p.id, null, 'bundle_claimed', p_user_id, l.from_user, p_user_id, null, jsonb_build_object('count', n, 'name', nm));
    return jsonb_build_object('state', 'held', 'kind', 'bundle', 'count', n, 'pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id));
  elsif l.kind = 'seat' then
    select * into s from public.ticket_seats where id = l.seat_id for update;
    if s.status is distinct from 'issued' or s.hold_until <= now() then raise exception 'gone: This pass is no longer available'; end if;
    perform public.he_pass_finalize(s.id, p_user_id, nm, l.from_user, l.id);
    update public.ticket_pass_links set status = 'claimed', claimed_by = p_user_id, claimed_name = nm, claimed_at = now() where id = l.id;
  else
    if p.hold then
      select * into s from public.ticket_seats where pass_id = p.id and status = 'issued' and hold_until > now() and pass_holder_id is null order by seat_no, created_at limit 1 for update skip locked;
      if s.id is null then raise exception 'sold_out: These passes are all claimed'; end if;
    else
      if public.he_pass_claimed_count(p.id) >= p.qty then raise exception 'sold_out: These passes are all claimed'; end if;
      select count(*) into taken from public.ticket_seats x where x.event_id = p.event_id and public.tkt_live(x.status, x.hold_until);
      if e.rsvp_capacity is not null and taken + 1 > e.rsvp_capacity then raise exception 'full: This event is full'; end if;
      perform set_config('he.tkt_sync', 'on', true);
      insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency)
      values (p.event_id, nm, em, 1, p_user_id, p.tier_id, p.tier_name, p.face_cents::numeric / 100, p.tier_notes, null, 'usd') returning * into o;
      perform set_config('he.tkt_sync', 'off', true);
      insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents, status, from_reserve, hold_until, pass_id)
      values (o.id, 'event', p.event_id, 1, 1, p.tier_id, p.tier_name, p.tier_notes, p.face_cents, p.face_cents - p.due_cents, 'issued', false, now() + interval '2 minutes', p.id) returning * into s;
    end if;
    perform public.he_pass_finalize(s.id, p_user_id, nm, l.from_user, l.id);
  end if;
  return public.he_pass_claim_answer(s.id, p_user_id);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 8. paying a priced pass (the claimer pays what was locked at creation, online, at the claim)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_pass_pay_start(p_user_id uuid, p_seat_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; p public.ticket_passes; e record; o public.reservations; due integer; taken integer; lim integer; used integer;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found or s.pass_id is null or s.holder_id is distinct from p_user_id then raise exception 'not_found: Pass not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || s.event_id::text, 0));
  select * into s from public.ticket_seats where id = p_seat_id for update;
  select * into p from public.ticket_passes where id = s.pass_id;
  due := s.price_cents - s.discount_cents;
  if s.status in ('paid', 'comp', 'free') then raise exception 'already_paid: Already paid'; end if;
  if s.status not in ('pending', 'expired') or due < 50 then raise exception 'validation: Nothing to pay on this pass'; end if;
  select id, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, sell_tickets, ticket_pricing_tiers, ticket_tier_quantities into e from public.events where id = s.event_id for update;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
  if s.status = 'expired' or s.hold_until is null or s.hold_until <= now() then               -- the hold ran out: take the spot again only if there is one
    if p.status <> 'open' or p.expires_at <= now() then raise exception 'expired: This pass expired'; end if;
    select count(*) into taken from public.ticket_seats x where x.event_id = s.event_id and public.tkt_live(x.status, x.hold_until) and x.id <> s.id;
    if e.rsvp_capacity is not null and taken + 1 > e.rsvp_capacity then raise exception 'full: This event is full'; end if;
    if s.tier_id is not null then
      lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, s.tier_id);
      if lim is not null then
        used := (select count(*) from public.ticket_seats x where x.event_id = s.event_id and x.kind = 'event' and x.tier_id = s.tier_id and x.id <> s.id and public.tkt_seat_holds(x.status, x.hold_until, x.from_reserve));
        if used + 1 > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(coalesce(s.tier_name, ''), true); end if;
      end if;
    end if;
  end if;
  update public.ticket_seats set status = 'pending', hold_until = now() + interval '35 minutes', updated_at = now() where id = s.id returning * into s;
  select * into o from public.reservations where id = s.order_id;
  perform public.tkt_sync_order(s.order_id);
  return jsonb_build_object('seat_id', s.id, 'order_id', s.order_id, 'amount_cents', due, 'event_id', s.event_id, 'title', (select title from public.events where id = s.event_id),
                            'label', p.label, 'tier_name', s.tier_name, 'email', o.email, 'hold_until', s.hold_until, 'face_cents', s.price_cents, 'discount_cents', s.discount_cents, 'view_id', s.view_id,
                            'payment_intent', s.stripe_payment_intent, 'pass_id', p.id, 'slug', p.slug);
end $$;

create or replace function public.tkt_pass_attach_pi(p_user_id uuid, p_seat_ids uuid[], p_payment_intent text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if p_payment_intent !~ '^pi_[A-Za-z0-9_]{6,200}$' then raise exception 'validation: Not a payment'; end if;
  update public.ticket_seats set stripe_payment_intent = p_payment_intent, updated_at = now()
   where id = any(p_seat_ids) and pass_id is not null and holder_id = p_user_id and status in ('pending', 'expired');
  get diagnostics n = row_count;
  return n;
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 9. the holder: send one unit to one guest, take it back, or keep it
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_pass_send(p_user_id uuid, p_seat_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; p public.ticket_passes; l public.ticket_pass_links; nm text;
begin
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found or s.pass_id is null or s.pass_holder_id is distinct from p_user_id then raise exception 'not_found: Pass not found'; end if;
  if s.status <> 'issued' or s.hold_until <= now() then raise exception 'gone: That pass is no longer available'; end if;
  select * into p from public.ticket_passes where id = s.pass_id;
  if p.status = 'paused' then raise exception 'closed: This batch is paused for now'; end if;
  if not public.he_pass_open(p) then raise exception 'expired: This batch is closed'; end if;
  if p.max_depth < 2 then raise exception 'validation: This batch can not be passed on'; end if;
  select * into l from public.ticket_pass_links where seat_id = s.id and kind = 'seat' and status = 'open';
  if not found then
    select claimed_name into nm from public.ticket_pass_links where pass_id = p.id and kind = 'bundle' and claimed_by = p_user_id limit 1;
    insert into public.ticket_pass_links (pass_id, kind, seat_id, from_user, from_name) values (p.id, 'seat', s.id, p_user_id, nm) returning * into l;
    perform public.he_pass_ledger(p.id, s.id, 'sent', p_user_id, p_user_id, null);
  end if;
  return jsonb_build_object('state', 'sent', 'token', l.token, 'seat_id', s.id, 'pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id));
end $$;

create or replace function public.tkt_pass_takeback(p_user_id uuid, p_seat_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; n integer;
begin
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found or s.pass_id is null or s.pass_holder_id is distinct from p_user_id then raise exception 'not_found: Pass not found'; end if;
  if s.status <> 'issued' then raise exception 'already_claimed: Already claimed. It can not be taken back'; end if;
  update public.ticket_pass_links set status = 'revoked' where seat_id = s.id and kind = 'seat' and status = 'open';
  get diagnostics n = row_count;
  if n > 0 then perform public.he_pass_ledger(s.pass_id, s.id, 'taken_back', p_user_id, p_user_id, null); end if;
  return jsonb_build_object('state', 'held', 'seat_id', s.id);
end $$;

create or replace function public.tkt_pass_keep(p_user_id uuid, p_seat_id uuid, p_name text, p_email text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; nm text := left(btrim(coalesce(p_name, '')), 120);
begin
  if nm = '' then raise exception 'validation: Enter your name'; end if;
  if lower(btrim(coalesce(p_email, ''))) !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' then raise exception 'validation: Enter a valid email'; end if;
  select * into s from public.ticket_seats where id = p_seat_id for update;
  if not found or s.pass_id is null or s.pass_holder_id is distinct from p_user_id then raise exception 'not_found: Pass not found'; end if;
  if s.status <> 'issued' or s.hold_until <= now() then raise exception 'gone: That pass is no longer available'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || s.event_id::text, 0));
  update public.ticket_pass_links set status = 'revoked' where seat_id = s.id and kind = 'seat' and status = 'open';
  perform public.he_pass_finalize(s.id, p_user_id, nm, p_user_id, null, true);
  return public.he_pass_claim_answer(s.id, p_user_id);
end $$;

-- "My passes": the batches a person holds, each unit as held / sent / claimed / kept (guests by first name only).
create or replace function public.tkt_pass_mine(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(x.j order by x.exp), '[]'::jsonb) from (
    select p.expires_at as exp, jsonb_build_object('pass', public.he_pass_json(p), 'event', public.tkt_event_ref(p.event_id), 'units', u.units) as j
      from public.ticket_passes p
      cross join lateral (
        select jsonb_agg(jsonb_build_object('seat_id', q.id, 'no', q.no, 'state', q.state, 'token', q.token, 'name', q.nm, 'entered', q.entered, 'view_path', q.vp) order by q.no) as units
          from (
            select s.id, row_number() over (order by s.created_at, s.seat_no) as no,
                   case when s.holder_id = p_user_id then 'kept' when s.holder_id is not null then case when s.status = 'pending' then 'paying' else 'claimed' end
                        when s.status = 'void' then 'void' when s.status <> 'issued' or s.hold_until <= now() then 'expired'
                        when exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open') then 'sent' else 'held' end as state,
                   (select l.token from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open' and l.from_user = p_user_id limit 1) as token,
                   case when s.holder_id is not null and s.holder_id <> p_user_id then public.he_pass_first(s.holder_name) end as nm,
                   s.entry_state = 'in' as entered, case when s.holder_id = p_user_id then '/t/' || s.view_id end as vp
              from public.ticket_seats s where s.pass_id = p.id and (s.pass_holder_id = p_user_id or s.pass_from = p_user_id)
          ) q
      ) u
     where p.kind = 'bundle' and u.units is not null
  ) x
$$;

------------------------------------------------------------------------------------------------------------------------------
-- 10. numbers: counts of a deal, the event report, one deal's stats, the partner's read-only view
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_pass_counts(p_pass uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'qty', p.qty,
    'claimed', count(*) filter (where s.holder_id is not null and (s.status in ('paid', 'comp', 'free') or (s.status = 'pending' and s.hold_until > now()))),
    'paying', count(*) filter (where s.holder_id is not null and s.status = 'pending' and s.hold_until > now()),
    'sent', count(*) filter (where s.status = 'issued' and s.hold_until > now() and exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open')),
    'held', count(*) filter (where s.status = 'issued' and s.hold_until > now() and s.pass_holder_id is not null and not exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open')),
    'pool', count(*) filter (where s.status = 'issued' and s.hold_until > now() and s.pass_holder_id is null and not exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open')),
    'scanned', count(*) filter (where s.holder_id is not null and s.entry_state = 'in'),
    'collected_cents', coalesce(sum(s.paid_cents - s.refunded_cents) filter (where s.holder_id is not null and s.status in ('paid', 'refunded')), 0),
    'discount_cents', coalesce(sum(s.discount_cents) filter (where s.holder_id is not null and (s.status in ('paid', 'comp', 'free') or (s.status = 'pending' and s.hold_until > now()))), 0))
    from public.ticket_passes p left join public.ticket_seats s on s.pass_id = p.id where p.id = p_pass group by p.id
$$;

-- The deal's own list: one row per person who claimed (a manager sees "Jordan D.", a partner the first name only).
create or replace function public.he_pass_claims(p_pass uuid, p_full boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('seat_id', s.id, 'name', case when p_full then public.tkt_short_name(s.holder_name) else public.he_pass_first(s.holder_name) end,
           'at', (select min(e.created_at) from public.ticket_pass_events e where e.seat_id = s.id and e.kind = 'claimed'),
           'status', public.tkt_eff_status(s.status, s.hold_until, s.from_reserve), 'paid_cents', s.paid_cents - s.refunded_cents, 'discount_cents', s.discount_cents,
           'entered', s.entry_state = 'in', 'via', public.he_pass_first((select l.claimed_name from public.ticket_pass_links l where l.pass_id = s.pass_id and l.kind = 'bundle' and l.claimed_by = s.pass_from limit 1)))
         order by s.updated_at desc), '[]'::jsonb)
    from (select * from public.ticket_seats x where x.pass_id = p_pass and x.holder_id is not null and x.status in ('pending', 'paid', 'comp', 'free', 'refunded') order by x.updated_at desc limit 200) s
$$;

create or replace function public.he_pass_by_day(p_pass uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', q.d, 'claims', q.n) order by q.d), '[]'::jsonb)
    from (select (e.created_at at time zone 'America/Detroit')::date as d, count(*) as n from public.ticket_pass_events e
           where e.pass_id = p_pass and e.kind = 'claimed' and e.created_at > now() - interval '14 days' group by 1) q
$$;

-- The links a maker can still share: the many-use or batch link, and each person's own open link ("Pass 1", "Pass 2" ...).
create or replace function public.he_pass_links(p_pass uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('token', q.token, 'kind', q.kind, 'status', q.status, 'no', q.no, 'claimed_name', q.claimed_name) order by q.no), '[]'::jsonb)
    from (select l.token, l.kind, l.status, l.claimed_name, row_number() over (order by l.created_at, l.id) as no from public.ticket_pass_links l
           where l.pass_id = p_pass and (l.kind <> 'seat' or l.from_user = (select created_by from public.ticket_passes where id = p_pass))) q
$$;

create or replace function public.tkt_pass_report(p_event_id uuid, p_user_id uuid, p_manager boolean) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare st public.ticket_pass_settings; res jsonb;
begin
  select * into st from public.ticket_pass_settings where id;
  select jsonb_build_object(
    'settings', jsonb_build_object('mode', st.mode, 'cap_cents', st.cap_cents, 'one_comp', st.one_comp),
    'giveaway', jsonb_build_object('committed_cents', public.tkt_pass_giveaway(p_event_id), 'cap_cents', st.cap_cents),
    'passes', coalesce(jsonb_agg(public.he_pass_json(p, true) || jsonb_build_object('counts', public.he_pass_counts(p.id),
        'holder', (select jsonb_build_object('name', l.claimed_name, 'at', l.claimed_at) from public.ticket_pass_links l where l.pass_id = p.id and l.kind = 'bundle' and l.status = 'claimed' limit 1),
        'units', case when p.kind = 'link' then null else (
           select coalesce(jsonb_agg(jsonb_build_object('no', q.no, 'state', q.state, 'name', q.nm, 'entered', q.entered) order by q.no), '[]'::jsonb) from (
             select row_number() over (order by s.created_at, s.seat_no) as no,
                    case when s.holder_id is not null then case when s.status = 'pending' then 'paying' else 'claimed' end when s.status = 'void' then 'void'
                         when s.status <> 'issued' or s.hold_until <= now() then 'expired'
                         when exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open') then 'sent'
                         when s.pass_holder_id is not null then 'held' else 'open' end as state,
                    case when s.holder_id is not null then public.tkt_short_name(s.holder_name) end as nm, s.entry_state = 'in' as entered
               from public.ticket_seats s where s.pass_id = p.id) q) end,
        'claims', case when p.kind = 'link' then public.he_pass_claims(p.id, true) else null end,
        'by_day', case when p.kind = 'link' then public.he_pass_by_day(p.id) else null end,
        'links', case when p_manager or p.created_by = p_user_id then public.he_pass_links(p.id) else null end) order by p.created_at desc), '[]'::jsonb))
    into res from public.ticket_passes p where p.event_id = p_event_id and (p_manager or p.created_by = p_user_id or p.partner_id = p_user_id);
  return res || jsonb_build_object('role', case when p_manager then 'manager' else 'promoter' end);
end $$;

create or replace function public.tkt_pass_stats(p_pass_id uuid, p_user_id uuid, p_manager boolean) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p public.ticket_passes; owner boolean;
begin
  select * into p from public.ticket_passes where id = p_pass_id;
  if not found then raise exception 'not_found: Link not found'; end if;
  owner := coalesce(p_manager, false) or p.created_by = p_user_id;
  if not owner and p.partner_id is distinct from p_user_id then raise exception 'forbidden: This is not your link'; end if;
  return jsonb_build_object('role', case when owner then 'owner' else 'partner' end, 'pass', public.he_pass_json(p, owner), 'counts', public.he_pass_counts(p.id),
    'event', public.tkt_event_ref(p.event_id), 'claims', public.he_pass_claims(p.id, owner), 'by_day', public.he_pass_by_day(p.id),
    'links', case when owner then public.he_pass_links(p.id) end,
    'units', case when p.kind = 'link' then null else (select coalesce(jsonb_agg(jsonb_build_object('no', q.no, 'state', q.state, 'name', q.nm, 'entered', q.entered) order by q.no), '[]'::jsonb) from (
       select row_number() over (order by s.created_at, s.seat_no) as no,
              case when s.holder_id is not null then case when s.status = 'pending' then 'paying' else 'claimed' end when s.status = 'void' then 'void'
                   when s.status <> 'issued' or s.hold_until <= now() then 'expired' when exists (select 1 from public.ticket_pass_links l where l.seat_id = s.id and l.status = 'open') then 'sent'
                   when s.pass_holder_id is not null then 'held' else 'open' end as state,
              case when s.holder_id is not null then case when owner then public.tkt_short_name(s.holder_name) else public.he_pass_first(s.holder_name) end end as nm, s.entry_state = 'in' as entered
         from public.ticket_seats s where s.pass_id = p.id) q) end);
end $$;

-- A stats key, opened signed in, makes that account the deal's read-only partner (the first one to use it; the owner can reset it).
create or replace function public.tkt_pass_partner_claim(p_user_id uuid, p_view_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.ticket_passes;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  select * into p from public.ticket_passes where view_token = btrim(coalesce(p_view_token, '')) for update;
  if not found then raise exception 'not_found: That stats link is not valid'; end if;
  if p.partner_id is not null and p.partner_id <> p_user_id and p.created_by <> p_user_id then raise exception 'forbidden: This stats link is already used by another account'; end if;
  if p.partner_id is null and p.created_by <> p_user_id then
    update public.ticket_passes set partner_id = p_user_id where id = p.id;
    perform public.he_pass_ledger(p.id, null, 'partner_linked', p_user_id, p.created_by, p_user_id);
  end if;
  return jsonb_build_object('pass_id', p.id, 'slug', p.slug, 'label', p.label);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 11. manage and upkeep
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_pass_manage(p_pass_id uuid, p_actor uuid, p_op text, p_seat_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.ticket_passes; s public.ticket_seats; n integer := 0;
begin
  select * into p from public.ticket_passes where id = p_pass_id for update;
  if not found then raise exception 'not_found: Link not found'; end if;
  if p_op = 'pause' then
    update public.ticket_passes set status = 'paused' where id = p.id and status = 'open';
    perform public.he_pass_ledger(p.id, null, 'paused', p_actor, null, null);
  elsif p_op = 'resume' then
    if p.status = 'closed' or p.expires_at <= now() then raise exception 'closed: This one is finished'; end if;
    update public.ticket_passes set status = 'open' where id = p.id;
    perform public.he_pass_ledger(p.id, null, 'resumed', p_actor, null, null);
  elsif p_op = 'close' then
    update public.ticket_pass_links set status = 'revoked' where pass_id = p.id and status = 'open' and kind <> 'multi';
    update public.ticket_seats set status = 'void', hold_until = null, updated_at = now() where pass_id = p.id and status = 'issued';
    get diagnostics n = row_count;
    update public.ticket_passes set status = 'closed', closed_at = now() where id = p.id;
    perform public.he_pass_ledger(p.id, null, 'closed', p_actor, null, null, null, jsonb_build_object('released', n));
    for s in select distinct on (order_id) * from public.ticket_seats where pass_id = p.id loop perform public.tkt_sync_order(s.order_id); end loop;
  elsif p_op = 'void_seat' then
    select * into s from public.ticket_seats where id = p_seat_id and pass_id = p.id for update;
    if not found then raise exception 'not_found: Pass not found'; end if;
    if s.status in ('paid', 'refunded') and s.paid_cents > 0 then raise exception 'conflict: Refund this pass first'; end if;
    if s.entry_state = 'in' then raise exception 'conflict: Already used for entry'; end if;
    if s.status not in ('issued', 'pending', 'comp', 'free') then raise exception 'conflict: That pass is already finished'; end if;
    update public.ticket_seats set status = 'void', hold_until = null, qr_secret = public.tkt_rand_bytes32(), secret_version = secret_version + 1, updated_at = now() where id = s.id;
    update public.ticket_pass_links set status = 'revoked' where seat_id = s.id and status = 'open';
    perform public.he_pass_ledger(p.id, s.id, 'voided', p_actor, null, s.holder_id);
    perform public.tkt_sync_order(s.order_id);
  elsif p_op = 'reset_partner' then
    update public.ticket_passes set partner_id = null where id = p.id;
  else raise exception 'validation: Unknown action';
  end if;
  return public.he_pass_json((select x from public.ticket_passes x where x.id = p.id), true);
end $$;

-- who a deal belongs to (the API decides who may manage it)
create or replace function public.tkt_pass_event(p_pass_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('event_id', p.event_id, 'created_by', p.created_by, 'partner_id', p.partner_id, 'kind', p.kind) from public.ticket_passes p where p.id = p_pass_id
$$;

-- daily: finished deals close, units nobody claimed in time go back to the room
create or replace function public.tkt_pass_sweep() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c integer := 0; ords uuid[]; ord uuid;
begin
  with x as (update public.ticket_passes set status = 'closed', closed_at = now() where status in ('open', 'paused') and expires_at <= now() returning id)
  select count(*) into c from x;
  update public.ticket_pass_links set status = 'expired' where status = 'open' and pass_id in (select id from public.ticket_passes where status = 'closed');
  with y as (update public.ticket_seats set status = 'expired', updated_at = now() where pass_id is not null and status = 'issued' and hold_until <= now() returning order_id)
  select array_agg(distinct order_id) into ords from y;
  foreach ord in array coalesce(ords, '{}'::uuid[]) loop perform public.tkt_sync_order(ord); end loop;
  return jsonb_build_object('closed', c, 'orders_released', coalesce(array_length(ords, 1), 0));
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 12. the ticket JSON shows the pass (and never offers Send on one)
------------------------------------------------------------------------------------------------------------------------------
-- Exactly 08's tkt_seat_json, with two changes: actions.send is false for a pass seat, and a 'pass' block (label, price, who it is from).
create or replace function public.tkt_seat_json(p_seat_id uuid, p_viewer uuid, p_as_holder boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; st text; ended boolean := false; offer public.ticket_transfers; sent public.ticket_transfers;
        recv public.ticket_transfers; holder boolean; tstate text := 'none'; tcp text; texp timestamptz; due integer; ev jsonb; lk jsonb;
        door boolean := false; at_door boolean := false;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  select * into o from public.reservations where id = s.order_id;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if s.kind = 'event' then ev := public.tkt_event_ref(s.event_id); ended := coalesce((ev->>'ended')::boolean, false);
  else lk := public.tkt_link_ref(s.pay_link_id); end if;
  holder := p_as_holder or (p_viewer is not null and s.holder_id = p_viewer);
  select * into offer from public.ticket_transfers where seat_id = s.id and status = 'offered' and expires_at > now() limit 1;
  if offer.id is not null then tstate := 'offered'; texp := offer.expires_at;
  elsif p_viewer is not null and not holder then
    select * into sent from public.ticket_transfers where seat_id = s.id and status = 'claimed' and from_user = p_viewer order by claimed_at desc limit 1;
    if sent.id is not null then tstate := 'sent'; tcp := public.tkt_initials(sent.to_name); end if;
  elsif holder and s.hops > 0 then
    select * into recv from public.ticket_transfers where seat_id = s.id and status = 'claimed' order by claimed_at desc limit 1;
    tstate := 'received'; tcp := public.tkt_initials(recv.from_name);
  end if;
  due := s.price_cents - s.discount_cents;
  -- pay at the door (08): an event that does not sell tickets online (sell_tickets not true) takes no card payment. A seat there that still
  -- owes money is paid in person (collect); actions.pay is off for every seat of such an event.
  if s.kind = 'event' then door := not coalesce((select e.sell_tickets from public.events e where e.id = s.event_id), false); end if;
  at_door := door and st in ('reserved', 'pending') and due - s.paid_cents > 0;
  return jsonb_build_object(
    'seat_id', s.id, 'view_id', s.view_id, 'order_id', s.order_id, 'kind', s.kind,
    'seat_no', s.seat_no, 'seat_count', s.seat_count, 'seat_label', s.seat_no || ' of ' || s.seat_count,
    'status', st,
    'price_cents', s.price_cents, 'discount_cents', s.discount_cents, 'due_cents', due, 'paid_cents', s.paid_cents,
    'owes_cents', case when st in ('reserved', 'pending') then greatest(0, due - s.paid_cents) else 0 end,
    'paid_via', s.paid_via, 'paid_at', s.paid_at,
    'tier', case when s.tier_id is null and s.tier_name is null then null else jsonb_build_object('id', s.tier_id, 'name', coalesce(s.tier_name, ''), 'notes', s.tier_notes) end,
    'holder_short', public.tkt_short_name(s.holder_name),
    'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries, 'first_at', s.first_entry_at, 'last_at', s.last_entry_at),
    'transfer', jsonb_build_object('state', tstate, 'expires_at', texp, 'counterpart_short', tcp),
    'hops', s.hops,
    'pay_at_door', at_door,
    'actions', jsonb_build_object(
       'pay', holder and st in ('reserved', 'pending') and not ended and not door,
       'send', holder and s.pass_id is null and st in ('paid', 'free') and s.kind = 'event' and s.hops = 0 and s.entry_state = 'never' and offer.id is null and not ended,
       'revoke', holder and offer.id is not null,
       'show_qr', holder and st in ('reserved', 'pending', 'paid', 'free', 'comp') and offer.id is null and not ended,
       'cancel', holder and st in ('reserved', 'pending', 'free') and s.paid_cents = 0 and s.entry_state = 'never' and not ended),
    'view_path', '/t/' || s.view_id,
    'receipt_no', o.receipt_no,
    'event', ev, 'link', lk,
    'pass', case when s.pass_id is null then null else (select jsonb_build_object('id', pp.id, 'label', pp.label, 'kind', pp.kind, 'due_cents', pp.due_cents, 'face_cents', pp.face_cents,
                'pct_off', case when pp.face_cents > 0 then round((pp.face_cents - pp.due_cents) * 100.0 / pp.face_cents)::integer else 0 end,
                'from_short', public.he_pass_first((select u.from_name from public.ticket_pass_links u where u.id = s.pass_link_id)))
              from public.ticket_passes pp where pp.id = s.pass_id) end);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 13. grants: service role only, except the anon-callable link preview
------------------------------------------------------------------------------------------------------------------------------
do $g$
declare f oid;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'tkt\_pass\_%' or p.proname like 'he\_pass\_%' or p.proname = 'pass_link_preview') loop
    execute 'revoke all on function ' || f::regprocedure || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f::regprocedure || ' to service_role';
  end loop;
  grant execute on function public.pass_link_preview(text) to anon, authenticated;
end $g$;
