-- Email reminders + marketing e-mail (Resend). Additive and idempotent: safe to run any number of times.
-- NOT applied anywhere yet (the user must OK it). Run AFTER the ticketing engine files (reservations + ticket_seats) and the promoter passes file.
--
-- INERT UNTIL SWITCHED ON
--   * he_private.email_config.reminders_enabled is false: the daily reminder run (GET /api/rsvp/email-reminders) claims nothing and sends nothing.
--   * Marketing e-mail only ever goes to addresses whose owner ticked "Email me about upcoming High Energy events" (marketing_opt_in), and only
--     when an admin presses Send in /admin/email. Nothing here sends anything by itself: the Vercel code reads and writes these tables with the
--     service role, and every RPC below is service-role only (no anon / authenticated grant).
--
-- What it adds (all private: schema he_private, RLS on, no policies)
--   he_private.email_config     one row: reminders on/off, how far ahead, the sender's mailing address (CAN-SPAM)
--   he_private.email_consent    one row per e-mail address: marketing opt-in (+ when / where), unsubscribe, bounce / complaint suppression, the
--                               one-click unsubscribe token
--   he_private.email_campaigns  one row per admin campaign (the audience filter and the words)
--   he_private.email_sends      one row per e-mail (reminder / campaign / test): the per-recipient status, once per (campaign, address) and once
--                               per (event, address) for reminders
--   he_private.email_guest_events()  who attended / holds a ticket for which event (RSVP, paid ticket, claimed pass, birthday package)

do $$
begin
  if to_regclass('public.reservations') is null or to_regclass('public.ticket_seats') is null or to_regclass('public.events') is null then
    raise exception 'run the ticketing engine files first (public.reservations / public.ticket_seats)';
  end if;
end $$;

create schema if not exists he_private;   -- exists on prod already; its schema grants are left as they are

-- ───────────── 1. tables ─────────────
create table if not exists he_private.email_config (
  id                  boolean primary key default true check (id),
  reminders_enabled   boolean not null default false,
  reminder_lead_hours integer not null default 24 check (reminder_lead_hours between 12 and 48),
  mailing_address     text not null default '',
  updated_by          uuid,
  updated_at          timestamptz not null default now());
insert into he_private.email_config (id) values (true) on conflict (id) do nothing;

create table if not exists he_private.email_consent (
  email               text primary key check (email = lower(email)),
  user_id             uuid,
  marketing_opt_in    boolean not null default false,
  opted_in_at         timestamptz,
  opted_in_source     text check (opted_in_source is null or opted_in_source in ('rsvp', 'checkout', 'claim', 'signup', 'package', 'profile', 'other')),
  unsubscribed_at     timestamptz,
  suppressed_at       timestamptz,
  suppressed_reason   text check (suppressed_reason is null or suppressed_reason in ('bounced', 'complained')),
  unsub_token         uuid not null default gen_random_uuid() unique,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now());
create index if not exists email_consent_user_idx on he_private.email_consent (user_id) where user_id is not null;

create table if not exists he_private.email_campaigns (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  subject       text not null,
  message       text not null default '',
  event_id      uuid not null,
  filter        jsonb not null default '{}'::jsonb,
  status        text not null default 'sending' check (status in ('sending', 'sent', 'cancelled')),
  created_by    uuid,
  created_at    timestamptz not null default now(),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz);

create table if not exists he_private.email_sends (
  id            bigserial primary key,
  kind          text not null check (kind in ('reminder', 'campaign', 'test')),
  campaign_id   uuid references he_private.email_campaigns (id) on delete cascade,
  event_id      uuid,
  email         text not null,
  user_id       uuid,
  name          text,
  ticket_path   text,
  status        text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'skipped')),
  error         text,
  provider_id   text,
  attempts      integer not null default 0,
  created_at    timestamptz not null default now(),
  claimed_at    timestamptz,
  sent_at       timestamptz,
  updated_at    timestamptz not null default now());
create unique index if not exists email_sends_campaign_once on he_private.email_sends (campaign_id, email) where campaign_id is not null;
create unique index if not exists email_sends_reminder_once on he_private.email_sends (event_id, email) where kind = 'reminder';
create index if not exists email_sends_open_idx on he_private.email_sends (id) where status in ('queued', 'sending');
create index if not exists email_sends_provider_idx on he_private.email_sends (provider_id) where provider_id is not null;

