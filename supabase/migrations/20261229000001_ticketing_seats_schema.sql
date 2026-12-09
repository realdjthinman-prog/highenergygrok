-- Ticketing engine 1/7: seats schema (branch feat/ticketing-engine). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Only adds things. No reservation, event or payment is changed or deleted (02 fills the seats).
-- Run AFTER 20261226000000_stripe_checkout.sql and 20261223000000_abuse_protection.sql (both live). Contract: docs/ticketing/API_CONTRACT.md.
--
-- What it adds:
--   pay_links               admin-made "pay links" (invoice tickets). RLS on, no policy, no grants: service role only. (RPCs in 06.)
--   reservations            stays the ORDER. New: kind (event | link), pay_link_id, receipt_no, access_key_hash (guest pay-link payer),
--                           idem_key. event_id becomes nullable (a pay-link order has none); a check keeps kind and the ids consistent.
--                           pay_status also allows 'reserved' (booked, pays on use).
--   ticket_seats            ONE ROW PER ADMITTED PERSON: holder, status, price / discount / paid, the static view_id (the receipt link)
--                           and the 32-byte qr_secret behind the live 30 s code, entry state (never | in) for unlimited re-entry.
--   ticket_transfers        one-hop transfers (claim links). ticket_scans: every door scan.
--   events.reserve_pay_later  "RESERVE · PAY ON USE" (owners may edit it, see 05). Per-tier discounts live in ticket_pricing_tiers[i].discount.
--   events.payee_stripe_account / pay_links.payee_stripe_account   unused, kept for Stripe Connect later. All money goes to the platform.
-- Every new table: RLS on, no policies, nothing granted to anon / authenticated. Only the API (service role) reads or writes them.

do $pre$ begin
  if to_regclass('public.reservations') is null or to_regprocedure('public.rsvp_stripe_apply(text,text,uuid,text,text,integer,text,boolean,integer,boolean)') is null then
    raise exception 'run 20261226000000_stripe_checkout.sql first';
  end if;
  if to_regprocedure('public.he_reservations_gate()') is null then raise exception 'run 20261223000000_abuse_protection.sql first'; end if;
end $pre$;

-- ───────────── 1. helpers (no extension needed: randomness comes from gen_random_uuid) ─────────────
-- n random characters of [0-9A-Za-z] (each from one random byte; 4 bytes per uuid are fixed, so fresh uuids are drawn as needed)
create or replace function public.tkt_rand62(n integer) returns text
language plpgsql volatile set search_path = public, pg_temp as $$
declare a constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'; out text := ''; b bytea; i integer; v integer;
begin
  while length(out) < n loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    for i in 0..15 loop
      continue when i in (6, 8);                    -- the uuid version / variant bytes are not random
      v := get_byte(b, i);
      continue when v >= 248;                       -- 248 = 4 * 62: no modulo bias
      out := out || substr(a, (v % 62) + 1, 1);
      exit when length(out) >= n;
    end loop;
  end loop;
  return out;
end $$;

-- 32 random bytes (the per-seat QR secret): the random parts of three uuids
create or replace function public.tkt_rand_bytes32() returns bytea
language sql volatile set search_path = public, pg_temp as $$
  select substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 1 for 6) || substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 10 for 7)
      || substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 1 for 6) || substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 10 for 7)
      || substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') from 1 for 6)
$$;

-- receipt number HE-XXXXXX (no 0/O/1/I)
create or replace function public.tkt_receipt_no() returns text
language plpgsql volatile set search_path = public, pg_temp as $$
declare a constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; b bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex'); out text := 'HE-'; i integer;
begin
  for i in 0..5 loop out := out || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop;
  return out;
end $$;

