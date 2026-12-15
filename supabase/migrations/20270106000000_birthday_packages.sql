-- Birthday packages (party packages): database update. NOT APPLIED. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Needs the ticketing engine files 01-12 (10_party_requests.sql and 11/12 tier quantity are already in prod). Independent of featured events.
--
-- What it does (everything is service-role only except package_invite_preview, which returns a first name and a flyer for one OPEN invite token):
--   1. party_requests becomes the record of both kinds: kind custom (the 5+ guest quote, as before) or package (a Birthday Package booking).
--      New columns: tier, order, stage, due date, honoree, party labels, amount, fee (0), photo keys (private bucket), flyer draft / approved flyer.
--   2. party_uploads: a note of each photo upload so a never-booked upload is deleted after 24 hours.
--   3. he_business_days_before / _after (Mon to Fri, no holidays) for the cutoff and the "ready by" date.
--   4. tkt_party_book: books a package (one order, N seats, one Stripe line, split evenly) with the cutoff, per-night limit and per-person limit
--      enforced in the database. tkt_book is NOT changed.
--   5. A trigger on ticket_seats refuses a package tier's seats from any path but tkt_party_book (he_party_seat_guard); another moves a package from awaiting_payment to processing when its seats are paid (and sets the due date), to cancelled
--      when the hold expires, and to refunded on a refund. It only touches package rows.
--   6. Reads and stage changes: tkt_party_mine, tkt_party_event_list, tkt_party_get, tkt_party_flyer_send, tkt_party_host_decide, tkt_party_cancel,
--      tkt_party_label, tkt_party_extend_offer (an invite lasts until the night starts), tkt_party_claim_info, package_invite_preview,
--      tkt_party_upload_note, tkt_party_sweep (+ _done). tkt_party_requests (the admin list) gets the new fields.
-- Undo: undo/birthday_packages_undo.sql (package rows are deleted: export them first).

------------------------------------------------------------------------------------------------------------------------------
-- 1. party_requests: both kinds
------------------------------------------------------------------------------------------------------------------------------
alter table public.party_requests
  add column if not exists kind text not null default 'custom',
  add column if not exists tier_id text,
  add column if not exists reservation_id uuid,
  add column if not exists stage text,
  add column if not exists paid_at timestamptz,
  add column if not exists due_by date,
  add column if not exists honoree_name text,
  add column if not exists honoree_birthday date,
  add column if not exists party_names jsonb,
  add column if not exists amount_cents integer,
  add column if not exists fee_cents integer not null default 0,
  add column if not exists livemode boolean,
  add column if not exists consent_at timestamptz,
  add column if not exists photo_key text,
  add column if not exists photo_thumb_key text,
  add column if not exists photo_name text,
  add column if not exists photo_mime text,
  add column if not exists photo_bytes bigint,
  add column if not exists photo_w integer,
  add column if not exists photo_h integer,
  add column if not exists photo_deleted_at timestamptz,
  add column if not exists flyer_draft_url text,
  add column if not exists flyer_by uuid,
  add column if not exists flyer_sent_at timestamptz,
  add column if not exists host_note text,
  add column if not exists flyer_media_id uuid,
  add column if not exists flyer_url text;