alter table he_private.email_config    enable row level security;
alter table he_private.email_consent   enable row level security;
alter table he_private.email_campaigns enable row level security;
alter table he_private.email_sends     enable row level security;
revoke all on he_private.email_config, he_private.email_consent, he_private.email_campaigns, he_private.email_sends from public, anon, authenticated;
revoke all on sequence he_private.email_sends_id_seq from public, anon, authenticated;

-- ───────────── 2. helpers ─────────────
create or replace function he_private.email_norm(p text) returns text
language sql immutable set search_path = pg_temp as $$
  select case when length(btrim(coalesce(p, ''))) between 6 and 254 and lower(btrim(p)) ~ '^[^[:space:]@<>,;]+@[^[:space:]@<>,;]+\.[^[:space:]@<>,;]+$' then lower(btrim(p)) end
$$;

-- an event an e-mail may talk about: public, approved, not removed / hidden / discontinued / memorial
create or replace function he_private.email_event_ok(e public.events) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select e.status = 'active' and e.removed_at is null and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
         and coalesce(e.moderation_status, 'approved') = 'approved' and e.memorial_group_id is null
$$;

-- Who holds a place at which event: a free RSVP or paid ticket order, a seat held by an account (claimed pass, transfer, birthday package guest).
-- A phone-only account has no e-mail of its own: its optional (unverified) contact_email in the profile metadata stands in.
create or replace function he_private.email_guest_events()
returns table (email text, user_id uuid, name text, event_id uuid, source text, ticket_path text, booked_at timestamptz)
language sql stable security definer set search_path = public, he_private, auth, pg_temp as $$
  select he_private.email_norm(r.email), r.user_id, nullif(btrim(r.name), ''), r.event_id,
         case when r.pay_status = 'paid' then 'ticket' else 'rsvp' end, '/ticket/' || r.token, r.created_at
    from public.reservations r
   where (r.pay_status is null or r.pay_status in ('paid', 'reserved')) and he_private.email_norm(r.email) is not null
  union all
  select he_private.email_norm(coalesce(nullif(btrim(u.email), ''), u.raw_user_meta_data ->> 'contact_email')), s.holder_id, nullif(btrim(s.holder_name), ''), s.event_id,
         case when s.pass_id is not null then 'pass' else 'ticket' end, '/t/' || s.view_id, s.created_at
    from public.ticket_seats s join auth.users u on u.id = s.holder_id
   where s.status in ('paid', 'free', 'comp', 'reserved')
     and he_private.email_norm(coalesce(nullif(btrim(u.email), ''), u.raw_user_meta_data ->> 'contact_email')) is not null
$$;

-- ───────────── 3. consent (the API calls these with the service role, after checking the signed-in caller) ─────────────
-- p_own: the address is the signed-in account's own (its sign-in e-mail or its contact_email). Anyone may record an opt-in for an address they typed
-- into a booking form; only the owner (or the same account) may re-subscribe an address that unsubscribed, or touch a row another account holds.
create or replace function public.email_consent_set(p_user_id uuid, p_email text, p_opt_in boolean, p_source text default 'other', p_own boolean default false)
returns jsonb language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare e text := he_private.email_norm(p_email); c he_private.email_consent; src text := coalesce(p_source, 'other');
begin
  if e is null then raise exception 'validation: Enter a valid email address'; end if;
  if src not in ('rsvp', 'checkout', 'claim', 'signup', 'package', 'profile', 'other') then src := 'other'; end if;
  select * into c from he_private.email_consent where email = e for update;
  if found then
    if c.suppressed_reason is not null then return jsonb_build_object('ok', false, 'marketing_opt_in', false, 'blocked', 'suppressed'); end if;
    if not p_own and c.user_id is not null and p_user_id is distinct from c.user_id then return jsonb_build_object('ok', false, 'marketing_opt_in', c.marketing_opt_in, 'blocked', 'not_yours'); end if;
    if p_opt_in and c.unsubscribed_at is not null and not (p_own or p_user_id is not distinct from c.user_id) then
      return jsonb_build_object('ok', false, 'marketing_opt_in', false, 'blocked', 'unsubscribed');
    end if;
    if p_opt_in then
      update he_private.email_consent set marketing_opt_in = true, unsubscribed_at = null, user_id = coalesce(user_id, p_user_id),
             opted_in_at = case when marketing_opt_in then opted_in_at else now() end,
             opted_in_source = case when marketing_opt_in then opted_in_source else src end, updated_at = now() where email = e;
    else
      update he_private.email_consent set marketing_opt_in = false, unsubscribed_at = case when marketing_opt_in then now() else unsubscribed_at end,
             user_id = coalesce(user_id, p_user_id), updated_at = now() where email = e;
    end if;
  elsif p_opt_in then
    insert into he_private.email_consent (email, user_id, marketing_opt_in, opted_in_at, opted_in_source) values (e, p_user_id, true, now(), src);
  else
    return jsonb_build_object('ok', true, 'marketing_opt_in', false);
  end if;
  return jsonb_build_object('ok', true, 'marketing_opt_in', p_opt_in);