-- "Jordan Doe" -> "Jordan D."; "Jordan" -> "Jordan"; nothing -> "Guest". Never an email.
create or replace function public.tkt_short_name(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case
    when p is null or btrim(p) = '' or position('@' in p) > 0 then 'Guest'
    when array_length(regexp_split_to_array(btrim(p), '\s+'), 1) = 1 then left(btrim(p), 40)
    else left((regexp_split_to_array(btrim(p), '\s+'))[1], 40) || ' ' || upper(left((regexp_split_to_array(btrim(p), '\s+'))[array_length(regexp_split_to_array(btrim(p), '\s+'), 1)], 1)) || '.'
  end
$$;
-- "Jordan Doe" -> "J. D."; "Jordan" -> "J."
create or replace function public.tkt_initials(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case
    when p is null or btrim(p) = '' or position('@' in p) > 0 then 'Guest'
    when array_length(regexp_split_to_array(btrim(p), '\s+'), 1) = 1 then upper(left(btrim(p), 1)) || '.'
    else upper(left((regexp_split_to_array(btrim(p), '\s+'))[1], 1)) || '. ' || upper(left((regexp_split_to_array(btrim(p), '\s+'))[array_length(regexp_split_to_array(btrim(p), '\s+'), 1)], 1)) || '.'
  end
$$;

-- An event has ended once its last day is more than a day behind (same rule as rsvp_book: "This event has passed").
create or replace function public.tkt_event_ended(p_event_date timestamptz, p_end_date date) returns boolean
language plpgsql stable set search_path = public, pg_temp as $$
declare last_day date;
begin
  begin last_day := left(coalesce(p_end_date::text, p_event_date::text), 10)::date; exception when others then return false; end;
  return last_day is not null and last_day < current_date - 1;
end $$;

-- ───────────── 2. pay links (the table; the functions are in 06) ─────────────
create table if not exists public.pay_links (
  id                   uuid primary key default gen_random_uuid(),
  creator_id           uuid not null references auth.users(id),
  slug                 text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$'),
  title                text not null check (length(btrim(title)) between 1 and 120),
  description          text check (description is null or length(description) <= 1000),
  price_cents          integer not null check (price_cents between 50 and 50000),
  currency             text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  quantity_total       integer check (quantity_total is null or quantity_total between 1 and 10000),
  max_per_payer        integer not null default 2 check (max_per_payer between 1 and 10),
  date                 date,
  expires_at           timestamptz,
  admits_entry         boolean not null default false,
  status               text not null default 'open' check (status in ('open', 'closed')),
  payee_stripe_account text,               -- Stripe Connect later; unused (all money goes to the platform account)
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
alter table public.pay_links enable row level security;
revoke all on public.pay_links from public, anon, authenticated;
grant all on public.pay_links to service_role;

-- ───────────── 3. reservations = the order ─────────────
alter table public.reservations
  add column if not exists kind            text not null default 'event',
  add column if not exists pay_link_id     uuid references public.pay_links(id),
  add column if not exists receipt_no      text default public.tkt_receipt_no(),
  add column if not exists access_key_hash text,
  add column if not exists idem_key        text;
update public.reservations set receipt_no = public.tkt_receipt_no() where receipt_no is null;
create unique index if not exists reservations_receipt_no_uniq on public.reservations (receipt_no);
create unique index if not exists reservations_idem_uniq on public.reservations (idem_key) where idem_key is not null;
create index if not exists reservations_pay_link_idx on public.reservations (pay_link_id) where pay_link_id is not null;
alter table public.reservations alter column event_id drop not null;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservations_kind_check' and conrelid = 'public.reservations'::regclass) then
    alter table public.reservations add constraint reservations_kind_check check (
      (kind = 'event' and event_id is not null and pay_link_id is null) or (kind = 'link' and pay_link_id is not null and event_id is null));
  end if;
  -- pay_status: + 'reserved' (booked; pays on use). Rebuilt only when it does not allow it yet.
  if not exists (select 1 from pg_constraint where conname = 'reservations_pay_check' and conrelid = 'public.reservations'::regclass
                 and pg_get_constraintdef(oid) like '%reserved%') then
    alter table public.reservations drop constraint if exists reservations_pay_check;
    alter table public.reservations add constraint reservations_pay_check check (
      (pay_status is null or pay_status in ('pending', 'paid', 'expired', 'refunded', 'reserved'))
      and (amount_total is null or amount_total >= 0) and (amount_refunded is null or amount_refunded >= 0)
      and (currency is null or currency ~ '^[a-z]{3}$'));
  end if;
end $c$;
comment on column public.reservations.kind is 'event = tickets for an event; link = a pay link (invoice ticket, pay_link_id).';

-- ───────────── 4. events: pay later + Connect placeholder ─────────────
alter table public.events
  add column if not exists reserve_pay_later    boolean not null default false,
  add column if not exists payee_stripe_account text;
comment on column public.events.reserve_pay_later is 'RESERVE · PAY ON USE: priced tiers may be reserved and paid later (in the app or at the door). Default false.';
comment on column public.events.payee_stripe_account is 'Unused: kept for Stripe Connect later. All payments go to the platform Stripe account.';

-- ───────────── 5. seats ─────────────
create table if not exists public.ticket_seats (
  id                    uuid primary key default gen_random_uuid(),
  order_id              uuid not null references public.reservations(id) on delete cascade,
  kind                  text not null default 'event' check (kind in ('event', 'link')),
  event_id              uuid references public.events(id) on delete cascade,
  pay_link_id           uuid references public.pay_links(id),
  seat_no               integer not null check (seat_no between 1 and 10),
  seat_count            integer not null check (seat_count between 1 and 10),
  tier_id               text check (tier_id is null or length(tier_id) between 1 and 64),
  tier_name             text check (tier_name is null or length(tier_name) <= 200),
  tier_notes            text check (tier_notes is null or length(tier_notes) <= 200),
  price_cents           integer not null default 0 check (price_cents >= 0),
  discount_cents        integer not null default 0 check (discount_cents >= 0),
  paid_cents            integer not null default 0 check (paid_cents >= 0),
  refunded_cents        integer not null default 0 check (refunded_cents >= 0),
  status                text not null check (status in ('reserved', 'pending', 'paid', 'free', 'comp', 'refunded', 'void', 'expired')),
  from_reserve          boolean not null default false,     -- a reserved seat: an unfinished checkout goes back to reserved, not expired
  paid_via              text check (paid_via is null or paid_via in ('stripe', 'in_person')),
  paid_at               timestamptz,
  refunded_at           timestamptz,
  hold_until            timestamptz,
  stripe_session_id     text,
  stripe_payment_intent text,
  card_brand            text check (card_brand is null or length(card_brand) <= 20),
  card_last4            text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  holder_id             uuid references auth.users(id) on delete set null,
  original_holder_id    uuid,
  holder_name           text check (holder_name is null or length(holder_name) <= 120),
  hops                  integer not null default 0 check (hops between 0 and 1),
  view_id               text not null unique default public.tkt_rand62(22) check (view_id ~ '^[0-9A-Za-z]{22}$'),
  qr_secret             bytea not null default public.tkt_rand_bytes32() check (length(qr_secret) = 32),
  secret_version        integer not null default 1,
  entry_state           text not null default 'never' check (entry_state in ('never', 'in')),
  entries               integer not null default 0 check (entries >= 0),
  first_entry_at        timestamptz,
  last_entry_at         timestamptz,
  last_scan_at          timestamptz,
  last_code_window      bigint,
  legacy                boolean not null default false,     -- made by 02 / the legacy sync (the order's old token still opens it)
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (order_id, seat_no),
  check ((kind = 'event' and event_id is not null and pay_link_id is null) or (kind = 'link' and pay_link_id is not null and event_id is null)),
  check (discount_cents <= price_cents)
);
create index if not exists ticket_seats_event_idx on public.ticket_seats (event_id) where event_id is not null;
create index if not exists ticket_seats_link_idx on public.ticket_seats (pay_link_id) where pay_link_id is not null;
create index if not exists ticket_seats_holder_idx on public.ticket_seats (holder_id) where holder_id is not null;
create index if not exists ticket_seats_session_idx on public.ticket_seats (stripe_session_id) where stripe_session_id is not null;
create index if not exists ticket_seats_pi_idx on public.ticket_seats (stripe_payment_intent) where stripe_payment_intent is not null;
alter table public.ticket_seats enable row level security;
revoke all on public.ticket_seats from public, anon, authenticated;
grant all on public.ticket_seats to service_role;

create table if not exists public.ticket_transfers (
  id          uuid primary key default gen_random_uuid(),
  seat_id     uuid not null references public.ticket_seats(id) on delete cascade,
  from_user   uuid not null,
  from_name   text,
  to_user     uuid,
  to_name     text,
  claim_token text not null unique check (claim_token ~ '^[0-9A-Za-z]{32}$'),
  status      text not null default 'offered' check (status in ('offered', 'claimed', 'revoked')),
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,
  revoked_at  timestamptz
);
create unique index if not exists ticket_transfers_one_open on public.ticket_transfers (seat_id) where status = 'offered';
create index if not exists ticket_transfers_from_idx on public.ticket_transfers (from_user);
alter table public.ticket_transfers enable row level security;
revoke all on public.ticket_transfers from public, anon, authenticated;
grant all on public.ticket_transfers to service_role;

create table if not exists public.ticket_scans (
  id          uuid primary key default gen_random_uuid(),
  scanner_id  uuid,
  ctx_kind    text not null check (ctx_kind in ('event', 'link')),
  ctx_id      uuid not null,
  seat_id     uuid references public.ticket_seats(id) on delete set null,
  order_id    uuid references public.reservations(id) on delete set null,
  result      text not null,
  code_window bigint,
  resolution  text check (resolution is null or resolution in ('admitted', 'refused', 'collected', 'final')),
  resolved_by uuid,
  resolved_at timestamptz,
  final       jsonb,                                   -- the answer given when it was resolved (admit / collect are idempotent)
  at          timestamptz not null default now()
);
create index if not exists ticket_scans_seat_idx on public.ticket_scans (seat_id, at desc);
create index if not exists ticket_scans_scanner_idx on public.ticket_scans (scanner_id, at desc);
alter table public.ticket_scans enable row level security;
revoke all on public.ticket_scans from public, anon, authenticated;
grant all on public.ticket_scans to service_role;

-- ───────────── 6. legacy seat minting (02 runs it for every order; 05 keeps old orders in step) ─────────────
-- One seat per guest of an order that has none. Status from the order: free reservation of a priced tier -> reserved (pays on use);
-- no price -> free; pending (hold live) -> pending; pending past its hold / expired -> expired; paid -> paid; refunded -> refunded.
-- The paid amount is split over the seats (the remainder on seat 1). checked_in_at -> every seat in (entries 1).
create or replace function public.tkt_mint_legacy(p_order_id uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.reservations; n integer; st text; price integer; paid integer; each_paid integer; i integer; refunded integer;
begin
  select * into r from public.reservations where id = p_order_id for update;
  if not found or r.kind <> 'event' then return 0; end if;
  if exists (select 1 from public.ticket_seats where order_id = r.id) then return 0; end if;
  n := greatest(1, least(10, coalesce(r.party_size, 1)));
  price := greatest(0, coalesce(round(r.tier_price * 100), 0))::integer;
  st := case
          when r.pay_status is null or r.pay_status = 'reserved' then case when price > 0 then 'reserved' else 'free' end
          when r.pay_status = 'pending' then case when r.hold_until > now() then 'pending' else 'expired' end
          when r.pay_status = 'expired' then 'expired'
          when r.pay_status = 'paid' then 'paid'
          when r.pay_status = 'refunded' then 'refunded'
          else 'free' end;
  paid := case when st in ('paid', 'refunded') then coalesce(r.amount_total, price * n) else 0 end;
  each_paid := paid / n;
  refunded := coalesce(r.amount_refunded, 0);
  for i in 1..n loop
    insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents,
                                     paid_cents, refunded_cents, status, from_reserve, paid_via, paid_at, refunded_at, hold_until,
                                     stripe_session_id, stripe_payment_intent, holder_id, original_holder_id, holder_name,
                                     entry_state, entries, first_entry_at, last_entry_at, legacy, created_at)
    values (r.id, 'event', r.event_id, i, n, r.tier_id, r.tier_name, r.tier_notes, price, 0,
            case when i = 1 then paid - each_paid * (n - 1) else each_paid end,
            case when st = 'refunded' then case when i = 1 then paid - each_paid * (n - 1) else each_paid end
                 else least(case when i = 1 then paid - each_paid * (n - 1) else each_paid end, greatest(0, refunded - each_paid * (i - 1))) end,
            st, false, case when st in ('paid', 'refunded') then 'stripe' end, r.paid_at, r.refunded_at, case when st = 'pending' then r.hold_until end,
            r.stripe_session_id, r.stripe_payment_intent, r.user_id, r.user_id, r.name,
            case when r.checked_in_at is not null then 'in' else 'never' end, case when r.checked_in_at is not null then 1 else 0 end,
            r.checked_in_at, r.checked_in_at, true, r.created_at);
  end loop;
  return n;
end $$;

revoke all on function public.tkt_rand62(integer), public.tkt_rand_bytes32(), public.tkt_receipt_no(), public.tkt_short_name(text), public.tkt_initials(text),
  public.tkt_event_ended(timestamptz, date), public.tkt_mint_legacy(uuid) from public, anon, authenticated;
grant execute on function public.tkt_rand62(integer), public.tkt_rand_bytes32(), public.tkt_receipt_no(), public.tkt_short_name(text), public.tkt_initials(text),
  public.tkt_event_ended(timestamptz, date), public.tkt_mint_legacy(uuid) to service_role;
