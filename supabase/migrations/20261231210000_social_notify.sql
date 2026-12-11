-- Admin e-mail alerts for scheduled social posts (Resend). Additive and idempotent: safe to run any number of times.
-- Run AFTER 20261215000000_admin_social_posting.sql. NOT applied anywhere yet (see README.md).
--
-- INERT UNTIL SWITCHED ON: he_private.social_notify_config.enabled is false, so the trigger queues nothing and calls nothing.
-- Switch on with enable_social_notify.sql once RESEND_API_KEY (+ the other Vercel env vars) are set and the Vercel code is live.
--
-- How it works
--   1. A trigger on public.social_sets queues one outbox row (he_private.social_notify_outbox) when
--        - a set BECOMES 'scheduled' (social_schedule, or social_roundup_approve with a time / 'now')  -> kind 'scheduled'
--        - the Tuesday cron builds a weekend roundup draft that waits for approval                     -> kind 'roundup_draft'
--      then pokes POST <send_url> (api/social/notify on Vercel) with pg_net. It runs after the write, swallows every error
--      (a notify problem can never fail a schedule), and the request only leaves the database when the transaction commits.
--   2. api/social/notify claims waiting rows with social_notify_claim (service role only), sends the e-mail through Resend and
--      records the outcome with social_notify_finish. A failed send is retried by the next poke or the daily /api/social/tick
--      (up to 5 attempts); rows older than 2 days are dropped, never sent late.
--   3. The endpoint takes no input: it can only send what the trigger queued, to the admins (app_admins) or to the
--      ADMIN_NOTIFY_EMAILS env list. Nothing here stores a secret.

do $$
begin
  if to_regclass('public.social_sets') is null then raise exception 'run 20261215000000_admin_social_posting.sql first'; end if;
end $$;

create schema if not exists he_private;   -- exists on prod already; its schema grants are left as they are

-- ───────────── 1. config + queue (private) ─────────────
create table if not exists he_private.social_notify_config (
  id              boolean primary key default true check (id),
  enabled         boolean not null default false,
  notify_roundup  boolean not null default true,     -- also mail when the weekly roundup draft is ready to approve
  send_url        text    not null default 'https://highenergy.app/api/social/notify',
  updated_at      timestamptz not null default now());
insert into he_private.social_notify_config (id) values (true) on conflict (id) do nothing;

create table if not exists he_private.social_notify_outbox (
  id           bigserial primary key,
  set_id       uuid not null,
  kind         text not null check (kind in ('scheduled', 'roundup_draft')),
  created_at   timestamptz not null default now(),
  claimed_at   timestamptz,
  attempts     integer not null default 0,
  sent_at      timestamptz,
  error        text);
create index if not exists social_notify_outbox_open_idx on he_private.social_notify_outbox (id) where sent_at is null;

alter table he_private.social_notify_config enable row level security;
alter table he_private.social_notify_outbox enable row level security;
revoke all on he_private.social_notify_config, he_private.social_notify_outbox from public, anon, authenticated;
revoke all on sequence he_private.social_notify_outbox_id_seq from public, anon, authenticated;

-- ───────────── 2. trigger ─────────────
create or replace function he_private.social_notify_trg() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare c he_private.social_notify_config; k text;
begin
  begin
    select * into c from he_private.social_notify_config where id;
    if not coalesce(c.enabled, false) then return null; end if;
    if tg_op = 'INSERT' then
      if new.kind = 'roundup' and new.status = 'draft' and c.notify_roundup then k := 'roundup_draft'; end if;
    elsif new.status = 'scheduled' and old.status is distinct from 'scheduled' then
      k := 'scheduled';
    end if;
    if k is null then return null; end if;
    insert into he_private.social_notify_outbox (set_id, kind) values (new.id, k);
    if c.send_url is not null and to_regnamespace('net') is not null then
      execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
        using c.send_url, '{"source":"trigger"}'::jsonb, '{"Content-Type":"application/json"}'::jsonb;
    end if;
  exception when others then
    raise warning 'social notify: % (set %)', sqlerrm, new.id;
  end;
  return null;