end $$;

create or replace function public.email_consent_mine(p_user_id uuid, p_emails text[] default '{}')
returns jsonb language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select jsonb_build_object(
    'opt_in', coalesce(bool_or(c.marketing_opt_in and c.suppressed_reason is null), false),
    'unsubscribed', coalesce(bool_or(c.unsubscribed_at is not null), false),
    'suppressed', coalesce(bool_or(c.suppressed_reason is not null), false))
    from he_private.email_consent c
   where c.user_id = p_user_id or c.email = any (array(select he_private.email_norm(x) from unnest(coalesce(p_emails, '{}')) x))
$$;

-- one-click unsubscribe (the link in every marketing e-mail, and the List-Unsubscribe-Post header). The token is the whole credential.
create or replace function public.email_unsubscribe(p_token uuid) returns boolean
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare n integer;
begin
  update he_private.email_consent set marketing_opt_in = false, unsubscribed_at = coalesce(unsubscribed_at, now()), updated_at = now() where unsub_token = p_token;
  get diagnostics n = row_count;
  if n > 0 then
    update he_private.email_sends s set status = 'skipped', error = 'unsubscribed', updated_at = now()
     where s.status = 'queued' and s.kind = 'campaign' and s.email = (select email from he_private.email_consent where unsub_token = p_token);
  end if;
  return n > 0;
end $$;

-- bounce / spam complaint from the Resend webhook: stop e-mailing this address (marketing AND reminders)
create or replace function public.email_suppress(p_email text, p_reason text) returns void
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare e text := he_private.email_norm(p_email);
begin
  if e is null or p_reason not in ('bounced', 'complained') then return; end if;
  insert into he_private.email_consent (email, marketing_opt_in, suppressed_at, suppressed_reason) values (e, false, now(), p_reason)
  on conflict (email) do update set marketing_opt_in = false, suppressed_at = coalesce(he_private.email_consent.suppressed_at, now()),
         suppressed_reason = case when he_private.email_consent.suppressed_reason = 'complained' then 'complained' else p_reason end, updated_at = now();
  update he_private.email_sends set status = 'skipped', error = p_reason, updated_at = now() where email = e and status = 'queued';
end $$;

-- ───────────── 4. config ─────────────
create or replace function public.email_config_get() returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select jsonb_build_object('reminders_enabled', reminders_enabled, 'reminder_lead_hours', reminder_lead_hours, 'mailing_address', mailing_address, 'updated_at', updated_at)
    from he_private.email_config where id
$$;

create or replace function public.email_config_set(p_user_id uuid, p_reminders boolean default null, p_lead integer default null, p_address text default null) returns jsonb
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
begin
  if p_lead is not null and p_lead not between 12 and 48 then raise exception 'validation: Reminder lead time is 12 to 48 hours'; end if;
  if p_address is not null and length(p_address) > 300 then raise exception 'validation: The mailing address is too long'; end if;
  update he_private.email_config set reminders_enabled = coalesce(p_reminders, reminders_enabled), reminder_lead_hours = coalesce(p_lead, reminder_lead_hours),
         mailing_address = coalesce(btrim(p_address), mailing_address), updated_by = p_user_id, updated_at = now() where id;
  return public.email_config_get();
end $$;

