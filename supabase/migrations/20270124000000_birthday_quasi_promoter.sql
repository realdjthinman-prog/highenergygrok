-- Birthday and celebration package quasi-promoter links, ticket bucket cap, birthday flyer privacy, and ticket-link previews.
-- NOT APPLIED to production by this branch. Safe to re-run (idempotent).
-- Needs: deploy/birthday-packages/birthday_packages.sql, deploy/promoter-passes/promoter_passes.sql,
--        deploy/promoter-passes/pass_slug_guard.sql.
--
-- What it does:
--   1. Keeps birthday package flyers (source = 'party_flyer' / category = 'birthday') out of public.list_event_media()
--      so they never appear on the main page or public event media gallery.
--   2. Adds share_slug and share_opens to public.party_requests so every live birthday package gets its own personal
--      short link (e.g. highenergy.app/miracles-birthday) that previews and displays the birthday flyer and routes
--      guests to reserve on the associated event, while tracking quasi-promoter link opens and bucket stats.
--   3. Enforces the package's assigned ticket cap at the database level (he_party_bucket_cap trigger on ticket_seats):
--      a birthday package can never issue seats past party_requests.guests (e.g. 6 for Miracle).
--   4. Overlays the approved birthday flyer onto event.flyer_url in tkt_receipt_json and tkt_seat_json, and adds
--      public.ticket_view_preview(view_id) so /t/<view_id> links show the birthday flyer in both link previews and TicketView.
--   5. Backfills share_slug for any already-live birthday or celebration packages, on any event and for any account (idempotent).
--      Packages that are already live (their flyer was approved) get a link even if no payment was taken.
--   6. Package type: the package tier's "package" block carries type 'birthday' (default) or 'celebration'. The type is looked up from
--      the event's tier (he_party_package_type), so link names end in -birthday or -celebration and the pages and previews say the
--      right word. Nothing here is tied to one event or one account.

------------------------------------------------------------------------------------------------------------------------------
-- 1. party_requests: personal event share link + opens counter
------------------------------------------------------------------------------------------------------------------------------
alter table public.party_requests
  add column if not exists share_slug text,
  add column if not exists share_opens integer not null default 0;

create unique index if not exists party_requests_share_slug_uidx
  on public.party_requests (share_slug) where share_slug is not null;

create index if not exists party_requests_package_reservation_idx
  on public.party_requests (reservation_id) where kind = 'package' and reservation_id is not null;

create or replace function public.he_party_share_slug_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare sk text;
begin
  if new.share_slug is null or (tg_op = 'UPDATE' and new.share_slug is not distinct from old.share_slug) then return new; end if;
  new.share_slug := lower(btrim(new.share_slug));
  if new.share_slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' or new.share_slug like '%--%' or new.share_slug like '%-' then
    raise exception 'validation: A link name is 2 to 30 letters, numbers or dashes';
  end if;
  if public.he_pass_slug_reserved(new.share_slug) then
    raise exception 'validation: That name is a page of the site. Pick another';
  end if;
  if public.he_pass_slug_official(new.share_slug) then
    raise exception 'validation: That name looks official. Pick another';
  end if;
  if exists (select 1 from public.ticket_passes p where p.slug = new.share_slug and p.status <> 'closed') then
    raise exception 'conflict: That link name is already in use';
  end if;
  sk := public.he_pass_slug_skeleton(new.share_slug);
  if exists (select 1 from public.events e
              where e.id is distinct from new.event_id and e.removed_at is null and coalesce(e.status, 'active') = 'active'
                and e.event_date >= now() - interval '1 day'
                and public.he_pass_slug_skeleton(trim(both '-' from regexp_replace(lower(coalesce(e.title, '')), '[^a-z0-9]+', '-', 'g'))) = sk) then
    raise exception 'conflict: That name matches another event. Pick another';
  end if;
  return new;
end $$;