end $$;
revoke all on function he_private.social_notify_trg() from public, anon, authenticated;

drop trigger if exists social_notify_after_write on public.social_sets;
create trigger social_notify_after_write after insert or update of status on public.social_sets
  for each row execute function he_private.social_notify_trg();

-- ───────────── 3. service RPCs (Vercel function only) ─────────────
-- Claim up to p_limit waiting rows. Returns [{ id, kind, set, events, created_by_email, targets, admin_emails }]; the set JSON
-- has no tokens, targets are display names only, e-mail addresses are admins' (app_admins) and the scheduling admin's.
create or replace function public.social_notify_claim(p_limit integer default 5) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r he_private.social_notify_outbox; s public.social_sets; out jsonb := '[]'::jsonb; admins text[]; actor uuid; who text; tg jsonb;
begin
  perform public.he_social_require_service();
  update he_private.social_notify_outbox set sent_at = now(), error = 'expired' where sent_at is null and created_at < now() - interval '2 days';
  select coalesce(array_agg(distinct lower(u.email)), '{}') into admins
    from public.app_admins a join auth.users u on u.id = a.user_id where u.email is not null and u.email <> '';
  for r in select * from he_private.social_notify_outbox
            where sent_at is null and attempts < 5 and (claimed_at is null or claimed_at < now() - interval '10 minutes')
            order by id limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked loop
    select * into s from public.social_sets where id = r.set_id;
    if not found then
      update he_private.social_notify_outbox set sent_at = now(), error = 'set_gone' where id = r.id;
    elsif r.kind = 'scheduled' and s.status <> 'scheduled' then
      update he_private.social_notify_outbox set sent_at = now(), error = 'no_longer_scheduled' where id = r.id;
    else
      update he_private.social_notify_outbox set claimed_at = now(), attempts = attempts + 1 where id = r.id;
      actor := case when r.kind = 'scheduled' then coalesce((select p.created_by from public.social_posts p where p.set_id = s.id and p.status = 'scheduled' order by p.created_at desc limit 1), s.approved_by, s.created_by) else null end;
      select u.email into who from auth.users u where u.id = actor;
      select coalesce(jsonb_agg(x.label order by x.label), '[]'::jsonb) into tg from (
        select c.platform || ': ' || case when c.username is not null and c.username <> '' then '@' || c.username else coalesce(nullif(c.display_name, ''), c.account_id) end as label
          from public.social_connections c
          join he_private.social_post_targets pt on pt.connection_id = c.id and pt.enabled
          join public.app_admins a on a.user_id = c.owner_id
         where c.status = 'active' and (c.platform = 'facebook_page' and 'facebook' = any (s.platforms) or c.platform = 'instagram' and 'instagram' = any (s.platforms))) x;
      out := out || jsonb_build_array(jsonb_build_object(
        'id', r.id, 'kind', r.kind, 'attempt', r.attempts + 1,
        'set', public.he_social_set_json(s.id, false),
        'events', public.he_social_cards(public.he_social_set_ids(s.id)),
        'created_by_email', who, 'targets', tg, 'admin_emails', to_jsonb(admins)));
    end if;
  end loop;
  return out;
end $$;

create or replace function public.social_notify_finish(p_id bigint, p_ok boolean, p_error text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.he_social_require_service();
  if coalesce(p_ok, false) then
    update he_private.social_notify_outbox set sent_at = now(), error = null where id = p_id;
  else
    update he_private.social_notify_outbox set claimed_at = null, error = left(coalesce(p_error, 'failed'), 300) where id = p_id and sent_at is null;
  end if;
  return jsonb_build_object('id', p_id, 'ok', coalesce(p_ok, false));
end $$;

revoke all on function public.social_notify_claim(integer), public.social_notify_finish(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.social_notify_claim(integer), public.social_notify_finish(bigint, boolean, text) to service_role;
