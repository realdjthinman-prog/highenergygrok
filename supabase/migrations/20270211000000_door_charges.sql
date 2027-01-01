-- Door charges: the door person types an amount, the door screen shows a QR, the guest pays that amount on their own phone
-- (Stripe, on-site card / Apple Pay) and gets ticket(s) for the event. New objects only; nothing existing is changed. Safe to re-run.
-- Service role only (the API checks who is asking).
--
--   door_charges                 one row per QR: event, amount (total, cents), people (1-10 seats), who made it, expiry (30 min)
--   door_charge_create(...)      door staff / host makes a charge
--   door_charge_public(token)    what the guest page shows (event, amount, people, state). Never lets the guest pick the amount.
--   door_charge_begin(...)       guest starts paying: makes (once) an order of <people> event seats priced so they add up to the
--                                amount, held 35 min; a retry from the same phone gets the same order back
--   door_charge_status(id)       door polls: open / paying / paid / expired / canceled, plus admitted count
--   door_charge_cancel(id)       door cancels an unpaid charge (its unpaid seats expire)
--   door_charge_admit(...)       door admits up to <count> paid, unused seats of the charge's order (group)

create table if not exists public.door_charges (
  id               uuid primary key default gen_random_uuid(),
  token            text not null unique default public.tkt_rand62(32) check (token ~ '^[0-9A-Za-z]{32}$'),
  event_id         uuid not null references public.events(id) on delete cascade,
  amount_cents     integer not null check (amount_cents between 50 and 100000),
  people           integer not null default 1 check (people between 1 and 10),
  created_by       uuid,                 -- the host's user id, or the door-link session id
  created_by_kind  text not null default 'host' check (created_by_kind in ('host', 'staff')),
  created_by_name  text check (created_by_name is null or length(created_by_name) <= 80),
  order_id         uuid references public.reservations(id) on delete set null,
  payer_user_id    uuid,
  payer_access_hash text,
  canceled_at      timestamptz,
  expires_at       timestamptz not null default now() + interval '30 minutes',
  created_at       timestamptz not null default now()
);
create index if not exists door_charges_event_idx on public.door_charges (event_id, created_at desc);
create index if not exists door_charges_order_idx on public.door_charges (order_id) where order_id is not null;
alter table public.door_charges enable row level security;
revoke all on public.door_charges from public, anon, authenticated;
grant all on public.door_charges to service_role;

