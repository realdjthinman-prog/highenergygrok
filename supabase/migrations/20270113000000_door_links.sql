-- Door links (user, 2026-12-16: "need any phone to be able to scan. share a link with a one time passcode. browser has to stay signed in
-- securely. limit read only access and what staff can do in that link"). Choices: the code is e-mailed to the staffer; payment at the door only
-- when the host turns it on per link; a phone stays signed in until 6 hours after the event ends (cap 48 h).
--
-- The host makes ONE open link per event (or per pay link that admits entry): https://highenergy.app/d/<token>. They send a 6-digit code to a
-- staffer's e-mail (10 minutes, one phone, 5 wrong tries burn it; 20 wrong tries an hour lock the link for 15 minutes). The staffer opens the
-- link on any phone, types the code, and that browser gets a door session: a random key in an httpOnly cookie, stored here only as a sha256.
-- The session id is what the scan tables record as the scanner (ticket_scans.scanner_id has no foreign key), so every scan says who did it.
--
-- Everything here is server-only: RLS on with no policies, and every function is security definer, callable by service_role only. The API
-- (api/_lib/doorLinks.js) checks the host with he_can_manage / he_is_admin before calling the host functions, and hashes every secret
-- (link codes, session keys) before they reach the database. No e-mail address is stored: only a masked copy ("j…@g…").
--
-- Safe to run twice. Undo: door_links_undo.sql. Check: check_door_links.sql.
begin;

create table if not exists public.door_links (
  id            uuid primary key default gen_random_uuid(),
  ctx_kind      text not null check (ctx_kind in ('event', 'link')),
  ctx_id        uuid not null,
  token         text not null unique check (token ~ '^[A-Za-z0-9_-]{22,64}$'),   -- the shareable part of /d/<token>; useless without a code
  allow_collect boolean not null default false,                                  -- staff may mark a guest "collected in person"
  created_by    uuid not null,
  created_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  fails         integer not null default 0,
  fails_since   timestamptz,
  locked_until  timestamptz
);
create unique index if not exists door_links_one_open on public.door_links (ctx_kind, ctx_id) where revoked_at is null;

create table if not exists public.door_codes (
  id            uuid primary key default gen_random_uuid(),
  link_id       uuid not null references public.door_links(id) on delete cascade,
  code_hash     text not null,                                                   -- sha256(link token ':' code), made by the API
  email_masked  text not null,
  staff_name    text check (staff_name is null or length(staff_name) <= 40),
  sent_by       uuid not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  attempts      integer not null default 0,
  used_at       timestamptz,
  burned_at     timestamptz
);
create index if not exists door_codes_link on public.door_codes (link_id, created_at desc);

create table if not exists public.door_sessions (
  id            uuid primary key default gen_random_uuid(),                      -- = ticket_scans.scanner_id for this phone's scans
  link_id       uuid not null references public.door_links(id) on delete cascade,
  code_id       uuid references public.door_codes(id) on delete set null,
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  staff_name    text,
  email_masked  text,
  device        text check (device is null or length(device) <= 80),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz
);
create index if not exists door_sessions_link on public.door_sessions (link_id);

alter table public.door_links enable row level security;
alter table public.door_codes enable row level security;
alter table public.door_sessions enable row level security;
revoke all on public.door_links, public.door_codes, public.door_sessions from public, anon, authenticated;

-- When a door context stops letting phones in: an event 6 hours after it ends (ends_at, else 10:00 the morning after its last day, in the
-- event's time zone), a pay link when it expires / closes (else 10:00 after its date, else 7 days). null = no such event / link.
create or replace function public.door_ctx_ends(p_ctx_kind text, p_ctx_id uuid) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e record; l record; last_day date; tz text;
begin
  if p_ctx_kind = 'event' then
    select event_date, end_date, ends_at, event_tz into e from public.events where id = p_ctx_id;
    if not found then return null; end if;
    if e.ends_at is not null then return e.ends_at + interval '6 hours'; end if;
    begin last_day := left(coalesce(e.end_date::text, e.event_date::text), 10)::date; exception when others then return null; end;
    if last_day is null then return null; end if;
    tz := coalesce(nullif(e.event_tz, ''), 'America/Detroit');
    begin return ((last_day + 1)::timestamp + interval '10 hours') at time zone tz;
    exception when others then return ((last_day + 1)::timestamp + interval '10 hours') at time zone 'America/Detroit'; end;
  elsif p_ctx_kind = 'link' then
    select status, expires_at, date into l from public.pay_links where id = p_ctx_id;
    if not found then return null; end if;
    if l.status in ('closed', 'archived', 'cancelled', 'canceled', 'deleted') then return now() - interval '1 second'; end if;
    return least(coalesce(l.expires_at, ((l.date + 1)::timestamp + interval '10 hours') at time zone 'America/Detroit', now() + interval '7 days'), now() + interval '30 days');
  end if;
  return null;
end $$;

-- The event / link a door is for, as anyone may see it (title, date, venue): the /d/<token> page before the code is typed.
create or replace function public.door_ctx_ref(p_ctx_kind text, p_ctx_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_ctx_kind = 'event' then
           (select jsonb_build_object('kind', 'event', 'id', e.id, 'title', e.title, 'event_date', e.event_date, 'start_time', e.start_time, 'venue', e.venue) from public.events e where e.id = p_ctx_id)
         else (select jsonb_build_object('kind', 'link', 'id', l.id, 'title', l.title, 'event_date', l.date, 'start_time', null, 'venue', null) from public.pay_links l where l.id = p_ctx_id) end
$$;

-- Host: the open link for this door, made on first use with the token the API generated.
create or replace function public.door_link_open(p_ctx_kind text, p_ctx_id uuid, p_by uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.door_links; ends timestamptz;
begin
  if p_ctx_kind not in ('event', 'link') then raise exception 'validation: Pick an event'; end if;
  ends := public.door_ctx_ends(p_ctx_kind, p_ctx_id);
  if ends is null then raise exception 'not_found: Event not found'; end if;
  if ends <= now() then raise exception 'event_ended: This event has ended'; end if;
  select * into d from public.door_links where ctx_kind = p_ctx_kind and ctx_id = p_ctx_id and revoked_at is null;
  if not found then
    insert into public.door_links (ctx_kind, ctx_id, token, created_by) values (p_ctx_kind, p_ctx_id, p_token, p_by)
    on conflict do nothing returning * into d;
    if d.id is null then select * into d from public.door_links where ctx_kind = p_ctx_kind and ctx_id = p_ctx_id and revoked_at is null; end if;
  end if;
  return public.door_links_state(p_ctx_kind, p_ctx_id);
end $$;

-- Host: the door-staff sheet. The open link (token, payment toggle, lock), the phones signed in to it (name, masked e-mail, last seen,
-- scans), and the codes still waiting to be used. Never a code or a session key.
create or replace function public.door_links_state(p_ctx_kind text, p_ctx_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'ends_at', public.door_ctx_ends(p_ctx_kind, p_ctx_id),
    'link', (select jsonb_build_object('id', d.id, 'token', d.token, 'allow_collect', d.allow_collect, 'created_at', d.created_at,
                                       'locked_until', case when d.locked_until > now() then d.locked_until end)
               from public.door_links d where d.ctx_kind = p_ctx_kind and d.ctx_id = p_ctx_id and d.revoked_at is null),
    'phones', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'staff_name', s.staff_name, 'email_masked', s.email_masked, 'device', s.device,
                                 'created_at', s.created_at, 'last_seen_at', s.last_seen_at, 'expires_at', s.expires_at,
                                 'scans', (select count(*) from public.ticket_scans sc where sc.scanner_id = s.id)) order by s.created_at)
                          from public.door_sessions s join public.door_links d on d.id = s.link_id
                         where d.ctx_kind = p_ctx_kind and d.ctx_id = p_ctx_id and d.revoked_at is null and s.revoked_at is null and s.expires_at > now()), '[]'::jsonb),
    'codes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'email_masked', c.email_masked, 'staff_name', c.staff_name, 'expires_at', c.expires_at) order by c.created_at desc)
                         from public.door_codes c join public.door_links d on d.id = c.link_id
                        where d.ctx_kind = p_ctx_kind and d.ctx_id = p_ctx_id and d.revoked_at is null
                          and c.used_at is null and c.burned_at is null and c.expires_at > now()), '[]'::jsonb))