-- ───────────── 5. audience (marketing) ─────────────
-- p_filter: { "mode": "past" | "everyone", "event_ids": [uuid], "series_ids": [text], "exclude_rsvped": bool }
--   past      opted-in people who held a place at one of the chosen events, or at any event of the chosen series (recurring_group_id)
--   everyone  every opted-in address (guests, sign-ups, anyone who ticked the box)
--   exclude_rsvped  (default true) leave out people who already hold a place at p_event_id
-- Never includes: not opted in, unsubscribed, bounced / complained.
create or replace function he_private.email_audience_rows(p_event_id uuid, p_filter jsonb)
returns table (email text, name text, user_id uuid, unsub_token uuid)
language plpgsql stable security definer set search_path = he_private, public, pg_temp as $$
declare mode text := coalesce(p_filter ->> 'mode', 'past'); excl boolean := coalesce((p_filter ->> 'exclude_rsvped')::boolean, true);
        evs uuid[] := array(select (x)::uuid from jsonb_array_elements_text(coalesce(p_filter -> 'event_ids', '[]'::jsonb)) x);
        ser text[] := array(select jsonb_array_elements_text(coalesce(p_filter -> 'series_ids', '[]'::jsonb)));
begin
  return query
  with gh as materialized (select g.email, g.event_id, g.name, g.booked_at, e.recurring_group_id as grp
                             from he_private.email_guest_events() g join public.events e on e.id = g.event_id)
  select c.email, (select g.name from gh g where g.email = c.email and g.name is not null order by g.booked_at desc limit 1), c.user_id, c.unsub_token
    from he_private.email_consent c
   where c.marketing_opt_in and c.unsubscribed_at is null and c.suppressed_reason is null
     and (mode = 'everyone' or exists (select 1 from gh g where g.email = c.email and (g.event_id = any (evs) or (g.grp is not null and g.grp = any (ser)))))
     and (not excl or p_event_id is null or not exists (select 1 from gh g where g.email = c.email and g.event_id = p_event_id));
end $$;

create or replace function public.email_audience_count(p_event_id uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select jsonb_build_object('count', (select count(*) from he_private.email_audience_rows(p_event_id, p_filter)),
    'opted_in', (select count(*) from he_private.email_consent where marketing_opt_in and unsubscribed_at is null and suppressed_reason is null),
    'unsubscribed', (select count(*) from he_private.email_consent where unsubscribed_at is not null),
    'suppressed', (select count(*) from he_private.email_consent where suppressed_reason is not null),
    'guests', (select count(distinct g.email) from he_private.email_guest_events() g))
$$;

-- series + recent past events with how many opted-in guests each has (the audience picker)
create or replace function public.email_audience_options() returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  with ok as (select email from he_private.email_consent where marketing_opt_in and unsubscribed_at is null and suppressed_reason is null),
       gh as (select distinct g.email, g.event_id from he_private.email_guest_events() g join ok on ok.email = g.email)
  select jsonb_build_object(
    'series', coalesce((select jsonb_agg(x order by x.guests desc, x.name) from (
        select s.id, coalesce(s.name, 'Series') as name, count(distinct gh.email)::int as guests
          from public.event_series s join public.events e on e.recurring_group_id = s.id left join gh on gh.event_id = e.id
         group by s.id, s.name having count(distinct gh.email) > 0) x), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(x order by x.event_date desc) from (
        select e.id, e.title, e.event_date, count(distinct gh.email)::int as guests
          from public.events e join gh on gh.event_id = e.id
         where e.status = 'active' group by e.id, e.title, e.event_date order by e.event_date desc limit 60) x), '[]'::jsonb))
$$;

-- ───────────── 6. campaigns ─────────────
-- Queues one row per recipient and starts the campaign. Refuses without a mailing address (CAN-SPAM) or an empty audience.
create or replace function public.email_campaign_start(p_user_id uuid, p_event_id uuid, p_name text, p_subject text, p_message text, p_filter jsonb) returns jsonb
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare cid uuid; n integer; addr text;
begin
  select mailing_address into addr from he_private.email_config where id;
  if coalesce(btrim(addr), '') = '' then raise exception 'no_address: Add the mailing address before sending marketing e-mail'; end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and he_private.email_event_ok(e)) then raise exception 'not_found: Event not found'; end if;
  if coalesce(btrim(p_subject), '') = '' then raise exception 'validation: A subject is needed'; end if;
  insert into he_private.email_campaigns (name, subject, message, event_id, filter, created_by)
  values (left(coalesce(nullif(btrim(p_name), ''), p_subject), 120), left(btrim(p_subject), 200), left(coalesce(p_message, ''), 2000), p_event_id, coalesce(p_filter, '{}'::jsonb), p_user_id) returning id into cid;
  insert into he_private.email_sends (kind, campaign_id, event_id, email, user_id, name)
  select 'campaign', cid, p_event_id, a.email, a.user_id, a.name from he_private.email_audience_rows(p_event_id, p_filter) a;
  get diagnostics n = row_count;
  if n = 0 then update he_private.email_campaigns set status = 'cancelled', finished_at = now() where id = cid; raise exception 'empty: Nobody is in this audience'; end if;
  return jsonb_build_object('campaign_id', cid, 'queued', n);