do $c$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_kind_check') then
    alter table public.party_requests add constraint party_requests_kind_check check (kind in ('custom', 'package'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_stage_check') then
    alter table public.party_requests add constraint party_requests_stage_check
      check (stage is null or stage in ('awaiting_payment', 'processing', 'flyer_review', 'live', 'cancelled', 'refunded'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_reservation_fkey') then
    alter table public.party_requests add constraint party_requests_reservation_fkey foreign key (reservation_id) references public.reservations(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_flyer_media_fkey') then
    alter table public.party_requests add constraint party_requests_flyer_media_fkey foreign key (flyer_media_id) references public.event_media(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_fee_check') then
    alter table public.party_requests add constraint party_requests_fee_check check (fee_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_honoree_len') then
    alter table public.party_requests add constraint party_requests_honoree_len check (honoree_name is null or length(honoree_name) <= 80);
  end if;
  -- custom quotes keep 5 to 500 guests; a package is 1 to 10 (one order is at most 10 seats)
  alter table public.party_requests drop constraint if exists party_requests_guests_check;
  alter table public.party_requests add constraint party_requests_guests_check
    check ((kind = 'custom' and guests between 5 and 500) or (kind = 'package' and guests between 1 and 10));
end $c$;
create unique index if not exists party_requests_reservation_key on public.party_requests (reservation_id) where reservation_id is not null;
create index if not exists party_requests_event_kind_idx on public.party_requests (event_id, kind, stage);
create index if not exists party_requests_user_pkg_idx on public.party_requests (user_id, created_at desc) where kind = 'package';

-- 2. uploads that have not been booked yet (private photo keys)
create table if not exists public.party_uploads (
  key        text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  claimed    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists party_uploads_open_idx on public.party_uploads (created_at) where not claimed;
alter table public.party_uploads enable row level security;
revoke all on public.party_uploads from public, anon, authenticated;

------------------------------------------------------------------------------------------------------------------------------
-- 3. business days (Monday to Friday; no holidays)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_business_days_before(p_day date, p_n integer)
returns date language plpgsql immutable set search_path = public, pg_temp as $$
declare d date := p_day; c integer := 0;
begin
  if p_day is null or p_n is null or p_n < 0 or p_n > 30 then return null; end if;
  while c < p_n loop
    d := d - 1;
    if extract(isodow from d) < 6 then c := c + 1; end if;
  end loop;
  return d;
end $$;

create or replace function public.he_business_days_after(p_day date, p_n integer)
returns date language plpgsql immutable set search_path = public, pg_temp as $$
declare d date := p_day; c integer := 0;
begin
  if p_day is null or p_n is null or p_n < 0 or p_n > 30 then return null; end if;
  while c < p_n loop
    d := d + 1;
    if extract(isodow from d) < 6 then c := c + 1; end if;
  end loop;
  return d;
end $$;

-- stage -> the old three-state status the admin tabs use (new | quoted | closed)
create or replace function public.he_party_status(p_stage text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_stage when 'awaiting_payment' then 'new' when 'processing' then 'new' when 'flyer_review' then 'quoted' else 'closed' end
$$;

-- the last day bookings are taken: 2 business days before the event's first day (the day is over at 11:59 PM Detroit time)
create or replace function public.he_party_cutoff(p_event_date timestamptz)
returns date language sql immutable set search_path = public, pg_temp as $$
  select public.he_business_days_before(public.he_event_day(p_event_date), 2)
$$;

------------------------------------------------------------------------------------------------------------------------------
-- 4. tkt_party_book
------------------------------------------------------------------------------------------------------------------------------
-- p_party: { honoree_name, honoree_birthday (YYYY-MM-DD), names: [label for entry 2, entry 3, ...], note, consent: true,
--            photo: { key, thumb_key, name, mime, bytes, w, h } }
-- -> tkt_book_answer(order, 'pay') + { party_id, cutoff, due_by_hint }
create or replace function public.tkt_party_book(p_event_id uuid, p_user_id uuid, p_tier_id text, p_name text, p_email text, p_party jsonb,
                                                 p_idem text default null, p_livemode boolean default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e record; nm text := btrim(coalesce(p_name, '')); em text := lower(btrim(coalesce(p_email, ''))); idem text; prior public.reservations;
        recent integer; tq jsonb; t jsonb; pkg jsonb; needs jsonb; n integer; price integer; base integer; cut date; today date; mine integer; taken integer;
        lim integer; used integer; have integer; o public.reservations; pr public.party_requests; i integer; sid uuid;
        hon text; bday date; ph jsonb; pkey text; tkey text; names jsonb := '{}'::jsonb; nt text; lbl text; idx integer; v jsonb; seat_price integer;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if nm = '' or length(nm) > 120 then raise exception 'validation: Enter your name'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 254 then raise exception 'validation: Enter a valid email'; end if;
  if jsonb_typeof(p_party) is distinct from 'object' then raise exception 'validation: Fill in the birthday details'; end if;
  idem := case when p_idem is null or btrim(p_idem) = '' then null else p_user_id::text || ':' || left(btrim(p_idem), 64) end;
  if idem is not null then
    select * into prior from public.reservations where idem_key = idem;
    if found then
      select * into pr from public.party_requests where reservation_id = prior.id;
      return public.tkt_book_answer(prior.id, 'pay') || jsonb_build_object('party_id', pr.id);
    end if;
  end if;
  select count(*) into recent from public.reservations where user_id = p_user_id and created_at > now() - interval '1 minute';
  if recent >= 5 then raise exception 'rate_limited: Too many at once. Try again in a minute'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tkt:' || p_event_id::text, 0));
  select id, title, status, removed_at, rsvp_enabled, rsvp_capacity, event_date, end_date, ticket_pricing_tiers, ticket_tier_quantities, sell_tickets
    into e from public.events where id = p_event_id for update;
  if not found then raise exception 'not_found: Event not found'; end if;
  if e.removed_at is not null or coalesce(e.status, 'active') <> 'active' or e.rsvp_enabled is not true then raise exception 'closed: Bookings are not open for this event'; end if;
  if public.tkt_event_ended(e.event_date, e.end_date) then raise exception 'closed: This event has passed'; end if;
  if e.sell_tickets is not true then raise exception 'closed: Ticket sales are off for this event'; end if;
  -- the tier, read from THIS database (never a browser price) and its package block
  tq := public.tkt_tier_pick(e.ticket_pricing_tiers, p_tier_id);
  if tq is null then raise exception 'validation: That package changed. Pick again'; end if;
  select x.v into t from jsonb_array_elements(e.ticket_pricing_tiers) as x(v) where jsonb_typeof(x.v) = 'object' and x.v->>'id' = btrim(p_tier_id) limit 1;
  pkg := t->'package';
  if jsonb_typeof(pkg) is distinct from 'object' then raise exception 'validation: That ticket is not a package'; end if;
  begin n := (pkg->>'seats')::integer; exception when others then n := null; end;
  if n is null or n < 1 or n > 10 then raise exception 'validation: That package is not set up right'; end if;
  price := coalesce((tq->>'price_cents')::integer, 0);
  if price < 50 then raise exception 'validation: Card payments start at $0.50'; end if;
  -- the cutoff: 11:59 PM Detroit time on the 2nd business day before the first day
  cut := public.he_party_cutoff(e.event_date); today := (now() at time zone 'America/Detroit')::date;
  if today > cut then raise exception 'closed: Bookings closed %', to_char(cut, 'Dy, Mon FMDD'); end if;
  -- one per person (the tier's own "Per person", default 1)
  select count(*) into have from public.party_requests r
   where r.kind = 'package' and r.event_id = p_event_id and r.user_id = p_user_id and r.tier_id = btrim(p_tier_id) and r.stage in ('awaiting_payment', 'processing', 'flyer_review', 'live')
     and exists (select 1 from public.ticket_seats s where s.order_id = r.reservation_id and public.tkt_live(s.status, s.hold_until));
  if have >= coalesce(nullif(t->>'max_per_person', '')::integer, 1) then raise exception 'over_limit: You already booked this package'; end if;
  -- what the form must carry
  needs := case when jsonb_typeof(pkg->'needs') = 'object' then pkg->'needs' else '{}'::jsonb end;
  hon := nullif(btrim(coalesce(p_party->>'honoree_name', '')), '');
  if hon is not null and length(hon) > 80 then raise exception 'validation: Keep the name under 80 characters'; end if;
  if hon is null and coalesce(needs->>'honoree', 'true') <> 'false' then raise exception 'validation: Enter who is celebrating'; end if;
  begin bday := nullif(btrim(coalesce(p_party->>'honoree_birthday', '')), '')::date; exception when others then raise exception 'validation: Enter a valid birthday'; end;
  if bday is null and needs->>'birthday' = 'true' then raise exception 'validation: Enter the birthday'; end if;
  ph := case when jsonb_typeof(p_party->'photo') = 'object' then p_party->'photo' else null end;
  pkey := ph->>'key'; tkey := ph->>'thumb_key';
  if pkey is null and coalesce(needs->>'photo', 'true') <> 'false' then raise exception 'validation: Add the photo for the flyer'; end if;
  if pkey is not null then
    if p_party->>'consent' is distinct from 'true' then raise exception 'validation: Tick the box to confirm you may share this photo'; end if;
    if pkey !~ ('^party/' || p_user_id::text || '/[A-Za-z0-9._-]{8,120}$') or (tkey is not null and tkey !~ ('^party/' || p_user_id::text || '/[A-Za-z0-9._-]{8,120}$')) then
      raise exception 'validation: That photo upload is not valid. Add it again';
    end if;
    if not exists (select 1 from public.party_uploads u where u.key = pkey and u.user_id = p_user_id and not u.claimed)
       or (tkey is not null and not exists (select 1 from public.party_uploads u where u.key = tkey and u.user_id = p_user_id and not u.claimed)) then
      raise exception 'validation: That photo upload is not valid. Add it again';
    end if;
  end if;
  nt := nullif(btrim(coalesce(p_party->>'note', '')), '');
  if nt is not null and length(nt) > 1000 then raise exception 'validation: Keep the note under 1000 characters'; end if;
  if jsonb_typeof(p_party->'names') = 'array' then
    idx := 1;
    for v in select x from jsonb_array_elements(p_party->'names') x loop
      idx := idx + 1;
      exit when idx > n;
      lbl := nullif(btrim(coalesce(v #>> '{}', '')), '');
      if lbl is not null then names := names || jsonb_build_object(idx::text, left(lbl, 40)); end if;
    end loop;
  end if;
  if needs->>'names' = 'true' and he_jsonb_keys(names) < n - 1 then raise exception 'validation: Add a name for each guest'; end if;
  -- limits: the 10 seats per account, the event's spots, the tier's own quantity
  select count(*) into mine from public.ticket_seats s where s.event_id = p_event_id and s.holder_id = p_user_id and public.tkt_live(s.status, s.hold_until);
  if mine + n > 10 then raise exception 'conflict: Up to 10 tickets per event'; end if;
  select count(*) into taken from public.ticket_seats s where s.event_id = p_event_id and public.tkt_live(s.status, s.hold_until);
  if e.rsvp_capacity is not null and taken + n > e.rsvp_capacity then
    raise exception 'full: %', case when taken >= e.rsvp_capacity then 'This event is full' else 'Not enough spots left' end;
  end if;
  lim := public.tkt_tier_limit(e.ticket_pricing_tiers, e.ticket_tier_quantities, btrim(p_tier_id));
  if lim is not null then
    used := public.tkt_tier_taken(p_event_id, btrim(p_tier_id));
    if used + n > lim then raise exception 'tier_sold_out: %', public.tkt_tier_sold_out_msg(coalesce(tq->>'name', ''), used >= lim); end if;
  end if;
  perform set_config('he.tkt_sync', 'on', true);
  insert into public.reservations (event_id, name, email, party_size, user_id, tier_id, tier_name, tier_price, tier_notes, pay_status, currency, idem_key)
  values (p_event_id, nm, em, n, p_user_id, tq->>'id', tq->>'name', price::numeric / 100, tq->>'notes', null, 'usd', idem) returning * into o;
  perform set_config('he.tkt_sync', 'off', true);
  base := price / n;
  perform set_config('he.party_book', 'on', true);                 -- the guard below lets only this function mint seats of a package tier
  for i in 1..n loop
    seat_price := base + case when i = 1 then price - base * n else 0 end;     -- the remainder goes on entry 1
    insert into public.ticket_seats (order_id, kind, event_id, seat_no, seat_count, tier_id, tier_name, tier_notes, price_cents, discount_cents,
                                     status, from_reserve, hold_until, holder_id, original_holder_id, holder_name)
    values (o.id, 'event', p_event_id, i, n, tq->>'id', tq->>'name', tq->>'notes', seat_price, 0, 'pending', false, now() + interval '35 minutes', p_user_id, p_user_id, nm)
    returning id into sid;
  end loop;
  perform set_config('he.party_book', 'off', true);
  perform public.tkt_sync_order(o.id);
  insert into public.party_requests (event_id, user_id, name, email, guests, note, kind, tier_id, reservation_id, stage, status, honoree_name, honoree_birthday,
                                     party_names, amount_cents, fee_cents, livemode, consent_at, photo_key, photo_thumb_key, photo_name, photo_mime, photo_bytes, photo_w, photo_h)
  values (p_event_id, p_user_id, nm, em, n, nt, 'package', tq->>'id', o.id, 'awaiting_payment', 'new', hon, bday, nullif(names, '{}'::jsonb), price, 0, p_livemode,
          case when pkey is not null then now() end, pkey, tkey, left(nullif(btrim(coalesce(ph->>'name', '')), ''), 120), left(nullif(btrim(coalesce(ph->>'mime', '')), ''), 60),
          case when (ph->>'bytes') ~ '^[0-9]{1,9}$' then (ph->>'bytes')::bigint end,
          case when (ph->>'w') ~ '^[0-9]{1,5}$' then (ph->>'w')::integer end, case when (ph->>'h') ~ '^[0-9]{1,5}$' then (ph->>'h')::integer end)
  returning * into pr;
  if pkey is not null then update public.party_uploads set claimed = true where key in (pkey, coalesce(tkey, pkey)) and user_id = p_user_id; end if;
  return public.tkt_book_answer(o.id, 'pay') || jsonb_build_object('party_id', pr.id, 'cutoff', cut);
end $$;

create or replace function public.he_jsonb_keys(p jsonb)
returns integer language sql immutable set search_path = public, pg_temp as $$ select count(*)::integer from jsonb_object_keys(coalesce(p, '{}'::jsonb)) $$;

------------------------------------------------------------------------------------------------------------------------------
-- 5. the seats' status moves the package (paid -> processing + due date, expired -> cancelled, refunded -> refunded)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_party_seat_status()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare pr public.party_requests; ev record; paid_day date; due date; last_day date;
begin
  select * into pr from public.party_requests where reservation_id = new.order_id and kind = 'package';
  if not found then return new; end if;
  if new.status in ('paid', 'free') and pr.stage = 'awaiting_payment' then
    select event_date into ev from public.events where id = pr.event_id;
    paid_day := (now() at time zone 'America/Detroit')::date;
    due := least(public.he_business_days_after(paid_day, 2), public.he_event_day(ev.event_date));
    update public.party_requests set stage = 'processing', status = 'new', paid_at = now(), due_by = greatest(due, paid_day), updated_at = now() where id = pr.id;
  elsif new.status in ('expired', 'void') and pr.stage = 'awaiting_payment' then
    if not exists (select 1 from public.ticket_seats s where s.order_id = new.order_id and public.tkt_live(s.status, s.hold_until)) then
      update public.party_requests set stage = 'cancelled', status = 'closed', updated_at = now() where id = pr.id;
    end if;
  elsif new.status = 'refunded' and pr.stage in ('processing', 'flyer_review', 'live') then
    if not exists (select 1 from public.ticket_seats s where s.order_id = new.order_id and s.status in ('paid', 'free', 'comp')) then
      update public.party_requests set stage = 'refunded', status = 'closed', updated_at = now() where id = pr.id;
      if pr.flyer_media_id is not null then delete from public.event_media where id = pr.flyer_media_id; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists he_party_seat_status on public.ticket_seats;
create trigger he_party_seat_status after update of status on public.ticket_seats
  for each row when (new.status is distinct from old.status) execute function public.he_party_seat_status();

------------------------------------------------------------------------------------------------------------------------------
-- 5b. a package tier can only be booked through tkt_party_book (not tkt_book, the legacy wrappers or a pay link): the seats of a package
-- tier need the party record, the cutoff and the split price. tkt_party_book sets he.party_book for its own seat inserts.
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_party_seat_guard()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.tier_id is null or new.kind is distinct from 'event' or coalesce(current_setting('he.party_book', true), '') = 'on' then return new; end if;
  if exists (select 1 from public.events e where e.id = new.event_id and jsonb_typeof(e.ticket_pricing_tiers) = 'array'
               and exists (select 1 from jsonb_array_elements(e.ticket_pricing_tiers) t where jsonb_typeof(t) = 'object' and t->>'id' = new.tier_id and jsonb_typeof(t->'package') = 'object')) then
    raise exception 'validation: Book this with the birthday package form';
  end if;
  return new;
end $$;
drop trigger if exists he_party_seat_guard on public.ticket_seats;
create trigger he_party_seat_guard before insert on public.ticket_seats for each row execute function public.he_party_seat_guard();

------------------------------------------------------------------------------------------------------------------------------
-- 6. reads
------------------------------------------------------------------------------------------------------------------------------
-- one package, as the host sees it (no storage keys, no emails): entries, offers, flyer state
create or replace function public.tkt_party_json(p_id uuid, p_full boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.party_requests; e jsonb; seats jsonb; ref text; fl text;
begin
  select * into r from public.party_requests where id = p_id and kind = 'package';
  if not found then return null; end if;
  e := public.tkt_event_ref(r.event_id);
  select coalesce(jsonb_agg(jsonb_build_object(
           'seat_id', s.id, 'seat_no', s.seat_no, 'status', public.tkt_eff_status(s.status, s.hold_until, s.from_reserve),
           'label', r.party_names->>(s.seat_no::text),
           'state', case when s.holder_id is distinct from r.user_id then 'claimed'
                         when x.status = 'offered' and x.expires_at > now() then 'offered' else 'mine' end,
           'claimed_name', case when s.holder_id is distinct from r.user_id then public.tkt_short_name(s.holder_name) end,
           'expires_at', case when x.status = 'offered' and x.expires_at > now() then x.expires_at end,
           'entered', s.entry_state <> 'never',
           'view_id', case when s.holder_id = r.user_id then s.view_id end) order by s.seat_no), '[]'::jsonb)
    into seats
    from public.ticket_seats s
    left join lateral (select t.status, t.expires_at from public.ticket_transfers t where t.seat_id = s.id order by t.created_at desc limit 1) x on true
   where s.order_id = r.reservation_id;
  fl := case when r.stage = 'live' then 'live' when r.stage = 'flyer_review' then 'review' else 'none' end;
  return jsonb_build_object('id', r.id, 'event', e, 'stage', r.stage, 'status', r.status, 'tier_id', r.tier_id, 'guests', r.guests,
           'honoree_name', r.honoree_name, 'honoree_birthday', r.honoree_birthday, 'amount_cents', r.amount_cents, 'fee_cents', r.fee_cents, 'livemode', r.livemode,
           'paid_at', r.paid_at, 'due_by', r.due_by, 'created_at', r.created_at, 'host_note', r.host_note,
           'flyer', jsonb_build_object('state', fl, 'url', case when r.stage = 'live' then r.flyer_url when r.stage = 'flyer_review' then r.flyer_draft_url end),
           'has_photo', r.photo_key is not null and r.photo_deleted_at is null, 'photo_name', r.photo_name, 'seats', seats,
           'order_id', r.reservation_id, 'cutoff', public.he_party_cutoff((e->>'event_date')::timestamptz));
end $$;

create or replace function public.tkt_party_mine(p_user_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(public.tkt_party_json(x.id) order by x.created_at desc), '[]'::jsonb)
    from (select r.id, r.created_at from public.party_requests r
           where r.kind = 'package' and r.user_id = p_user_id and r.stage in ('processing', 'flyer_review', 'live', 'awaiting_payment')
             and (r.stage <> 'awaiting_payment' or exists (select 1 from public.ticket_seats s where s.order_id = r.reservation_id and public.tkt_live(s.status, s.hold_until)))
           order by r.created_at desc limit 20) x
$$;

-- the promoter's list for one event (the API checked he_can_manage). Emails are included for the manager.
create or replace function public.tkt_party_event_list(p_event_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(public.tkt_party_json(r.id) || jsonb_build_object('buyer', jsonb_build_object('name', r.name, 'email', r.email), 'note', r.note,
           'consent', r.consent_at is not null, 'overdue', r.stage = 'processing' and r.due_by < (now() at time zone 'America/Detroit')::date)
           order by case r.stage when 'processing' then 0 when 'flyer_review' then 1 else 2 end, r.due_by nulls last, r.created_at desc), '[]'::jsonb)
    from public.party_requests r where r.kind = 'package' and r.event_id = p_event_id and r.stage in ('processing', 'flyer_review', 'live', 'cancelled', 'refunded')
$$;

-- the few fields the API needs to authorise a photo download or a stage change
create or replace function public.tkt_party_get(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', r.id, 'event_id', r.event_id, 'user_id', r.user_id, 'stage', r.stage, 'kind', r.kind, 'honoree_name', r.honoree_name,
           'photo_key', case when r.photo_deleted_at is null then r.photo_key end, 'photo_thumb_key', case when r.photo_deleted_at is null then r.photo_thumb_key end,
           'photo_name', r.photo_name, 'photo_mime', r.photo_mime, 'livemode', r.livemode, 'reservation_id', r.reservation_id)
    from public.party_requests r where r.id = p_id
$$;

-- the admin list (replaces the 10_party_requests.sql body; same signature, same fields, plus the package fields)
create or replace function public.tkt_party_requests(p_status text default null)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'status', r.status, 'guests', r.guests, 'note', r.note, 'admin_note', r.admin_note, 'name', r.name, 'email', r.email,
           'created_at', r.created_at, 'kind', r.kind, 'stage', r.stage, 'honoree_name', r.honoree_name, 'due_by', r.due_by, 'livemode', r.livemode,
           'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'start_time', e.start_time))
           order by r.created_at desc), '[]'::jsonb)
    from public.party_requests r join public.events e on e.id = r.event_id
   where (p_status is null or r.status = p_status) and (r.kind = 'custom' or r.stage <> 'awaiting_payment')
$$;

------------------------------------------------------------------------------------------------------------------------------
-- 7. stage changes
------------------------------------------------------------------------------------------------------------------------------
-- the promoter (or an admin; the API checked) sends the finished flyer to the host
create or replace function public.tkt_party_flyer_send(p_id uuid, p_actor uuid, p_url text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests; u text := btrim(coalesce(p_url, ''));
begin
  if u !~ '^https://[A-Za-z0-9.-]+/[^\s]+$' or length(u) > 500 then raise exception 'validation: Upload the finished flyer first'; end if;
  select * into r from public.party_requests where id = p_id and kind = 'package' for update;
  if not found then raise exception 'not_found: Booking not found'; end if;
  if r.stage not in ('processing', 'flyer_review') then raise exception 'conflict: This booking is not waiting for a flyer'; end if;
  update public.party_requests set stage = 'flyer_review', status = public.he_party_status('flyer_review'), flyer_draft_url = u, flyer_by = p_actor, flyer_sent_at = now(),
         host_note = null, updated_at = now() where id = p_id;
  return public.tkt_party_json(p_id);
end $$;

-- the host approves (the flyer goes on the event) or asks for a change (back to processing with a note)
create or replace function public.tkt_party_host_decide(p_id uuid, p_user_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests; mid uuid; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into r from public.party_requests where id = p_id and kind = 'package' for update;
  if not found or r.user_id is distinct from p_user_id then raise exception 'not_found: Booking not found'; end if;
  if r.stage <> 'flyer_review' or r.flyer_draft_url is null then raise exception 'conflict: There is no flyer waiting for your OK'; end if;
  if p_approve then
    insert into public.event_media (event_id, media_type, url, category, title, caption, status, source, is_flyer, uploaded_by, sort_order)
    values (r.event_id, 'image', r.flyer_draft_url, 'birthday', left('Birthday for ' || coalesce(r.honoree_name, 'a guest'), 120), left('Birthday for ' || coalesce(r.honoree_name, 'a guest'), 200),
            'approved', 'party_flyer', false, coalesce(r.flyer_by, p_user_id), 50) returning id into mid;
    update public.party_requests set stage = 'live', status = public.he_party_status('live'), flyer_media_id = mid, flyer_url = r.flyer_draft_url, host_note = null, updated_at = now() where id = p_id;
  else
    if nt is null then raise exception 'validation: Say what to change'; end if;
    if length(nt) > 500 then raise exception 'validation: Keep the note under 500 characters'; end if;
    update public.party_requests set stage = 'processing', status = public.he_party_status('processing'), flyer_draft_url = null, flyer_sent_at = null, host_note = nt, updated_at = now() where id = p_id;
  end if;
  return public.tkt_party_json(p_id);
end $$;

-- the promoter / an admin closes a booking they will not make a flyer for (seats are untouched; a refund is a separate admin action)
create or replace function public.tkt_party_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests;
begin
  select * into r from public.party_requests where id = p_id and kind = 'package' for update;
  if not found then raise exception 'not_found: Booking not found'; end if;
  if r.stage not in ('processing', 'flyer_review', 'live') then raise exception 'conflict: This booking is already closed'; end if;
  if r.flyer_media_id is not null then delete from public.event_media where id = r.flyer_media_id; end if;
  update public.party_requests set stage = 'cancelled', status = 'closed', flyer_media_id = null, updated_at = now() where id = p_id;
  return public.tkt_party_json(p_id);
end $$;

-- the host's label for an entry ("For Jasmine"), entries 2 and up
create or replace function public.tkt_party_label(p_id uuid, p_user_id uuid, p_seat_no integer, p_label text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests; l text := nullif(btrim(coalesce(p_label, '')), '');
begin
  select * into r from public.party_requests where id = p_id and kind = 'package' and user_id = p_user_id for update;
  if not found then raise exception 'not_found: Booking not found'; end if;
  if p_seat_no is null or p_seat_no < 2 or p_seat_no > r.guests then raise exception 'validation: Pick an entry to name'; end if;
  if l is not null and length(l) > 40 then raise exception 'validation: Keep the name under 40 characters'; end if;
  update public.party_requests set party_names = case when l is null then nullif(coalesce(party_names, '{}'::jsonb) - p_seat_no::text, '{}'::jsonb)
                                                      else coalesce(party_names, '{}'::jsonb) || jsonb_build_object(p_seat_no::text, l) end, updated_at = now() where id = p_id;
  return public.tkt_party_json(p_id);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 8. invites
------------------------------------------------------------------------------------------------------------------------------
-- a package entry's invite lasts until the night starts (not the usual 48 hours). Called by the API right after tkt_transfer_offer.
create or replace function public.tkt_party_extend_offer(p_seat_id uuid)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare ev record; until_at timestamptz; res timestamptz;
begin
  if not exists (select 1 from public.ticket_seats s join public.party_requests r on r.reservation_id = s.order_id and r.kind = 'package' where s.id = p_seat_id) then return null; end if;
  select e.starts_at, e.event_date, coalesce(e.event_tz, 'America/Detroit') tz into ev
    from public.ticket_seats s join public.events e on e.id = s.event_id where s.id = p_seat_id;
  until_at := coalesce(ev.starts_at, ((public.he_event_day(ev.event_date) + 1)::timestamp) at time zone ev.tz);
  update public.ticket_transfers set expires_at = greatest(expires_at, until_at) where seat_id = p_seat_id and status = 'offered' and expires_at > now() returning expires_at into res;
  return res;
end $$;

-- the invite behind a claim token (service role): null when the seat is not a package entry
create or replace function public.tkt_party_claim_info(p_token text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('package', true, 'honoree_first', left(split_part(btrim(coalesce(r.honoree_name, '')), ' ', 1), 40),
           'label', r.party_names->>(s.seat_no::text), 'seat_no', s.seat_no, 'seat_count', s.seat_count, 'party_id', r.id,
           'flyer_url', case when r.stage = 'live' then r.flyer_url end, 'event_id', r.event_id,
           'open', x.status = 'offered' and x.expires_at > now() and s.entry_state = 'never')
    from public.ticket_transfers x join public.ticket_seats s on s.id = x.seat_id join public.party_requests r on r.reservation_id = s.order_id and r.kind = 'package'
   where x.claim_token = btrim(coalesce(p_token, ''))
$$;

-- for link previews (anon): ONLY for an open invite, only the honoree's first name, the live flyer and the event's public facts
create or replace function public.package_invite_preview(p_token text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('honoree_first', i->>'honoree_first', 'flyer_url', i->'flyer_url', 'event_id', i->>'event_id',
           'event', jsonb_build_object('title', e.title, 'event_date', e.event_date, 'start_time', e.start_time, 'venue', e.venue))
    from (select public.tkt_party_claim_info(p_token) i) q join public.events e on e.id = (q.i->>'event_id')::uuid
   where q.i is not null and (q.i->>'open')::boolean and e.removed_at is null and not coalesce(e.is_hidden, false)
$$;

------------------------------------------------------------------------------------------------------------------------------
-- 9. private photo upkeep
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_party_upload_note(p_user_id uuid, p_keys text[])
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare k text; n integer := 0;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'unauthorized: Sign in first'; end if;
  if array_length(p_keys, 1) is null or array_length(p_keys, 1) > 2 then raise exception 'validation: Send one or two files'; end if;
  if (select count(*) from public.party_uploads where user_id = p_user_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'rate_limited: Too many uploads today. Try again tomorrow';
  end if;
  foreach k in array p_keys loop
    if k !~ ('^party/' || p_user_id::text || '/[A-Za-z0-9._-]{8,120}$') then raise exception 'validation: Bad file name'; end if;
    insert into public.party_uploads (key, user_id) values (k, p_user_id) on conflict (key) do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;

-- the daily sweep: old unbooked uploads (24 h), unpaid bookings (24 h), photos 90 days after the night. Returns the keys to delete from the private bucket.
create or replace function public.tkt_party_sweep(p_limit integer default 200)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare uploads jsonb; photos jsonb;
begin
  update public.party_requests pq set stage = 'cancelled', status = 'closed', updated_at = now()
   where pq.kind = 'package' and pq.stage = 'awaiting_payment' and pq.created_at < now() - interval '1 day'
     and not exists (select 1 from public.ticket_seats s where s.order_id = pq.reservation_id and public.tkt_live(s.status, s.hold_until));
  select coalesce(jsonb_agg(u.key), '[]'::jsonb) into uploads
    from (select key from public.party_uploads where not claimed and created_at < now() - interval '1 day' order by created_at limit greatest(1, least(coalesce(p_limit, 200), 500))) u;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'keys', x.keys)), '[]'::jsonb) into photos
    from (select r.id, array_remove(array[r.photo_key, r.photo_thumb_key], null) as keys
            from public.party_requests r join public.events e on e.id = r.event_id
           where r.kind = 'package' and r.photo_key is not null and r.photo_deleted_at is null
             and (coalesce(e.end_date, public.he_event_day(e.event_date)) + 90 < (now() at time zone 'America/Detroit')::date
                  or (r.stage in ('cancelled', 'refunded') and r.updated_at < now() - interval '30 days'))
           order by r.created_at limit greatest(1, least(coalesce(p_limit, 200), 500))) x;
  return jsonb_build_object('upload_keys', uploads, 'photos', photos);
end $$;

create or replace function public.tkt_party_sweep_done(p_upload_keys text[], p_party_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a integer := 0; b integer := 0;
begin
  if array_length(p_upload_keys, 1) > 0 then delete from public.party_uploads where key = any(p_upload_keys) and not claimed; get diagnostics a = row_count; end if;
  if array_length(p_party_ids, 1) > 0 then
    update public.party_requests set photo_key = null, photo_thumb_key = null, photo_deleted_at = now(), updated_at = now() where id = any(p_party_ids) and kind = 'package' and photo_key is not null;
    get diagnostics b = row_count;
    delete from public.party_uploads u where u.claimed and not exists (select 1 from public.party_requests r where r.photo_key = u.key or r.photo_thumb_key = u.key);
  end if;
  return jsonb_build_object('uploads', a, 'photos', b);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- grants: service role only, except the anon-callable invite preview
------------------------------------------------------------------------------------------------------------------------------
do $g$
declare f text;
begin
  foreach f in array array[
    'public.tkt_party_book(uuid, uuid, text, text, text, jsonb, text, boolean)', 'public.tkt_party_json(uuid, boolean)', 'public.tkt_party_mine(uuid)',
    'public.tkt_party_event_list(uuid)', 'public.tkt_party_get(uuid)', 'public.tkt_party_requests(text)', 'public.tkt_party_flyer_send(uuid, uuid, text)',
    'public.tkt_party_host_decide(uuid, uuid, boolean, text)', 'public.tkt_party_cancel(uuid)', 'public.tkt_party_label(uuid, uuid, integer, text)',
    'public.tkt_party_extend_offer(uuid)', 'public.tkt_party_claim_info(text)', 'public.tkt_party_upload_note(uuid, text[])', 'public.tkt_party_sweep(integer)',
    'public.tkt_party_sweep_done(text[], uuid[])', 'public.he_party_seat_status()', 'public.he_party_seat_guard()', 'public.he_jsonb_keys(jsonb)', 'public.package_invite_preview(text)', 'public.he_business_days_before(date, integer)',
    'public.he_business_days_after(date, integer)', 'public.he_party_cutoff(timestamptz)', 'public.he_party_status(text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
  grant execute on function public.package_invite_preview(text) to anon, authenticated;
end $g$;