$$;

-- Host: payment at the door on / off for staff on this link.
create or replace function public.door_link_set(p_link_id uuid, p_ctx_kind text, p_ctx_id uuid, p_allow_collect boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.door_links set allow_collect = coalesce(p_allow_collect, false)
   where id = p_link_id and ctx_kind = p_ctx_kind and ctx_id = p_ctx_id and revoked_at is null;
  if not found then raise exception 'not_found: Door link not found'; end if;
  return public.door_links_state(p_ctx_kind, p_ctx_id);
end $$;

-- Host: turn the link off. Every phone on it is signed out on its next request and every waiting code dies. A new link (new token) can be made after.
create or replace function public.door_link_revoke(p_link_id uuid, p_ctx_kind text, p_ctx_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.door_links set revoked_at = now() where id = p_link_id and ctx_kind = p_ctx_kind and ctx_id = p_ctx_id and revoked_at is null;
  if not found then raise exception 'not_found: Door link not found'; end if;
  update public.door_sessions set revoked_at = now() where link_id = p_link_id and revoked_at is null;
  update public.door_codes set burned_at = now() where link_id = p_link_id and used_at is null and burned_at is null;
  return public.door_links_state(p_ctx_kind, p_ctx_id);
end $$;

-- Host: sign one phone out.
create or replace function public.door_session_revoke(p_session_id uuid, p_ctx_kind text, p_ctx_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.door_sessions s set revoked_at = now() from public.door_links d
   where s.id = p_session_id and d.id = s.link_id and d.ctx_kind = p_ctx_kind and d.ctx_id = p_ctx_id and s.revoked_at is null;
  if not found then raise exception 'not_found: That phone is not signed in'; end if;
  return public.door_links_state(p_ctx_kind, p_ctx_id);
end $$;

-- Host: a new one-time code for a staffer (the API e-mails it; only its hash is kept). 10 minutes. At most 10 codes an hour per link.
create or replace function public.door_code_new(p_link_id uuid, p_ctx_kind text, p_ctx_id uuid, p_code_hash text, p_email_masked text, p_name text, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.door_links; c public.door_codes; ends timestamptz;
begin
  select * into d from public.door_links where id = p_link_id and ctx_kind = p_ctx_kind and ctx_id = p_ctx_id and revoked_at is null;
  if not found then raise exception 'not_found: Door link not found'; end if;
  ends := public.door_ctx_ends(d.ctx_kind, d.ctx_id);
  if ends is null or ends <= now() then raise exception 'event_ended: This event has ended'; end if;
  if (select count(*) from public.door_codes where link_id = d.id and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited: Too many codes this hour. Try again later';
  end if;
  if p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'validation: Bad code'; end if;
  insert into public.door_codes (link_id, code_hash, email_masked, staff_name, sent_by, expires_at)
  values (d.id, p_code_hash, left(coalesce(p_email_masked, ''), 80), nullif(left(btrim(coalesce(p_name, '')), 40), ''), p_by, now() + interval '10 minutes')
  returning * into c;
  return jsonb_build_object('code_id', c.id, 'expires_at', c.expires_at, 'ctx', public.door_ctx_ref(d.ctx_kind, d.ctx_id), 'token', d.token);
end $$;

-- Public: what /d/<token> shows before sign-in. state: open | locked | ended | off. No names, codes or counts.
create or replace function public.door_link_public(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare d public.door_links; ends timestamptz;
begin
  select * into d from public.door_links where token = p_token;
  if not found then return null; end if;
  ends := public.door_ctx_ends(d.ctx_kind, d.ctx_id);
  return jsonb_build_object('link_id', d.id, 'ctx_kind', d.ctx_kind, 'ctx_id', d.ctx_id, 'ctx', public.door_ctx_ref(d.ctx_kind, d.ctx_id),
    'state', case when d.revoked_at is not null then 'off' when ends is null or ends <= now() then 'ended'
                  when d.locked_until > now() then 'locked' else 'open' end,
    'locked_until', case when d.locked_until > now() then d.locked_until end);
end $$;

-- Staffer: trade a code for a door session. Never raises for a wrong code (the counters must be saved): answers { ok: false, error }.
-- A wrong code counts against every waiting code of the link (5 tries burn a code) and against the link (20 an hour lock it 15 minutes).
create or replace function public.door_redeem(p_token text, p_code_hash text, p_session_hash text, p_device text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.door_links; c public.door_codes; s public.door_sessions; ends timestamptz;
begin
  select * into d from public.door_links where token = p_token for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if d.revoked_at is not null then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  ends := public.door_ctx_ends(d.ctx_kind, d.ctx_id);
  if ends is null or ends <= now() then return jsonb_build_object('ok', false, 'error', 'ended'); end if;
  if d.locked_until > now() then return jsonb_build_object('ok', false, 'error', 'locked', 'locked_until', d.locked_until); end if;
  if p_session_hash !~ '^[0-9a-f]{64}$' then raise exception 'validation: Bad session'; end if;
  select * into c from public.door_codes
   where link_id = d.id and code_hash = p_code_hash and used_at is null and burned_at is null and expires_at > now()
   order by created_at desc limit 1 for update;
  if not found then
    update public.door_codes set attempts = attempts + 1, burned_at = case when attempts + 1 >= 5 then now() end
     where link_id = d.id and used_at is null and burned_at is null and expires_at > now();
    if d.fails_since is null or d.fails_since < now() - interval '1 hour' then
      update public.door_links set fails = 1, fails_since = now() where id = d.id returning * into d;
    else
      update public.door_links set fails = fails + 1,
             locked_until = case when fails + 1 >= 20 then now() + interval '15 minutes' else locked_until end
       where id = d.id returning * into d;
    end if;
    return jsonb_build_object('ok', false, 'error', case when d.locked_until > now() then 'locked' else 'bad_code' end,
                              'locked_until', case when d.locked_until > now() then d.locked_until end);
  end if;
  update public.door_codes set used_at = now() where id = c.id;
  insert into public.door_sessions (link_id, code_id, token_hash, staff_name, email_masked, device, expires_at)
  values (d.id, c.id, p_session_hash, c.staff_name, c.email_masked, nullif(left(coalesce(p_device, ''), 80), ''),
          case when d.ctx_kind = 'event' then least(ends, now() + interval '48 hours') else ends end)
  returning * into s;
  return jsonb_build_object('ok', true, 'session_id', s.id, 'expires_at', s.expires_at, 'staff_name', s.staff_name,
                            'ctx_kind', d.ctx_kind, 'ctx_id', d.ctx_id, 'allow_collect', d.allow_collect, 'ctx', public.door_ctx_ref(d.ctx_kind, d.ctx_id));
end $$;

-- Every staff request: is this session key still good? -> the session and its door, or null (revoked, expired, link off, event over).
create or replace function public.door_session_check(p_session_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.door_sessions; d public.door_links; ends timestamptz;
begin
  select * into s from public.door_sessions where token_hash = p_session_hash;
  if not found or s.revoked_at is not null or s.expires_at <= now() then return null; end if;
  select * into d from public.door_links where id = s.link_id;
  if d.revoked_at is not null then return null; end if;
  ends := public.door_ctx_ends(d.ctx_kind, d.ctx_id);
  if ends is null or ends <= now() then return null; end if;
  if s.last_seen_at < now() - interval '1 minute' then update public.door_sessions set last_seen_at = now() where id = s.id; end if;
  return jsonb_build_object('session_id', s.id, 'link_id', d.id, 'ctx_kind', d.ctx_kind, 'ctx_id', d.ctx_id, 'allow_collect', d.allow_collect,
                            'staff_name', s.staff_name, 'expires_at', s.expires_at, 'ctx', public.door_ctx_ref(d.ctx_kind, d.ctx_id));
end $$;

-- Staffer: sign this phone out (the "Sign out" button).
create or replace function public.door_session_end(p_session_hash text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.door_sessions set revoked_at = now() where token_hash = p_session_hash and revoked_at is null
$$;

-- Staff undo: only a check-in this phone made itself, in the last 10 minutes, with nothing after it.
create or replace function public.door_can_undo(p_session_id uuid, p_seat_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(a.resolved_by, a.scanner_id) = p_session_id
           and coalesce(a.resolved_at, a.at) > now() - interval '10 minutes'
           and not exists (select 1 from public.ticket_scans u where u.seat_id = p_seat_id and u.result = 'undo' and u.at >= coalesce(a.resolved_at, a.at))
      from public.ticket_scans a
     where a.seat_id = p_seat_id and a.resolution in ('admitted', 'collected')
     order by coalesce(a.resolved_at, a.at) desc limit 1), false)
$$;

-- Staff guest list: tkt_guests with only what a door needs. Short name ("Ada L."), ticket type, seat label, status, entry. The amount owed
-- only when the link lets staff take payment. Never: e-mail, full name, view id, token, prices, amounts paid, counts or totals.
create or replace function public.tkt_guests_staff(p_ctx_kind text, p_ctx_id uuid, p_q text default null, p_allow_collect boolean default false) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with g as (select public.tkt_guests(p_ctx_kind, p_ctx_id, p_q) j)
  select jsonb_build_object(
    'event', case when g.j->'event' is null or jsonb_typeof(g.j->'event') = 'null' then null else jsonb_build_object('id', g.j->'event'->'id', 'title', g.j->'event'->'title', 'event_date', g.j->'event'->'event_date', 'event_tz', g.j->'event'->'event_tz') end,
    'link', case when g.j->'link' is null or jsonb_typeof(g.j->'link') = 'null' then null else jsonb_build_object('id', g.j->'link'->'id', 'title', g.j->'link'->'title', 'date', g.j->'link'->'date') end,
    'counts', null, 'by_tier', '[]'::jsonb, 'staff', true,
    'guests', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                 'seat_id', x->'seat_id', 'holder_short', x->'holder_short', 'tier_name', x->'tier_name', 'seat_label', x->'seat_label', 'status', x->'status',
                 'entry', jsonb_build_object('state', x->'entry'->'state', 'entries', x->'entry'->'entries', 'last_at', x->'entry'->'last_at'),
                 'owes_cents', case when p_allow_collect then x->'owes_cents' end)))
               from jsonb_array_elements(coalesce(g.j->'guests', '[]'::jsonb)) x), '[]'::jsonb))
  from g
$$;

-- Host: who let who in. The last 200 door actions for this event / link: when, what, the guest's short name and who did it (a staffer's
-- name from the door link, "Host" for an account), plus a per-staffer tally.
create or replace function public.door_activity(p_ctx_kind text, p_ctx_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with rows as (
    select sc.id, sc.at, sc.result, sc.resolution, coalesce(sc.resolved_by, sc.scanner_id) who, t.holder_name, t.tier_name
      from public.ticket_scans sc left join public.ticket_seats t on t.id = sc.seat_id
     where sc.ctx_kind = p_ctx_kind and sc.ctx_id = p_ctx_id
     order by sc.at desc limit 200)
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'at', r.at, 'result', r.result, 'resolution', r.resolution,
                         'guest', case when r.holder_name is null then null else public.tkt_short_name(r.holder_name) end, 'tier_name', r.tier_name,
                         'by', coalesce((select coalesce(s.staff_name, s.email_masked, 'Door staff') from public.door_sessions s where s.id = r.who), 'Host'),
                         'staff', exists (select 1 from public.door_sessions s where s.id = r.who)) order by r.at desc) from rows r), '[]'::jsonb),
    'by_staff', coalesce((select jsonb_agg(jsonb_build_object('session_id', s.id, 'name', coalesce(s.staff_name, s.email_masked, 'Door staff'),
                         'admitted', (select count(*) from public.ticket_scans sc where coalesce(sc.resolved_by, sc.scanner_id) = s.id and sc.resolution in ('admitted', 'collected')),
                         'scans', (select count(*) from public.ticket_scans sc where sc.scanner_id = s.id)) order by s.created_at)
                    from public.door_sessions s join public.door_links d on d.id = s.link_id where d.ctx_kind = p_ctx_kind and d.ctx_id = p_ctx_id), '[]'::jsonb))
$$;

do $$
declare f text;
begin
  foreach f in array array['door_ctx_ends(text,uuid)', 'door_ctx_ref(text,uuid)', 'door_link_open(text,uuid,uuid,text)', 'door_links_state(text,uuid)',
    'door_link_set(uuid,text,uuid,boolean)', 'door_link_revoke(uuid,text,uuid)', 'door_session_revoke(uuid,text,uuid)',
    'door_code_new(uuid,text,uuid,text,text,text,uuid)', 'door_link_public(text)', 'door_redeem(text,text,text,text)', 'door_session_check(text)',
    'door_session_end(text)', 'door_can_undo(uuid,uuid)', 'tkt_guests_staff(text,uuid,text,boolean)', 'door_activity(text,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