drop trigger if exists he_party_share_slug_guard on public.party_requests;
create trigger he_party_share_slug_guard
  before insert or update of share_slug on public.party_requests
  for each row execute function public.he_party_share_slug_guard();

-- The package type of a booking: 'celebration' when its tier's package block says so, else 'birthday'.
create or replace function public.he_party_package_type(p_event_id uuid, p_tier_id text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when lower(coalesce((
           select t->'package'->>'type'
             from public.events e
             cross join lateral jsonb_array_elements(case when jsonb_typeof(e.ticket_pricing_tiers) = 'array' then e.ticket_pricing_tiers else '[]'::jsonb end) t
            where e.id = p_event_id and jsonb_typeof(t) = 'object' and t->>'id' = p_tier_id
            limit 1), 'birthday')) = 'celebration' then 'celebration' else 'birthday' end
$$;

-- Generate a clean, collision-free root slug for a package (e.g. "Miracle" -> "miracles-birthday"; a celebration package -> "miracles-celebration").
create or replace function public.he_party_make_slug(p_party_id uuid, p_honoree text, p_event_id uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  first_raw text;
  base text;
  cand text;
  sk text;
  i integer;
  occ text;
begin
  occ := public.he_party_package_type(p_event_id, (select tier_id from public.party_requests where id = p_party_id));
  first_raw := split_part(btrim(coalesce(p_honoree, '')), ' ', 1);
  first_raw := trim(both '-' from regexp_replace(lower(first_raw), '[^a-z0-9]+', '-', 'g'));
  if first_raw = '' then
    base := occ || '-party';
  elsif right(first_raw, 1) = 's' then
    base := left(first_raw, 29 - length(occ)) || '-' || occ;
  else
    base := left(first_raw, 28 - length(occ)) || 's-' || occ;
  end if;
  base := trim(both '-' from regexp_replace(base, '-{2,}', '-', 'g'));
  if length(base) < 2 then base := occ || '-party'; end if;

  for i in 0..99 loop
    cand := case when i = 0 then left(base, 30) else left(base, 27 - length(i::text)) || '-' || i::text end;
    cand := trim(both '-' from cand);
    sk := public.he_pass_slug_skeleton(cand);
    if cand ~ '^[a-z0-9][a-z0-9-]{1,29}$'
       and cand not like '%--%'
       and not public.he_pass_slug_reserved(cand)
       and not public.he_pass_slug_official(cand)
       and not exists (select 1 from public.party_requests r where r.share_slug = cand and r.id is distinct from p_party_id)
       and not exists (select 1 from public.ticket_passes p where p.slug = cand and p.status <> 'closed')
       and not exists (select 1 from public.events e
                        where e.id is distinct from p_event_id and e.removed_at is null and coalesce(e.status, 'active') = 'active'
                          and e.event_date >= now() - interval '1 day'
                          and public.he_pass_slug_skeleton(trim(both '-' from regexp_replace(lower(coalesce(e.title, '')), '[^a-z0-9]+', '-', 'g'))) = sk) then
      return cand;
    end if;
  end loop;
  return (case when occ = 'celebration' then 'celeb-' else 'bday-' end) || left(replace(p_party_id::text, '-', ''), 8);
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 2. Database-enforced package ticket bucket cap (cannot issue tickets past the package's assigned seats)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_party_bucket_cap() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare pr record; existing integer;
begin
  if new.order_id is null then return new; end if;
  select id, guests into pr from public.party_requests where reservation_id = new.order_id and kind = 'package' limit 1;
  if not found then return new; end if;
  select count(*)::integer into existing from public.ticket_seats s where s.order_id = new.order_id and s.status <> 'void';
  if existing >= coalesce(pr.guests, 0) then
    raise exception 'over_limit: This package is limited to % assigned tickets', pr.guests;
  end if;
  return new;
end $$;

drop trigger if exists he_party_bucket_cap on public.ticket_seats;
create trigger he_party_bucket_cap
  before insert on public.ticket_seats
  for each row execute function public.he_party_bucket_cap();

------------------------------------------------------------------------------------------------------------------------------
-- 3. Keep birthday package flyers off the main page and public event media gallery
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.list_event_media(p_event_id uuid)
returns table(id uuid, media_type text, category text, url text, poster_url text, thumbnail_url text, caption text, title text, sort_order integer, duration integer, gated boolean, is_flyer boolean, width integer, height integer, created_at timestamp with time zone)
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  -- approved media only, urls for everyone (videos are public by decision 2026-12-05); pending / rejected never leave here.
  -- Birthday package flyers (source = 'party_flyer' / category = 'birthday') are private to the package's own links and
  -- never appear on the main page or public event media gallery.
  if not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null
                    and public.he_event_visible(e.moderation_status, e.owner_id)
                    and public.he_hidden_ok(e.is_hidden, e.owner_id)) then return; end if;
  return query
    select m.id, m.media_type, m.category,
           m.url,
           m.poster_url, m.thumbnail_url, m.caption, m.title, m.sort_order, m.duration,
           public.he_media_gated(m.media_type, m.category) and not m.is_flyer, m.is_flyer, m.width, m.height, m.created_at
      from public.event_media m
     where m.event_id = p_event_id
       and m.status = 'approved'
       and coalesce(m.source, '') <> 'party_flyer'
       and coalesce(m.category, '') <> 'birthday'
     order by m.is_flyer desc, m.sort_order, m.created_at;
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 4. Package flyer helper for seats (/t/<view_id> and My Tickets)
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.he_seat_flyer_url(p_order_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.flyer_url
    from public.party_requests r
   where r.reservation_id = p_order_id
     and r.kind = 'package'
     and r.stage = 'live'
     and r.flyer_url is not null
   limit 1
$$;

create or replace function public.tkt_seat_json(p_seat_id uuid, p_viewer uuid, p_as_holder boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; st text; ended boolean := false; offer public.ticket_transfers; sent public.ticket_transfers;
        recv public.ticket_transfers; holder boolean; tstate text := 'none'; tcp text; texp timestamptz; due integer; ev jsonb; lk jsonb;
        door boolean := false; at_door boolean := false; bflyer text;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  select * into o from public.reservations where id = s.order_id;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  if s.kind = 'event' then
    ev := public.tkt_event_ref(s.event_id);
    bflyer := public.he_seat_flyer_url(s.order_id);
    if ev is not null and bflyer is not null then ev := ev || jsonb_build_object('flyer_url', bflyer); end if;
    ended := coalesce((ev->>'ended')::boolean, false);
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
       'send', holder and (st in ('paid', 'free') or (s.pass_id is not null and st = 'comp')) and (s.pass_id is null or s.original_holder_id is not distinct from s.holder_id) and s.kind = 'event' and s.hops = 0 and s.entry_state = 'never' and offer.id is null and not ended,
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

create or replace function public.tkt_receipt_json(p_seat_id uuid, p_viewer_kind text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; o public.reservations; st text; due integer; ev jsonb; bflyer text;
begin
  select * into s from public.ticket_seats where id = p_seat_id;
  if not found then return null; end if;
  select * into o from public.reservations where id = s.order_id;
  st := public.tkt_eff_status(s.status, s.hold_until, s.from_reserve);
  due := s.price_cents - s.discount_cents;
  if s.kind = 'event' then
    ev := public.tkt_event_ref(s.event_id);
    bflyer := public.he_seat_flyer_url(s.order_id);
    if ev is not null and bflyer is not null then ev := ev || jsonb_build_object('flyer_url', bflyer); end if;
  end if;
  return jsonb_build_object(
    'view_id', s.view_id, 'receipt_no', o.receipt_no, 'kind', s.kind,
    'status', st,
    'status_label', case st when 'paid' then 'PAID' when 'reserved' then 'RESERVED' when 'pending' then 'CONFIRMING' when 'free' then 'FREE'
                            when 'comp' then 'COMP' when 'refunded' then 'REFUNDED' when 'void' then 'VOID' else 'EXPIRED' end,
    'item_label', s.seat_no || ' of ' || s.seat_count, 'tier_name', s.tier_name,
    'price_cents', s.price_cents, 'discount_cents', s.discount_cents, 'paid_cents', s.paid_cents,
    'owes_cents', case when st in ('reserved', 'pending') then greatest(0, due - s.paid_cents) else 0 end,
    'paid_at', s.paid_at, 'paid_via', s.paid_via,
    'card', case when s.card_last4 is not null then jsonb_build_object('brand', s.card_brand, 'last4', s.card_last4) end,
    'refunded_cents', s.refunded_cents, 'refunded_at', s.refunded_at,
    'holder_short', public.tkt_short_name(s.holder_name),
    'sold_by', 'High Energy', 'on_behalf_of', null,
    'entry', jsonb_build_object('state', s.entry_state, 'entries', s.entries),
    'event', ev,
    'link', case when s.kind = 'link' then public.tkt_link_ref(s.pay_link_id) end,
    'viewer', p_viewer_kind);
end $$;

-- Anon-callable link preview for /t/<view_id>: only public event id, birthday flyer (when applicable) and honoree first name.
-- Never returns holder identity, receipt number, price, or QR secrets.
create or replace function public.ticket_view_preview(p_view_id text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.ticket_seats; e record; pr record;
begin
  if p_view_id is null or p_view_id !~ '^[0-9A-Za-z]{22}$' then return null; end if;
  select * into s from public.ticket_seats where view_id = p_view_id and kind = 'event';
  if not found then return null; end if;
  select id, status, is_hidden, removed_at into e from public.events where id = s.event_id;
  if not found or e.removed_at is not null or coalesce(e.is_hidden, false) or coalesce(e.status, 'active') <> 'active' then return null; end if;
  select honoree_name, flyer_url, event_id, tier_id into pr
    from public.party_requests
   where reservation_id = s.order_id and kind = 'package' and stage = 'live'
   limit 1;
  return jsonb_build_object(
    'event_id', s.event_id,
    'flyer_url', pr.flyer_url,
    'honoree_first', case when pr.honoree_name is not null then split_part(btrim(pr.honoree_name), ' ', 1) end,
    'package_type', case when pr.event_id is not null then public.he_party_package_type(pr.event_id, pr.tier_id) end
  );
end $$;

------------------------------------------------------------------------------------------------------------------------------
-- 5. Birthday package JSON + host approval + personal share link RPCs
------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tkt_party_json(p_id uuid, p_full boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.party_requests; e jsonb; seats jsonb; fl text;
        c_host integer := 0; c_inv integer := 0; c_claimed integer := 0; c_rem integer := 0; c_ent integer := 0;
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
           'view_id', case when s.holder_id = r.user_id then s.view_id end) order by s.seat_no), '[]'::jsonb),
         count(*) filter (where s.seat_no = 1 and s.holder_id = r.user_id)::integer,
         count(*) filter (where s.seat_no > 1 and s.holder_id = r.user_id and x.status = 'offered' and x.expires_at > now())::integer,
         count(*) filter (where s.holder_id is distinct from r.user_id)::integer,
         count(*) filter (where s.seat_no > 1 and s.holder_id = r.user_id and not (x.status = 'offered' and x.expires_at > now()))::integer,
         count(*) filter (where s.entry_state <> 'never')::integer
    into seats, c_host, c_inv, c_claimed, c_rem, c_ent
    from public.ticket_seats s
    left join lateral (select t.status, t.expires_at from public.ticket_transfers t where t.seat_id = s.id order by t.created_at desc limit 1) x on true
   where s.order_id = r.reservation_id;
  fl := case when r.stage = 'live' then 'live' when r.stage = 'flyer_review' then 'review' else 'none' end;
  return jsonb_build_object('id', r.id, 'event', e, 'stage', r.stage, 'status', r.status, 'tier_id', r.tier_id, 'guests', r.guests,
           'honoree_name', r.honoree_name, 'honoree_birthday', r.honoree_birthday, 'amount_cents', r.amount_cents, 'fee_cents', r.fee_cents, 'livemode', r.livemode,
           'paid_at', r.paid_at, 'due_by', r.due_by, 'created_at', r.created_at, 'host_note', r.host_note,
           'flyer', jsonb_build_object('state', fl, 'url', case when r.stage = 'live' then r.flyer_url when r.stage = 'flyer_review' then r.flyer_draft_url end),
           'package_type', public.he_party_package_type(r.event_id, r.tier_id),
           'share_slug', case when r.stage = 'live' then r.share_slug end,
           'share_path', case when r.stage = 'live' and r.share_slug is not null then '/' || r.share_slug end,
           'share_opens', coalesce(r.share_opens, 0),
           'bucket', jsonb_build_object('total', r.guests, 'host', c_host, 'invited', c_inv, 'claimed', c_claimed, 'remaining', c_rem, 'entered', c_ent),
           'has_photo', r.photo_key is not null and r.photo_deleted_at is null, 'photo_name', r.photo_name, 'seats', seats,
           'order_id', r.reservation_id, 'cutoff', public.he_party_cutoff((e->>'event_date')::timestamptz));
end $$;

create or replace function public.tkt_party_host_decide(p_id uuid, p_user_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests; mid uuid; sl text; nt text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into r from public.party_requests where id = p_id and kind = 'package' for update;
  if not found or r.user_id is distinct from p_user_id then raise exception 'not_found: Booking not found'; end if;
  if r.stage <> 'flyer_review' or r.flyer_draft_url is null then raise exception 'conflict: There is no flyer waiting for your OK'; end if;
  if p_approve then
    insert into public.event_media (event_id, media_type, url, category, title, caption, status, source, is_flyer, uploaded_by, sort_order)
    values (r.event_id, 'image', r.flyer_draft_url, 'birthday', left('Birthday for ' || coalesce(r.honoree_name, 'a guest'), 120), left('Birthday for ' || coalesce(r.honoree_name, 'a guest'), 200),
            'approved', 'party_flyer', false, coalesce(r.flyer_by, p_user_id), 50) returning id into mid;
    sl := coalesce(r.share_slug, public.he_party_make_slug(p_id, r.honoree_name, r.event_id));
    update public.party_requests
       set stage = 'live', status = public.he_party_status('live'), flyer_media_id = mid, flyer_url = r.flyer_draft_url,
           share_slug = sl, host_note = null, updated_at = now()
     where id = p_id;
  else
    if nt is null then raise exception 'validation: Say what to change'; end if;
    if length(nt) > 500 then raise exception 'validation: Keep the note under 500 characters'; end if;
    update public.party_requests set stage = 'processing', status = public.he_party_status('processing'), flyer_draft_url = null, flyer_sent_at = null, host_note = nt, updated_at = now() where id = p_id;
  end if;
  return public.tkt_party_json(p_id);
end $$;

-- Service-role lookup for GET /api/rsvp/party-share?slug=<slug> (counts an open when p_count = true).
create or replace function public.tkt_party_share_info(p_slug text, p_count boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.party_requests; ev jsonb; sl text := lower(btrim(coalesce(p_slug, '')));
begin
  if sl = '' or sl !~ '^[a-z0-9][a-z0-9-]{1,29}$' then return null; end if;
  select * into r from public.party_requests where share_slug = sl and kind = 'package' and stage = 'live' limit 1;
  if not found or r.flyer_url is null then return null; end if;
  ev := public.tkt_event_ref(r.event_id);
  if ev is null or coalesce((ev->>'is_hidden')::boolean, false) or ev->>'status' <> 'active' then return null; end if;
  if p_count then update public.party_requests set share_opens = coalesce(share_opens, 0) + 1 where id = r.id; end if;
  return jsonb_build_object(
    'share_slug', r.share_slug,
    'honoree_first', split_part(btrim(coalesce(r.honoree_name, '')), ' ', 1),
    'package_type', public.he_party_package_type(r.event_id, r.tier_id),
    'flyer_url', r.flyer_url,
    'event_id', r.event_id,
    'event', ev
  );
end $$;

-- Anon-callable link preview for /<share_slug> (e.g. highenergy.app/miracles-birthday): never increments opens.
create or replace function public.package_share_preview(p_slug text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'share_slug', i->>'share_slug',
           'honoree_first', i->>'honoree_first',
           'package_type', i->>'package_type',
           'flyer_url', i->>'flyer_url',
           'event_id', i->>'event_id'
         )
    from (select public.tkt_party_share_info(p_slug, false) i) q
   where i is not null
$$;

-- Guest invites: the claim page and the invite preview learn the package type (birthday / celebration).
create or replace function public.tkt_party_claim_info(p_token text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('package', true, 'honoree_first', left(split_part(btrim(coalesce(r.honoree_name, '')), ' ', 1), 40),
           'label', r.party_names->>(s.seat_no::text), 'seat_no', s.seat_no, 'seat_count', s.seat_count, 'party_id', r.id,
           'package_type', public.he_party_package_type(r.event_id, r.tier_id),
           'flyer_url', case when r.stage = 'live' then r.flyer_url end, 'event_id', r.event_id,
           'open', x.status = 'offered' and x.expires_at > now() and s.entry_state = 'never')
    from public.ticket_transfers x join public.ticket_seats s on s.id = x.seat_id join public.party_requests r on r.reservation_id = s.order_id and r.kind = 'package'
   where x.claim_token = btrim(coalesce(p_token, ''))
$$;

create or replace function public.package_invite_preview(p_token text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('honoree_first', i->>'honoree_first', 'flyer_url', i->'flyer_url', 'event_id', i->>'event_id',
           'package_type', i->>'package_type',
           'event', jsonb_build_object('title', e.title, 'event_date', e.event_date, 'start_time', e.start_time, 'venue', e.venue))
    from (select public.tkt_party_claim_info(p_token) i) q join public.events e on e.id = (q.i->>'event_id')::uuid
   where q.i is not null and (q.i->>'open')::boolean and e.removed_at is null and not coalesce(e.is_hidden, false)
$$;

------------------------------------------------------------------------------------------------------------------------------
-- 6. Backfill share_slug for any already-live birthday packages (idempotent)
------------------------------------------------------------------------------------------------------------------------------
do $bf$
declare r record;
begin
  for r in select id, honoree_name, event_id from public.party_requests where kind = 'package' and stage = 'live' and share_slug is null order by created_at loop
    update public.party_requests set share_slug = public.he_party_make_slug(r.id, r.honoree_name, r.event_id) where id = r.id;
  end loop;
end $bf$;

------------------------------------------------------------------------------------------------------------------------------
-- 7. Permissions
------------------------------------------------------------------------------------------------------------------------------
revoke all on function public.he_party_share_slug_guard() from public, anon, authenticated;
revoke all on function public.he_party_make_slug(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.he_party_package_type(uuid, text) from public, anon, authenticated;
revoke all on function public.he_party_bucket_cap() from public, anon, authenticated;
revoke all on function public.he_seat_flyer_url(uuid) from public, anon, authenticated;
revoke all on function public.tkt_party_share_info(text, boolean) from public, anon, authenticated;
grant execute on function public.tkt_party_share_info(text, boolean) to service_role;

revoke all on function public.package_share_preview(text) from public;
grant execute on function public.package_share_preview(text) to anon, authenticated, service_role;

revoke all on function public.ticket_view_preview(text) from public;
grant execute on function public.ticket_view_preview(text) to anon, authenticated, service_role;
