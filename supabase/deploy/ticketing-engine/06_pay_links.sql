-- Ticketing engine 6/7: pay links (admin-made invoice tickets). Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 05_legacy_wrappers.sql. The table is in 01; this adds its functions. Only an ADMIN creates a link (the API checks he_is_admin);
-- anyone pays one with an email and no account (no reserve). The money goes to the platform Stripe account; caps: $500 per payer per link.
-- A paid link's seats are ordinary ticket_seats (kind 'link'): the same QR, receipt page and (when admits_entry) door scanner.

do $pre$ begin
  if to_regclass('public.pay_links') is null or to_regprocedure('public.tkt_book_answer(uuid,text)') is null then raise exception 'run 01-05 first'; end if;
end $pre$;

create or replace function public.tkt_slugify(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select left(trim(both '-' from regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g')), 50)
$$;

create or replace function public.link_create(p_creator uuid, p_title text, p_description text, p_price_cents integer, p_quantity_total integer,
                                              p_max_per_payer integer, p_date date, p_expires_at timestamptz, p_admits_entry boolean, p_slug text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare base text; sl text; i integer := 1; l public.pay_links;
begin
  if p_creator is null then raise exception 'unauthorized: Sign in first'; end if;
  if p_title is null or length(btrim(p_title)) not between 1 and 120 then raise exception 'validation: Give it a title'; end if;
  if p_description is not null and length(p_description) > 1000 then raise exception 'validation: Description is up to 1000 characters'; end if;
  if p_price_cents is null or p_price_cents < 50 then raise exception 'validation: Price starts at $0.50'; end if;
  if p_price_cents > 50000 then raise exception 'validation: Up to $500 per ticket'; end if;
  if p_quantity_total is not null and p_quantity_total not between 1 and 10000 then raise exception 'validation: Quantity is 1 to 10000 (or unlimited)'; end if;
  if coalesce(p_max_per_payer, 2) not between 1 and 10 then raise exception 'validation: Max per payer is 1 to 10'; end if;
  if nullif(btrim(coalesce(p_slug, '')), '') is not null then
    sl := lower(btrim(p_slug));
    if sl !~ '^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$' then raise exception 'validation: The link name is 3-60 letters, numbers and dashes'; end if;
    if exists (select 1 from public.pay_links where slug = sl) then raise exception 'slug_taken: That link name is taken'; end if;
  else
    base := public.tkt_slugify(p_title);
    if length(base) < 3 then base := 'pay-' || lower(public.tkt_rand62(6)); end if;
    sl := base;
    while exists (select 1 from public.pay_links where slug = sl) loop i := i + 1; sl := base || '-' || i; end loop;
  end if;
  insert into public.pay_links (creator_id, slug, title, description, price_cents, quantity_total, max_per_payer, date, expires_at, admits_entry)
  values (p_creator, sl, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''), p_price_cents, p_quantity_total, coalesce(p_max_per_payer, 2),
          p_date, p_expires_at, coalesce(p_admits_entry, false))
  returning * into l;
  return jsonb_build_object('ok', true, 'link', public.tkt_link_ref(l.id));
end $$;

-- p_fields: any of title, description, price_cents, quantity_total, max_per_payer, date, expires_at, admits_entry
create or replace function public.link_update(p_link_id uuid, p_fields jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.pay_links; paid boolean;
begin
  select * into l from public.pay_links where id = p_link_id for update;
  if not found then raise exception 'not_found: Pay link not found'; end if;
  paid := exists (select 1 from public.ticket_seats where pay_link_id = l.id and status in ('paid', 'pending', 'refunded'));
  if p_fields ? 'price_cents' and (p_fields->>'price_cents')::integer is distinct from l.price_cents and paid then
    raise exception 'has_payments: The price can''t change after the first payment';
  end if;
  update public.pay_links set
    title = case when p_fields ? 'title' then btrim(p_fields->>'title') else title end,
    description = case when p_fields ? 'description' then nullif(btrim(coalesce(p_fields->>'description', '')), '') else description end,
    price_cents = case when p_fields ? 'price_cents' then (p_fields->>'price_cents')::integer else price_cents end,
    quantity_total = case when p_fields ? 'quantity_total' then (p_fields->>'quantity_total')::integer else quantity_total end,
    max_per_payer = case when p_fields ? 'max_per_payer' then (p_fields->>'max_per_payer')::integer else max_per_payer end,
    date = case when p_fields ? 'date' then (p_fields->>'date')::date else date end,
    expires_at = case when p_fields ? 'expires_at' then (p_fields->>'expires_at')::timestamptz else expires_at end,
    admits_entry = case when p_fields ? 'admits_entry' then coalesce((p_fields->>'admits_entry')::boolean, false) else admits_entry end,
    updated_at = now()
  where id = l.id;
  return jsonb_build_object('ok', true, 'link', public.tkt_link_ref(l.id));
exception when check_violation or invalid_text_representation or datetime_field_overflow or invalid_datetime_format then
  raise exception 'validation: Check the fields';
end $$;

create or replace function public.link_close(p_link_id uuid, p_reopen boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.pay_links set status = case when p_reopen then 'open' else 'closed' end, updated_at = now() where id = p_link_id;
  if not found then raise exception 'not_found: Pay link not found'; end if;
  return jsonb_build_object('ok', true, 'link', public.tkt_link_ref(p_link_id));
end $$;

create or replace function public.link_public(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare id uuid;
begin
  select l.id into id from public.pay_links l where l.slug = lower(btrim(coalesce(p_slug, '')));
  if id is null then raise exception 'not_found: Pay link not found'; end if;
  return jsonb_build_object('link', public.tkt_link_ref(id));
end $$;

-- Pay a link: an order of qty pending seats (35 min hold) for the email. p_access_hash = sha256 of the key the payer's browser keeps.
create or replace function public.link_book(p_slug text, p_qty integer, p_email text, p_name text, p_access_hash text, p_user_id uuid default null, p_idem text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.pay_links; lr jsonb; em text := lower(btrim(coalesce(p_email, ''))); nm text; mine integer; mine_cents integer; o public.reservations; i integer;
        idem text; prior public.reservations;
begin
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if p_qty is null or p_qty < 1 or p_qty > 10 then raise exception 'validation: Pick how many'; end if;
  if p_access_hash is null or p_access_hash !~ '^[0-9a-f]{64}$' then raise exception 'validation: Missing access key'; end if;
  nm := left(coalesce(nullif(btrim(coalesce(p_name, '')), ''), split_part(em, '@', 1)), 120);
  idem := case when p_idem is null or btrim(p_idem) = '' then null else 'link:' || em || ':' || left(btrim(p_idem), 64) end;
  if idem is not null then
    select * into prior from public.reservations where idem_key = idem for update;
    if found then
      -- the same payer retrying (a double tap, a reload): their newest browser key opens the ticket, while nothing is paid yet
      if not exists (select 1 from public.ticket_seats where order_id = prior.id and status in ('paid', 'refunded')) then
        update public.reservations set access_key_hash = p_access_hash where id = prior.id;
      end if;
      return public.tkt_book_answer(prior.id, 'pay');
    end if;
  end if;
  select * into l from public.pay_links where slug = lower(btrim(coalesce(p_slug, ''))) for update;
  if not found then raise exception 'not_found: Pay link not found'; end if;
  lr := public.tkt_link_ref(l.id);
  if lr->>'status' = 'closed' then raise exception 'closed: This link is closed'; end if;
  if lr->>'status' = 'expired' then raise exception 'expired: This link has expired'; end if;
  if lr->>'status' = 'sold_out' or (l.quantity_total is not null and (lr->>'quantity_left')::integer < p_qty) then
    raise exception 'sold_out: %', case when (lr->>'quantity_left')::integer > 0 then format('Only %s left', lr->>'quantity_left') else 'Sold out' end;
  end if;
  select count(*), coalesce(sum(t.price_cents), 0) into mine, mine_cents from public.ticket_seats t join public.reservations r on r.id = t.order_id
   where t.pay_link_id = l.id and lower(r.email) = em and public.tkt_live(t.status, t.hold_until);
  if mine + p_qty > l.max_per_payer then raise exception 'over_limit: Up to % per person', l.max_per_payer; end if;
  if mine_cents + p_qty * l.price_cents > 50000 then raise exception 'over_cap: Up to $500 per person on this link'; end if;
  perform set_config('he.tkt_sync', 'on', true);
  insert into public.reservations (kind, pay_link_id, event_id, name, email, party_size, user_id, tier_name, tier_price, pay_status, currency, access_key_hash, idem_key)
  values ('link', l.id, null, nm, em, p_qty, p_user_id, l.title, l.price_cents::numeric / 100, 'pending', l.currency, p_access_hash, idem)
  returning * into o;
  perform set_config('he.tkt_sync', 'off', true);
  for i in 1..p_qty loop
    insert into public.ticket_seats (order_id, kind, pay_link_id, seat_no, seat_count, tier_name, tier_notes, price_cents, discount_cents, status,
                                     hold_until, holder_id, original_holder_id, holder_name)
    values (o.id, 'link', l.id, i, p_qty, l.title, left(l.description, 200), l.price_cents, 0, 'pending', now() + interval '35 minutes', p_user_id, p_user_id, nm);
  end loop;
  perform public.tkt_sync_order(o.id);
  return public.tkt_book_answer(o.id, 'pay');
end $$;

create or replace function public.link_mine() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'totals', jsonb_build_object(
       'paid_cents', (select coalesce(sum(paid_cents), 0) from public.ticket_seats where kind = 'link' and status in ('paid', 'refunded')),
       'sold', (select count(*) from public.ticket_seats where kind = 'link' and status = 'paid'),
       'refunded_cents', (select coalesce(sum(refunded_cents), 0) from public.ticket_seats where kind = 'link')),
    'links', coalesce((select jsonb_agg(public.tkt_link_ref(l.id) || jsonb_build_object(
                 'paid_count', (select count(*) from public.ticket_seats t where t.pay_link_id = l.id and t.status = 'paid'),
                 'paid_cents', (select coalesce(sum(t.paid_cents - t.refunded_cents), 0) from public.ticket_seats t where t.pay_link_id = l.id and t.status in ('paid', 'refunded')))
               order by l.created_at desc) from public.pay_links l), '[]'::jsonb))
$$;

create or replace function public.link_payments(p_link_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.pay_links where id = p_link_id) then raise exception 'not_found: Pay link not found'; end if;
  return jsonb_build_object('link', public.tkt_link_ref(p_link_id),
    'payments', coalesce((select jsonb_agg(x.j order by x.at desc) from (
        select r.created_at at, jsonb_build_object('order_id', r.id, 'payer_short', public.tkt_short_name(r.name), 'email', r.email,
                 'qty', count(t.*), 'amount_cents', sum(t.paid_cents) filter (where t.status in ('paid', 'refunded')),
                 'status', case when bool_or(public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) = 'pending') then 'confirming'
                                when bool_and(t.status = 'refunded') then 'refunded' else 'paid' end,
                 'paid_at', max(t.paid_at), 'seat_ids', jsonb_agg(t.id order by t.seat_no), 'view_id', min(t.view_id) filter (where t.seat_no = 1)) j
          from public.reservations r join public.ticket_seats t on t.order_id = r.id
         where r.pay_link_id = p_link_id and public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) <> 'expired'
         group by r.id) x), '[]'::jsonb));
end $$;

-- explicit names: other public.link_* functions (link_event_series, link_import_item_event) belong to other features and keep their grants
do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('link_create', 'link_update', 'link_close', 'link_public', 'link_book', 'link_mine', 'link_payments', 'tkt_slugify') loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $grants$;