end $$;

-- Hands out up to p_limit queued rows (re-checking consent at send time) and marks them 'sending'. A row stuck 'sending' for 10 minutes is retried.
create or replace function public.email_campaign_claim(p_campaign_id uuid, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare out jsonb; camp he_private.email_campaigns;
begin
  select * into camp from he_private.email_campaigns where id = p_campaign_id;
  if not found then raise exception 'not_found: Campaign not found'; end if;
  if camp.status <> 'sending' then return jsonb_build_object('campaign', to_jsonb(camp), 'items', '[]'::jsonb, 'remaining', 0); end if;
  update he_private.email_sends set status = 'queued', updated_at = now() where campaign_id = p_campaign_id and status = 'sending' and claimed_at < now() - interval '10 minutes';
  -- consent can change between Send and delivery: skip anyone who unsubscribed, bounced or complained meanwhile
  update he_private.email_sends s set status = 'skipped', error = case when c.suppressed_reason is not null then c.suppressed_reason else 'unsubscribed' end, updated_at = now()
    from he_private.email_consent c
   where s.campaign_id = p_campaign_id and s.status = 'queued' and c.email = s.email
     and (not c.marketing_opt_in or c.unsubscribed_at is not null or c.suppressed_reason is not null);
  with pick as (select id from he_private.email_sends where campaign_id = p_campaign_id and status = 'queued' and attempts < 3 order by id limit greatest(1, least(coalesce(p_limit, 50), 100)) for update skip locked),
       up as (update he_private.email_sends s set status = 'sending', attempts = s.attempts + 1, claimed_at = now(), updated_at = now() from pick where s.id = pick.id returning s.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', up.id, 'email', up.email, 'name', up.name, 'unsub_token', c.unsub_token) order by up.id), '[]'::jsonb) into out
    from up join he_private.email_consent c on c.email = up.email;
  perform he_private.email_campaign_close(p_campaign_id);
  return jsonb_build_object('campaign', to_jsonb((select x from he_private.email_campaigns x where id = p_campaign_id)), 'items', out,
    'remaining', (select count(*) from he_private.email_sends where campaign_id = p_campaign_id and status in ('queued', 'sending')));
end $$;

create or replace function he_private.email_campaign_close(p_campaign_id uuid) returns void
language sql security definer set search_path = he_private, pg_temp as $$
  update he_private.email_campaigns c set status = 'sent', finished_at = now()
   where c.id = p_campaign_id and c.status = 'sending' and not exists (select 1 from he_private.email_sends s where s.campaign_id = c.id and (s.status = 'sending' or (s.status = 'queued' and s.attempts < 3)));
$$;

-- p_ok false + p_retry true puts the row back in the queue (up to 3 attempts); anything else ends it.
create or replace function public.email_send_finish(p_id bigint, p_ok boolean, p_provider_id text default null, p_error text default null, p_retry boolean default false) returns void
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare s he_private.email_sends;
begin
  update he_private.email_sends set
      status = case when p_ok then 'sent' when p_retry and attempts < 3 then 'queued' else 'failed' end,
      provider_id = coalesce(p_provider_id, provider_id), error = case when p_ok then null else left(p_error, 300) end,
      sent_at = case when p_ok then now() else sent_at end, updated_at = now()
   where id = p_id returning * into s;
  if s.campaign_id is not null then perform he_private.email_campaign_close(s.campaign_id); end if;
end $$;

-- A delivery / bounce / complaint report from the Resend webhook (matched by the id Resend returned when we sent).
create or replace function public.email_provider_event(p_provider_id text, p_status text) returns boolean
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare s he_private.email_sends; ns text := case p_status when 'delivered' then 'delivered' when 'bounced' then 'bounced' when 'complained' then 'complained' end;
begin
  if ns is null or coalesce(p_provider_id, '') = '' then return false; end if;
  update he_private.email_sends x set status = case when x.status = 'complained' then x.status when ns = 'delivered' and x.status in ('bounced', 'complained') then x.status else ns end, updated_at = now()
   where x.provider_id = p_provider_id returning x.* into s;
  if not found then return false; end if;
  if ns in ('bounced', 'complained') then perform public.email_suppress(s.email, ns); end if;
  return true;
end $$;

create or replace function public.email_log_test(p_user_id uuid, p_event_id uuid, p_email text, p_ok boolean, p_provider_id text default null, p_error text default null) returns void
language sql security definer set search_path = he_private, public, pg_temp as $$
  insert into he_private.email_sends (kind, event_id, email, user_id, status, provider_id, error, attempts, sent_at)
  values ('test', p_event_id, coalesce(he_private.email_norm(p_email), 'invalid'), p_user_id, case when p_ok then 'sent' else 'failed' end, p_provider_id, left(p_error, 300), 1, case when p_ok then now() end)
$$;

create or replace function public.email_campaigns_list(p_limit integer default 30) returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
    select c.id, c.name, c.subject, c.status, c.created_at, c.finished_at, c.event_id, e.title as event_title,
           count(s.id)::int as total, count(*) filter (where s.status in ('sent', 'delivered'))::int as sent, count(*) filter (where s.status = 'delivered')::int as delivered,
           count(*) filter (where s.status = 'failed')::int as failed, count(*) filter (where s.status in ('bounced', 'complained'))::int as bounced,
           count(*) filter (where s.status = 'skipped')::int as skipped, count(*) filter (where s.status in ('queued', 'sending'))::int as waiting
      from he_private.email_campaigns c left join public.events e on e.id = c.event_id left join he_private.email_sends s on s.campaign_id = c.id
     group by c.id, e.title order by c.created_at desc limit greatest(1, least(coalesce(p_limit, 30), 100))) x
$$;

create or replace function public.email_campaign_detail(p_campaign_id uuid) returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select jsonb_build_object('campaign', to_jsonb(c), 'recipients', coalesce((select jsonb_agg(jsonb_build_object('email', s.email, 'name', s.name, 'status', s.status, 'error', s.error, 'sent_at', s.sent_at) order by s.id)
                                                                              from he_private.email_sends s where s.campaign_id = c.id), '[]'::jsonb))
    from he_private.email_campaigns c where c.id = p_campaign_id
$$;

-- ───────────── 7. reminders (transactional: about an event the person already RSVP'd to / bought) ─────────────
-- Window: events starting between 2 hours from now and (lead + 12) hours from now. A once-a-day run therefore reminds everyone 12-36 hours ahead (lead 24),
-- and a late booker the next day. One reminder per (event, address), ever. Only when reminders_enabled. Bounced / complained addresses are skipped;
-- an unsubscribe from marketing does NOT stop a reminder for an event they hold a place at.
create or replace function public.email_reminder_claim(p_limit integer default 40, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = he_private, public, pg_temp as $$
declare cfg he_private.email_config; hi timestamptz; lo timestamptz; items jsonb; skipped integer;
begin
  select * into cfg from he_private.email_config where id;
  if not coalesce(cfg.reminders_enabled, false) then return jsonb_build_object('enabled', false, 'items', '[]'::jsonb, 'remaining', 0); end if;
  lo := p_now + interval '2 hours'; hi := p_now + make_interval(hours => cfg.reminder_lead_hours + 12);
  update he_private.email_sends set status = 'queued', updated_at = now() where kind = 'reminder' and status = 'sending' and claimed_at < p_now - interval '10 minutes';
  insert into he_private.email_sends (kind, event_id, email, user_id, name, ticket_path)
  select distinct on (g.event_id, g.email) 'reminder', g.event_id, g.email, g.user_id, g.name, g.ticket_path
    from he_private.email_guest_events() g join public.events e on e.id = g.event_id
   where he_private.email_event_ok(e) and e.starts_at > lo and e.starts_at <= hi and g.booked_at <= p_now - interval '1 hour'
     and not exists (select 1 from he_private.email_consent c where c.email = g.email and c.suppressed_reason is not null)
   order by g.event_id, g.email, g.booked_at desc
  on conflict do nothing;
  with pick as (select s.id from he_private.email_sends s join public.events e on e.id = s.event_id
                 where s.kind = 'reminder' and s.status = 'queued' and s.attempts < 3 and e.starts_at > p_now
                 order by s.id limit greatest(1, least(coalesce(p_limit, 40), 100)) for update of s skip locked),
       up as (update he_private.email_sends s set status = 'sending', attempts = s.attempts + 1, claimed_at = p_now, updated_at = now() from pick where s.id = pick.id returning s.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', up.id, 'email', up.email, 'name', up.name, 'ticket_path', up.ticket_path, 'event', (
           select jsonb_build_object('id', e.id, 'title', e.title, 'flyer_url', e.flyer_url, 'venue', e.venue, 'venue_address', e.venue_address, 'event_date', e.event_date, 'end_date', e.end_date,
                                     'start_time', e.start_time, 'end_time', e.end_time, 'starts_at', e.starts_at, 'event_tz', e.event_tz, 'event_dates', e.event_dates, 'rsvp_perk', e.rsvp_perk)
             from public.events e where e.id = up.event_id)) order by up.id), '[]'::jsonb) into items from up;
  return jsonb_build_object('enabled', true, 'items', items, 'remaining', (select count(*) from he_private.email_sends where kind = 'reminder' and status in ('queued', 'sending')));