-- effective state of a charge
create or replace function public.door_charge_state(p_id uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.door_charges; paid integer; live integer;
begin
  select * into c from public.door_charges where id = p_id;
  if not found then return null; end if;
  if c.order_id is not null then
    select count(*) filter (where status = 'paid'),
           count(*) filter (where status = 'pending' and hold_until > now())
      into paid, live from public.ticket_seats where order_id = c.order_id;
    if paid > 0 then return 'paid'; end if;
  end if;
  if c.canceled_at is not null then return 'canceled'; end if;
  if c.expires_at <= now() and coalesce(live, 0) = 0 then return 'expired'; end if;
  if c.order_id is not null and coalesce(live, 0) > 0 then return 'paying'; end if;
  if c.expires_at <= now() then return 'expired'; end if;
  return 'open';
end $$;

create or replace function public.door_charge_json(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.door_charges; st text; admitted integer := 0; seats integer := 0; e record;
begin
  select * into c from public.door_charges where id = p_id;
  if not found then return null; end if;
  st := public.door_charge_state(c.id);
  if c.order_id is not null then
    select count(*), count(*) filter (where entry_state = 'in') into seats, admitted from public.ticket_seats where order_id = c.order_id;
  end if;
  select title, event_date into e from public.events where id = c.event_id;
  return jsonb_build_object('charge_id', c.id, 'token', c.token, 'event_id', c.event_id, 'title', e.title,
    'amount_cents', c.amount_cents, 'people', c.people, 'state', st, 'expires_at', c.expires_at, 'created_at', c.created_at,
    'created_by_kind', c.created_by_kind, 'created_by_name', c.created_by_name,
    'seats', seats, 'admitted', admitted);
end $$;

create or replace function public.door_charge_create(p_event_id uuid, p_amount_cents integer, p_people integer,
                                                     p_created_by uuid, p_kind text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; c public.door_charges;
begin
  if p_amount_cents is null or p_amount_cents < 50 or p_amount_cents > 100000 then raise exception 'validation: Amount is $0.50 to $1,000'; end if;
  if coalesce(p_people, 1) < 1 or coalesce(p_people, 1) > 10 then raise exception 'validation: 1 to 10 people'; end if;
  select id, title, status, removed_at, event_date, end_date into e from public.events where id = p_event_id;
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null then raise exception 'closed: This event is not open'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  insert into public.door_charges (event_id, amount_cents, people, created_by, created_by_kind, created_by_name)
  values (p_event_id, p_amount_cents, coalesce(p_people, 1), p_created_by, case when p_kind = 'staff' then 'staff' else 'host' end, left(p_name, 80))
  returning * into c;
  return public.door_charge_json(c.id);
end $$;

create or replace function public.door_charge_public(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.door_charges; e record;
begin
  if p_token is null or p_token !~ '^[0-9A-Za-z]{32}$' then return null; end if;
  select * into c from public.door_charges where token = p_token;
  if not found then return null; end if;
  select id, title, event_date, start_time into e from public.events where id = c.event_id;
  return jsonb_build_object('event_id', c.event_id, 'title', e.title, 'event_date', e.event_date, 'start_time', e.start_time,
    'amount_cents', c.amount_cents, 'people', c.people, 'state', public.door_charge_state(c.id), 'expires_at', c.expires_at);
end $$;

-- Guest starts paying. p_user_id (signed in) or p_access_hash (guest phone key) identifies the paying phone.
create or replace function public.door_charge_begin(p_token text, p_user_id uuid, p_access_hash text, p_name text default null, p_email text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.door_charges; e record; st text; o public.reservations; k integer; sid uuid; base integer; rem integer;
        taken integer; same boolean; grp text; ans jsonb; nm text;
begin
  if p_token is null or p_token !~ '^[0-9A-Za-z]{32}$' then raise exception 'not_found: This payment code is not valid'; end if;
  if p_user_id is null and (p_access_hash is null or p_access_hash !~ '^[0-9a-f]{64}$') then raise exception 'validation: Missing access key'; end if;
  select * into c from public.door_charges where token = p_token for update;
  if not found then raise exception 'not_found: This payment code is not valid'; end if;
  st := public.door_charge_state(c.id);
  if st = 'paid' then raise exception 'already_paid: This charge is already paid'; end if;
  if st = 'canceled' then raise exception 'closed: The door canceled this charge. Ask for a new code'; end if;
  if st = 'expired' then raise exception 'expired: This payment code expired. Ask the door for a new one'; end if;
  same := (c.payer_user_id is not null and c.payer_user_id = p_user_id) or (c.payer_access_hash is not null and c.payer_access_hash = p_access_hash);
  if c.order_id is not null and st = 'paying' then
    if not same then raise exception 'conflict: This charge is being paid on another phone'; end if;
    -- same phone retrying: hand back the same order (and give a guest phone its key again only if it matches, which it does)
    ans := public.tkt_book_answer(c.order_id, 'pay');
    return ans || jsonb_build_object('amount_cents', c.amount_cents, 'people', c.people, 'resumed', true);
  end if;
  if c.order_id is not null and not same and c.expires_at <= now() then
    raise exception 'expired: This payment code expired. Ask the door for a new one';
  end if;
  -- (a previous attempt whose hold ran out: start a fresh order for whoever is paying now, while the code itself is still valid)

  perform pg_advisory_xact_lock(hashtextextended('tkt:' || c.event_id::text, 0));
  select id, title, status, removed_at, rsvp_capacity, event_date, end_date into e from public.events where id = c.event_id for update;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' then raise exception 'closed: This event is not open'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = c.event_id and public.tkt_live(s.status, s.hold_until);
  if e.rsvp_capacity is not null and taken >= e.rsvp_capacity then raise exception 'full: This event is full'; end if;

  nm := left(coalesce(nullif(btrim(coalesce(p_name, '')), ''), 'Door guest'), 120);
  if c.people > 1 then grp := 'g_' || public.tkt_rand62(24); end if;
  perform set_config('he.tkt_sync', 'on', true);
  insert into public.reservations (event_id, name, email, party_size, user_id, access_key_hash, tier_id, tier_name, tier_price, pay_status, currency, group_token)
  values (c.event_id, nm, lower(coalesce(nullif(btrim(p_email), ''), 'pending-door-' || replace(c.id::text, '-', '') || '@guest.highenergy.invalid')),
          c.people, p_user_id, case when p_user_id is null then p_access_hash end, null, 'Door', c.amount_cents::numeric / 100, null, 'usd', grp)
  returning * into o;
  perform set_config('he.tkt_sync', 'off', true);
  base := c.amount_cents / c.people; rem := c.amount_cents % c.people;
  perform set_config('he.tkt_oversell', 'on', true);
  for k in 1..c.people loop
    insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, price_cents, discount_cents,
                                     status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
    values (o.id, 'event', c.event_id, k, c.people, null, 'Door', base + case when k = 1 then rem else 0 end, 0,
            'pending', false, now() + interval '35 minutes', p_user_id, p_user_id, nm);
  end loop;
  perform set_config('he.tkt_oversell', 'off', true);
  perform public.tkt_sync_order(o.id);
  update public.door_charges set order_id = o.id, payer_user_id = p_user_id,
         payer_access_hash = case when p_user_id is null then p_access_hash end where id = c.id;
  ans := public.tkt_book_answer(o.id, 'pay');
  return ans || jsonb_build_object('amount_cents', c.amount_cents, 'people', c.people, 'resumed', false);
end $$;

create or replace function public.door_charge_status(p_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select public.door_charge_json(p_id)
$$;

create or replace function public.door_charge_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.door_charges;
begin
  select * into c from public.door_charges where id = p_id for update;
  if not found then raise exception 'not_found: Charge not found'; end if;
  if public.door_charge_state(c.id) = 'paid' then raise exception 'already_paid: Already paid'; end if;
  update public.door_charges set canceled_at = coalesce(canceled_at, now()) where id = c.id;
  if c.order_id is not null then
    update public.ticket_seats set status = 'expired', hold_until = null, updated_at = now() where order_id = c.order_id and status = 'pending';
    perform public.tkt_sync_order(c.order_id);
  end if;
  return public.door_charge_json(c.id);
end $$;

-- Admit up to p_count paid, unused seats of this charge's order. Returns the charge plus how many were admitted now.
create or replace function public.door_charge_admit(p_id uuid, p_scanner uuid, p_count integer default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.door_charges; s record; n integer := 0; want integer;
begin
  select * into c from public.door_charges where id = p_id for update;
  if not found then raise exception 'not_found: Charge not found'; end if;
  if public.door_charge_state(c.id) <> 'paid' then raise exception 'not_paid: Not paid yet'; end if;
  want := coalesce(p_count, c.people);
  if want < 1 or want > 10 then raise exception 'validation: Bad count'; end if;
  for s in select id from public.ticket_seats where order_id = c.order_id and status = 'paid' and entry_state = 'never' order by seat_no for update loop
    exit when n >= want;
    perform public.tkt_admit_manual(p_scanner, s.id, null, null);
    n := n + 1;
  end loop;
  return public.door_charge_json(c.id) || jsonb_build_object('admitted_now', n);
end $$;

revoke all on function public.door_charge_state(uuid) from public, anon, authenticated;
revoke all on function public.door_charge_json(uuid) from public, anon, authenticated;
revoke all on function public.door_charge_create(uuid, integer, integer, uuid, text, text) from public, anon, authenticated;
revoke all on function public.door_charge_public(text) from public, anon, authenticated;
revoke all on function public.door_charge_begin(text, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.door_charge_status(uuid) from public, anon, authenticated;
revoke all on function public.door_charge_cancel(uuid) from public, anon, authenticated;
revoke all on function public.door_charge_admit(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.door_charge_state(uuid) to service_role;
grant execute on function public.door_charge_json(uuid) to service_role;
grant execute on function public.door_charge_create(uuid, integer, integer, uuid, text, text) to service_role;
grant execute on function public.door_charge_public(text) to service_role;
grant execute on function public.door_charge_begin(text, uuid, text, text, text) to service_role;
grant execute on function public.door_charge_status(uuid) to service_role;
grant execute on function public.door_charge_cancel(uuid) to service_role;
grant execute on function public.door_charge_admit(uuid, uuid, integer) to service_role;
