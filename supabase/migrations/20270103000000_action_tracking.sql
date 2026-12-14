-- Action tracking: a few high-value taps (shares, ticket / reserve taps, My Calendar saves) written by the app straight to the
-- database. REPO ONLY until the owner OKs applying it in their own words. Idempotent: safe to re-run.
-- Undo: supabase/deploy/action-tracking/action_tracking_undo.sql. Check: supabase/deploy/action-tracking/check_action_tracking.sql.
--
--   public.action_events         one row per counted action. RLS on, NO grants for anon / authenticated (data_lockdown convention):
--                                nobody reads or writes it through the API; only the two SECURITY DEFINER functions below (and the
--                                service key / SQL editor) touch it.
--   track_action(...)            the only write path. Granted to anon + authenticated. Fire-and-forget from the app: it never raises
--                                on bad input (a bad call is silently dropped), so analytics can not break a page.
--                                  - action allow-list: share, share_open, ticket_tap, reserve_tap, calendar_save
--                                  - channel / ref: lower-case token, 1-32 chars / 1-80 chars, else dropped to null
--                                  - session id: random id made by the browser (localStorage), 8-64 url-safe chars. No IP, no user agent.
--                                  - user_id: auth.uid() when signed in (never taken from the client), else null
--                                  - event_id must be a real event, else the row is dropped
--                                  - rate guard: the same session + action + event + channel within 5 s is ignored; a session is
--                                    capped at 60 rows per minute
--   admin_action_summary(days)   admins only: counts per day / action / channel (+ distinct sessions)
--   admin_action_top_events(...) admins only: the events with the most of one action
-- Retention: nothing deletes rows. If the table ever grows too large: delete from public.action_events where created_at < now() - interval '1 year'.

create table if not exists public.action_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  action text not null,
  event_id uuid references public.events(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  session_id text not null,
  channel text,
  ref text,
  constraint action_events_action_chk check (action in ('share', 'share_open', 'ticket_tap', 'reserve_tap', 'calendar_save'))
);
create index if not exists action_events_created_idx on public.action_events (created_at);
create index if not exists action_events_action_created_idx on public.action_events (action, created_at);
create index if not exists action_events_event_action_idx on public.action_events (event_id, action) where event_id is not null;
create index if not exists action_events_session_idx on public.action_events (session_id, created_at);

alter table public.action_events enable row level security;
revoke all on table public.action_events from public, anon, authenticated;

create or replace function public.track_action(
  p_action text,
  p_event_id uuid default null,
  p_channel text default null,
  p_ref text default null,
  p_session text default null
) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_channel text := lower(nullif(btrim(p_channel), ''));
  v_ref text := nullif(btrim(p_ref), '');
begin
  if p_action is null or p_action not in ('share', 'share_open', 'ticket_tap', 'reserve_tap', 'calendar_save') then return; end if;
  if p_session is null or p_session !~ '^[A-Za-z0-9_-]{8,64}$' then return; end if;
  if v_channel is not null and v_channel !~ '^[a-z0-9_.:-]{1,32}$' then v_channel := null; end if;
  if v_ref is not null then
    v_ref := left(regexp_replace(v_ref, '[^A-Za-z0-9_./:-]', '', 'g'), 80);
    if v_ref = '' then v_ref := null; end if;
  end if;
  if p_event_id is not null and not exists (select 1 from public.events e where e.id = p_event_id) then return; end if;
  -- duplicate tap (double click, re-render) and runaway sessions
  if exists (select 1 from public.action_events a
              where a.session_id = p_session and a.action = p_action and a.event_id is not distinct from p_event_id
                and a.channel is not distinct from v_channel and a.created_at > now() - interval '5 seconds') then return; end if;
  if (select count(*) from public.action_events a where a.session_id = p_session and a.created_at > now() - interval '1 minute') >= 60 then return; end if;
  insert into public.action_events (action, event_id, user_id, session_id, channel, ref)
  values (p_action, p_event_id, auth.uid(), p_session, v_channel, v_ref);
exception when others then
  return; -- analytics must never break the caller
end $$;
revoke all on function public.track_action(text, uuid, text, text, text) from public;
grant execute on function public.track_action(text, uuid, text, text, text) to anon, authenticated, service_role;

create or replace function public.admin_action_summary(p_days int default 30) returns table (
  day date, action text, channel text, n bigint, sessions bigint, users bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return query
    select (a.created_at at time zone 'America/Detroit')::date, a.action, coalesce(a.channel, '-'), count(*), count(distinct a.session_id), count(distinct a.user_id)
      from public.action_events a
     where a.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
     group by 1, 2, 3
     order by 1 desc, 2, 3;
end $$;
revoke all on function public.admin_action_summary(int) from public, anon;
grant execute on function public.admin_action_summary(int) to authenticated, service_role;

create or replace function public.admin_action_top_events(p_action text default 'share', p_days int default 30, p_limit int default 20) returns table (
  event_id uuid, title text, event_date timestamptz, n bigint, sessions bigint
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return query
    select a.event_id, e.title, e.event_date, count(*), count(distinct a.session_id)
      from public.action_events a join public.events e on e.id = a.event_id
     where a.action = p_action and a.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
     group by a.event_id, e.title, e.event_date
     order by 4 desc, 5 desc
     limit greatest(1, least(coalesce(p_limit, 20), 100));
end $$;
revoke all on function public.admin_action_top_events(text, int, int) from public, anon;
grant execute on function public.admin_action_top_events(text, int, int) to authenticated, service_role;