end $$;

-- The public facts of one event, for the .ics link and the e-mail previews (same visibility rule as the site).
create or replace function public.email_event_public(p_event_id uuid) returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select jsonb_build_object('id', e.id, 'title', e.title, 'flyer_url', e.flyer_url, 'venue', e.venue, 'venue_address', e.venue_address, 'event_date', e.event_date, 'end_date', e.end_date,
                            'start_time', e.start_time, 'end_time', e.end_time, 'starts_at', e.starts_at, 'event_tz', e.event_tz, 'event_dates', e.event_dates, 'rsvp_perk', e.rsvp_perk,
                            'rsvp_enabled', e.rsvp_enabled, 'sell_tickets', e.sell_tickets, 'ticket_url', e.ticket_url, 'description', left(e.description, 600))
    from public.events e where e.id = p_event_id and he_private.email_event_ok(e)
$$;

create or replace function public.email_reminder_stats() returns jsonb
language sql stable security definer set search_path = he_private, public, pg_temp as $$
  select jsonb_build_object('sent', count(*) filter (where status in ('sent', 'delivered')), 'failed', count(*) filter (where status in ('failed', 'bounced', 'complained')),
                            'last_sent_at', max(sent_at)) from he_private.email_sends where kind = 'reminder'
$$;

-- ───────────── 8. grants: service role only ─────────────
revoke all on function he_private.email_norm(text), he_private.email_event_ok(public.events), he_private.email_guest_events(), he_private.email_audience_rows(uuid, jsonb), he_private.email_campaign_close(uuid) from public, anon, authenticated;
revoke all on function public.email_consent_set(uuid, text, boolean, text, boolean), public.email_consent_mine(uuid, text[]), public.email_unsubscribe(uuid), public.email_suppress(text, text),
  public.email_config_get(), public.email_config_set(uuid, boolean, integer, text), public.email_audience_count(uuid, jsonb), public.email_audience_options(),
  public.email_campaign_start(uuid, uuid, text, text, text, jsonb), public.email_campaign_claim(uuid, integer), public.email_send_finish(bigint, boolean, text, text, boolean),
  public.email_provider_event(text, text), public.email_log_test(uuid, uuid, text, boolean, text, text), public.email_campaigns_list(integer), public.email_campaign_detail(uuid),
  public.email_reminder_claim(integer, timestamptz), public.email_event_public(uuid), public.email_reminder_stats() from public, anon, authenticated;
grant execute on function public.email_consent_set(uuid, text, boolean, text, boolean), public.email_consent_mine(uuid, text[]), public.email_unsubscribe(uuid), public.email_suppress(text, text),
  public.email_config_get(), public.email_config_set(uuid, boolean, integer, text), public.email_audience_count(uuid, jsonb), public.email_audience_options(),
  public.email_campaign_start(uuid, uuid, text, text, text, jsonb), public.email_campaign_claim(uuid, integer), public.email_send_finish(bigint, boolean, text, text, boolean),
  public.email_provider_event(text, text), public.email_log_test(uuid, uuid, text, boolean, text, text), public.email_campaigns_list(integer), public.email_campaign_detail(uuid),
  public.email_reminder_claim(integer, timestamptz), public.email_event_public(uuid), public.email_reminder_stats() to service_role;
