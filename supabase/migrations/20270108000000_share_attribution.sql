-- Share attribution: which share button and which promoter / DJ / pass link brought a visit, an RSVP, a ticket sale or a pass claim.
-- REPO ONLY until the owner OKs applying it in their own words. Idempotent: safe to re-run. Undo: supabase/deploy/share-attribution/share_attribution_undo.sql.
-- Check: supabase/deploy/share-attribution/check_share_attribution.sql. Needs: action_tracking (20270103000000) and the ticketing engine.
--
-- What already exists and is REUSED (nothing is changed in it):
--   public.action_events + track_action()   share taps ('share', channel = the button) and link opens ('share_open', channel = utm_source, ref = the promoter's code)
--                                           are written by the app already. The app now sends ref = the sharer's code ("u" + 8 hex of the account id, or "pass-<link>").
--   public.ticket_seats                     RSVPs (reserved / free), tickets (paid) and pass claims (pass_id set) with who booked them (original_holder_id).
-- What this adds:
--   public.share_touches              one row per (account, event): the channel + ref the account arrived from, and when. RLS on, NO grants for anon /
--                                     authenticated (data_lockdown convention): only share_touch() below and the service key / SQL editor touch it.
--   share_touch(...)                  the only write path. Granted to authenticated. Never raises on bad input (a bad call is dropped). The account is
--                                     auth.uid(), never an argument. A touch with a ref is not replaced by a plain one; once the account has booked, it is frozen.
--   he_share_channel(text)            the older channel names (wa, story, share, story_download) mapped onto the new ones (whatsapp, instagram, native).
--   admin_share_breakdown(days,event) admins only: per event, channel and referrer: shares, visits, visitors, RSVPs, paid orders, tickets, pass claims,
--                                     sales (net of refunds) and the referrer's name.
--   my_share_stats(days,event)        the signed-in promoter / DJ: only rows whose ref is THEIR code or a pass link they made. Counts and sales only:
--                                     no guest names, no emails.
-- Credit rule: a seat is credited to the account's touch when the account booked it (original_holder_id) at or after the touch time and in the window.
-- Retention: nothing deletes rows. Old touches can go: delete from public.share_touches where touched_at < now() - interval '1 year'.

create table if not exists public.share_touches (
  user_id    uuid not null references auth.users(id) on delete cascade,
  event_id   uuid not null references public.events(id) on delete cascade,
  source     text not null check (source ~ '^[a-z0-9_.:-]{1,32}$'),
  medium     text check (medium is null or medium ~ '^[a-z0-9_.:-]{1,32}$'),
  ref        text check (ref is null or (length(ref) between 1 and 80 and ref ~ '^[A-Za-z0-9_./:-]+$')),
  touched_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index if not exists share_touches_event_idx on public.share_touches (event_id);
create index if not exists share_touches_ref_idx on public.share_touches (ref) where ref is not null;

alter table public.share_touches enable row level security;
revoke all on table public.share_touches from public, anon, authenticated;

-- older channel names -> the current ones; anything else is kept as is
create or replace function public.he_share_channel(p_channel text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case coalesce(p_channel, '')
    when 'wa' then 'whatsapp'
    when 'story' then 'instagram'
    when 'story_download' then 'instagram'
    when 'share' then 'native'
    when '' then '-'
    else p_channel end
$$;

-- a ref that names a person or a pass link; page paths and the old "card" / "page" labels count as "no referrer"
create or replace function public.he_share_ref(p_ref text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when p_ref ~ '^u[0-9a-f]{8}$' or p_ref ~ '^pass-[a-z0-9-]{1,40}$' then p_ref else '' end
$$;

create or replace function public.share_touch(
  p_event_id uuid,
  p_source text,
  p_medium text default null,
  p_ref text default null,
  p_at timestamptz default null
) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_source text := lower(nullif(btrim(p_source), ''));
  v_medium text := lower(nullif(btrim(p_medium), ''));
  v_ref text := nullif(btrim(p_ref), '');
  v_at timestamptz;
  v_old public.share_touches%rowtype;
begin
  if v_uid is null or p_event_id is null then return; end if;
  if v_source is null or v_source !~ '^[a-z0-9_.:-]{1,32}$' then v_source := 'link'; end if;
  if v_medium is not null and v_medium !~ '^[a-z0-9_.:-]{1,32}$' then v_medium := null; end if;
  if v_ref is not null then
    v_ref := left(regexp_replace(v_ref, '[^A-Za-z0-9_./:-]', '', 'g'), 80);
    if v_ref = '' then v_ref := null; end if;
  end if;
  if not exists (select 1 from public.events e where e.id = p_event_id) then return; end if;
  -- the device's clock is only a hint: never in the future, never more than 30 days back
  v_at := greatest(least(coalesce(p_at, now()), now()), now() - interval '30 days');
  -- a runaway client can not fill the table: 200 touches an hour per account
  if (select count(*) from public.share_touches t where t.user_id = v_uid and t.updated_at > now() - interval '1 hour') >= 200 then return; end if;

  select * into v_old from public.share_touches t where t.user_id = v_uid and t.event_id = p_event_id;
  if not found then
    insert into public.share_touches (user_id, event_id, source, medium, ref, touched_at) values (v_uid, p_event_id, v_source, v_medium, v_ref, v_at)
    on conflict (user_id, event_id) do nothing;
    return;
  end if;
  -- a link with a promoter's code is not replaced by one without
  if v_ref is null and v_old.ref is not null then return; end if;
  -- once the account has booked something after the old touch, the credit stays where it was
  if exists (select 1 from public.ticket_seats s where s.event_id = p_event_id and s.original_holder_id = v_uid and s.created_at >= v_old.touched_at) then return; end if;
  update public.share_touches t set source = v_source, medium = v_medium, ref = v_ref, touched_at = v_at, updated_at = now()
   where t.user_id = v_uid and t.event_id = p_event_id;
end $$;
revoke all on function public.share_touch(uuid, text, text, text, timestamptz) from public, anon;
grant execute on function public.share_touch(uuid, text, text, text, timestamptz) to authenticated, service_role;

-- The shared report. p_uid null = everyone (admin); else only the refs that belong to that account. Not callable by the app (no grants).
create or replace function public.he_share_report(p_days int, p_event uuid, p_uid uuid) returns table (
  event_id uuid, event_title text, event_date timestamptz, source text, ref text, ref_label text,
  shares bigint, visits bigint, visitors bigint, rsvps bigint, orders bigint, tickets bigint, pass_claims bigint, sales_cents bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_from timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 90), 365)));
  v_mine text := case when p_uid is null then null else 'u' || left(replace(p_uid::text, '-', ''), 8) end;
begin
  return query
  with acts as (
    select a.event_id as ev, public.he_share_channel(a.channel) as src, public.he_share_ref(a.ref) as rf,
           count(*) filter (where a.action = 'share') as shares,
           count(*) filter (where a.action = 'share_open') as visits,
           count(distinct a.session_id) filter (where a.action = 'share_open') as visitors
      from public.action_events a
     where a.action in ('share', 'share_open') and a.created_at >= v_from and (p_event is null or a.event_id = p_event)
     group by 1, 2, 3
  ),
  seats as (
    select t.event_id as ev, t.source as src, public.he_share_ref(t.ref) as rf,
           count(distinct s.order_id) filter (where s.pass_id is null and s.status in ('reserved', 'free')) as rsvps,
           count(distinct s.order_id) filter (where s.pass_id is null and s.status = 'paid') as orders,
           count(*) filter (where s.pass_id is null and s.status in ('reserved', 'free', 'paid')) as tickets,
           count(*) filter (where s.pass_id is not null and s.status in ('paid', 'free', 'comp')) as pass_claims,
           coalesce(sum(greatest(coalesce(s.paid_cents, 0) - coalesce(s.refunded_cents, 0), 0)) filter (where s.status in ('paid', 'refunded')), 0)::bigint as sales
      from public.share_touches t
      join public.ticket_seats s on s.event_id = t.event_id and s.original_holder_id = t.user_id and s.created_at >= t.touched_at
     where s.created_at >= v_from and (p_event is null or t.event_id = p_event)
     group by 1, 2, 3
  ),
  allrows as (
    select coalesce(a.ev, s.ev) as ev, coalesce(a.src, public.he_share_channel(s.src)) as src, coalesce(a.rf, s.rf) as rf,
           coalesce(a.shares, 0) as shares, coalesce(a.visits, 0) as visits, coalesce(a.visitors, 0) as visitors,
           coalesce(s.rsvps, 0) as rsvps, coalesce(s.orders, 0) as orders, coalesce(s.tickets, 0) as tickets, coalesce(s.pass_claims, 0) as pass_claims, coalesce(s.sales, 0) as sales
      from acts a
      full join seats s on s.ev is not distinct from a.ev and public.he_share_channel(s.src) = a.src and s.rf = a.rf
  )
  select r.ev, e.title, e.event_date, r.src, r.rf,
         case
           when r.rf = '' then null
           when p_uid is not null then null
           when r.rf ~ '^u[0-9a-f]{8}$' then coalesce(
             (select p.name from public.people p where p.auth_user_id is not null and replace(p.auth_user_id::text, '-', '') like substr(r.rf, 2) || '%' limit 1),
             (select coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), nullif(u.raw_user_meta_data ->> 'name', ''), split_part(u.email, '@', 1))
                from auth.users u where replace(u.id::text, '-', '') like substr(r.rf, 2) || '%' limit 1))
           else (select tp.label from public.ticket_passes tp where tp.slug = substr(r.rf, 6) limit 1)
         end,
         r.shares, r.visits, r.visitors, r.rsvps, r.orders, r.tickets, r.pass_claims, r.sales
    from allrows r
    left join public.events e on e.id = r.ev
   where p_uid is null
      or r.rf = v_mine
      or (r.rf like 'pass-%' and exists (select 1 from public.ticket_passes tp where tp.slug = substr(r.rf, 6) and tp.created_by = p_uid))
   order by (r.visits + r.shares + r.rsvps + r.orders + r.pass_claims) desc, r.sales desc, r.src, r.rf
   limit 3000;
end $$;
revoke all on function public.he_share_report(int, uuid, uuid) from public, anon, authenticated;
grant execute on function public.he_share_report(int, uuid, uuid) to service_role;

create or replace function public.admin_share_breakdown(p_days int default 90, p_event_id uuid default null) returns table (
  event_id uuid, event_title text, event_date timestamptz, source text, ref text, ref_label text,
  shares bigint, visits bigint, visitors bigint, rsvps bigint, orders bigint, tickets bigint, pass_claims bigint, sales_cents bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return query select * from public.he_share_report(p_days, p_event_id, null);
end $$;
revoke all on function public.admin_share_breakdown(int, uuid) from public, anon;
grant execute on function public.admin_share_breakdown(int, uuid) to authenticated, service_role;

create or replace function public.my_share_stats(p_days int default 90, p_event_id uuid default null) returns table (
  event_id uuid, event_title text, event_date timestamptz, source text, ref text, ref_label text,
  shares bigint, visits bigint, visitors bigint, rsvps bigint, orders bigint, tickets bigint, pass_claims bigint, sales_cents bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return; end if;
  return query select * from public.he_share_report(p_days, p_event_id, auth.uid());
end $$;
revoke all on function public.my_share_stats(int, uuid) from public, anon;
grant execute on function public.my_share_stats(int, uuid) to authenticated, service_role;
