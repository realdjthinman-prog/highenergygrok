-- Admin event tools: ownership, cancel/postpone with a reason, hide/discontinue, audit log, owner reassign, lineup editor.
-- Additive and idempotent: safe to run any number of times. Run AFTER 20261209000000_auth_ownership.sql and
-- 20261209020000_flyer_dedup_engine.sql (20261210010000_user_calendar_entries.sql is optional: saver notifications switch on
-- by themselves once that table exists).
-- RE-RUN THIS FILE after any re-run of 20261209000000_auth_ownership.sql: that file redefines update_event / remove_event /
-- restore_event without the audit log and the status reason.
--
--  A  owner_id = auth.uid() on every insert path (trigger); admin_claim_unowned_events() gives the null-owner events to the admin.
--  B  status_changed_at stamped on every status change (trigger, any path); status_reason column; savers get an in-app notice.
--  C  admin_set_event_visibility(): hide / unhide / discontinue / undiscontinue (app_admins only, checked in the database).
--     admin_list_events(): search (title, venue, address, day) + paging for the admin "All events" tab.
--  D  admin_audit_log: every admin action on someone else's event, every SQL-editor action, merges/undos, lineup self-removals.
--  E  admin_find_users() + admin_set_event_owner().
--  F  lineup: list_event_lineup, lineup_add, lineup_update, lineup_reorder, lineup_remove, my_lineup_events.
--     Owner/admin edit everything; a listed person (people.auth_user_id) can only remove themselves.

-- ───────────── 0. columns ─────────────
alter table public.events
  add column if not exists status_reason     text,
  add column if not exists status_changed_at timestamptz,
  add column if not exists hidden_reason     text,
  add column if not exists hidden_at         timestamptz,
  add column if not exists hidden_batch      text;
comment on column public.events.status_reason is 'Why the event was cancelled or postponed (shown with the banner). Cleared when the status goes back to active.';

-- ───────────── 1. audit log (D) ─────────────
create table if not exists public.admin_audit_log (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  actor       uuid,                 -- auth.uid(); null = SQL editor / service role
  actor_kind  text not null,        -- admin | sql | self | owner
  action      text not null,
  event_id    uuid,
  before      jsonb,
  after       jsonb,
  reason      text
);
create index if not exists admin_audit_log_event_idx on public.admin_audit_log (event_id, created_at desc);
create index if not exists admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from public, anon, authenticated;
grant select on public.admin_audit_log to authenticated;
drop policy if exists admin_audit_log_admin_read on public.admin_audit_log;
create policy admin_audit_log_admin_read on public.admin_audit_log for select to authenticated using (public.he_is_admin());
revoke all on sequence public.admin_audit_log_id_seq from public, anon, authenticated;

-- Internal writer (not callable by clients).
create or replace function public.he_audit(p_action text, p_event_id uuid, p_before jsonb default null, p_after jsonb default null,
                                           p_reason text default null, p_kind text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
  values (auth.uid(),
          coalesce(p_kind, case when auth.uid() is null then 'sql' when public.he_is_admin() then 'admin' else 'owner' end),
          p_action, p_event_id, p_before, p_after, nullif(btrim(coalesce(p_reason, '')), ''));
end $$;

-- True when an admin session acts on an event it does not own (SQL editor / service role always count).
create or replace function public.he_admin_acting_on_other(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.he_session_is_admin()
     and (auth.uid() is null or not exists (select 1 from public.events e where e.id = p_event_id and e.owner_id = auth.uid()))
$$;

create or replace function public.he_require_admin() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.he_session_is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
end $$;

-- ───────────── 2. ownership (A) ─────────────
-- Every insert path (submit_flyer, Create Event, any future one) gets the creator as owner. SQL-editor imports (no JWT) keep null.
create or replace function public.he_events_default_owner() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.owner_id is null and auth.uid() is not null then new.owner_id := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists he_events_default_owner on public.events;
create trigger he_events_default_owner before insert on public.events for each row execute function public.he_events_default_owner();

-- One-time: give every event with no owner to the admin. SQL editor / service role only.
-- p_admin: '' / null when app_admins has exactly one row; otherwise that admin's user id or email.
-- p_apply false = preview only (changes nothing).
create or replace function public.admin_claim_unowned_events(p_admin text default null, p_apply boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n_admins int; admin_id uuid; choice text := nullif(btrim(coalesce(p_admin, '')), ''); n_unowned int; n_done int := 0; ids uuid[];
begin
  if auth.uid() is not null or not public.he_session_is_admin() then raise exception 'Run this in the Supabase SQL editor' using errcode = '42501'; end if;
  select count(*) into n_admins from public.app_admins;
  if choice is null then
    if n_admins = 0 then raise exception 'app_admins is empty: add the admin first'; end if;
    if n_admins > 1 then
      raise exception 'app_admins has % rows: put the admin''s user id or email in p_admin. Admins: %', n_admins,
        (select string_agg(a.user_id::text || coalesce(' ' || u.email, ''), ', ') from public.app_admins a left join auth.users u on u.id = a.user_id);
    end if;
    select user_id into admin_id from public.app_admins;
  elsif choice ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select a.user_id into admin_id from public.app_admins a where a.user_id = choice::uuid;
  else
    select a.user_id into admin_id from public.app_admins a join auth.users u on u.id = a.user_id where lower(u.email) = lower(choice);
  end if;
  if admin_id is null then raise exception '% is not in app_admins', choice; end if;
  select count(*), array_agg(id order by id) into n_unowned, ids from public.events where owner_id is null;
  if p_apply and n_unowned > 0 then
    update public.events set owner_id = admin_id where owner_id is null;
    get diagnostics n_done = row_count;
    insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
    select null, 'sql', 'claim_unowned', x, jsonb_build_object('owner_id', null), jsonb_build_object('owner_id', admin_id), 'existing flyers go to the admin'
      from unnest(ids) x;
  end if;
  return jsonb_build_object(
    'admin_user_id', admin_id, 'admins_total', n_admins, 'mode', case when p_apply then 'applied' else 'preview' end,
    'events_total', (select count(*) from public.events),
    'unowned_before', n_unowned, 'assigned', n_done,
    'unowned_after', (select count(*) from public.events where owner_id is null),
    'owned_by_admin', (select count(*) from public.events where owner_id = admin_id),
    'owned_by_others', (select count(*) from public.events where owner_id is not null and owner_id <> admin_id));
end $$;

-- ───────────── 3. status: stamp, reason, savers (B) ─────────────
create or replace function public.he_events_status_stamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status is distinct from old.status and new.status_changed_at is not distinct from old.status_changed_at then
    new.status_changed_at := now();
  end if;
  if coalesce(new.status, 'active') = 'active' then new.status_reason := null; end if;
  return new;
end $$;
drop trigger if exists he_events_status_stamp on public.events;
create trigger he_events_status_stamp before update of status, status_reason on public.events
  for each row execute function public.he_events_status_stamp();

-- In-app notice to everyone who saved the event (user_calendar_entries), except the person making the change.
-- HOOK: email / push to savers would go here (not built). Returns how many notices were written.
create or replace function public.he_notify_savers(p_event_id uuid, p_kind text, p_title text, p_body text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer := 0;
begin
  if to_regclass('public.user_calendar_entries') is null or to_regclass('public.notifications') is null then return 0; end if;
  execute 'insert into public.notifications (user_id, kind, event_id, title, body)
           select distinct c.user_id, $2, $1, $3, $4 from public.user_calendar_entries c
            where c.event_id = $1 and c.user_id is distinct from auth.uid()'
    using p_event_id, p_kind, p_title, p_body;
  get diagnostics n = row_count;
  return n;
end $$;

-- Same copy as the original: "<title> has been cancelled" / the reason, or "This event has been cancelled."
create or replace function public.he_events_status_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status in ('cancelled', 'postponed') and new.status is distinct from old.status and coalesce(old.status, '') <> 'removed' then
    perform public.he_notify_savers(new.id, 'event_' || new.status,
      format('%s has been %s', coalesce(nullif(btrim(new.title), ''), 'An event you saved'), new.status),
      coalesce(nullif(btrim(new.status_reason), ''), format('This event has been %s.', new.status)));
  end if;
  return null;
end $$;
drop trigger if exists he_events_status_notify on public.events;
create trigger he_events_status_notify after update of status on public.events
  for each row execute function public.he_events_status_notify();

-- update_event: as before, plus status_reason (required when moving to cancelled/postponed) and the audit log.
create or replace function public.update_event(p_event_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare k text; sets text := ''; allowed text[] := public.he_editable_columns() || array['status_reason']; r jsonb; b jsonb;
        old_status text; new_status text;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can edit it' using errcode = '42501'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'update_event: patch must be an object'; end if;
  select to_jsonb(e) into b from public.events e where e.id = p_event_id;
  if b is null then raise exception 'update_event: event not found'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'update_event: % cannot be changed here', k; end if;
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = k) then continue; end if;
    sets := sets || case when sets = '' then '' else ', ' end || format('%1$I = r.%1$I', k);
  end loop;
  if p_patch ? 'status' and coalesce(p_patch->>'status', 'active') not in ('active', 'cancelled', 'postponed') then
    raise exception 'update_event: status must be active, cancelled or postponed';
  end if;
  old_status := coalesce(b->>'status', 'active');
  new_status := case when p_patch ? 'status' then coalesce(p_patch->>'status', 'active') else old_status end;
  if new_status <> old_status and new_status in ('cancelled', 'postponed')
     and nullif(btrim(coalesce(p_patch->>'status_reason', '')), '') is null then
    raise exception 'update_event: say why the event is %', new_status;
  end if;
  if p_patch ? 'venue_id' and p_patch->>'venue_id' is not null and not exists (select 1 from public.venues where id = (p_patch->>'venue_id')::uuid) then
    raise exception 'update_event: venue % does not exist', p_patch->>'venue_id';
  end if;
  if sets <> '' then
    execute format('update public.events e set %s from jsonb_populate_record(null::public.events, $1) r where e.id = $2', sets) using p_patch, p_event_id;
  end if;
  select to_jsonb(e) into r from public.events e where e.id = p_event_id;
  if public.he_admin_acting_on_other(p_event_id) then
    perform public.he_audit('update_event', p_event_id,
      (select jsonb_object_agg(x, b->x) from jsonb_object_keys(p_patch) x),
      (select jsonb_object_agg(x, r->x) from jsonb_object_keys(p_patch) x),
      p_patch->>'status_reason');
  end if;
  return r;
end $$;

create or replace function public.remove_event(p_event_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can remove it' using errcode = '42501'; end if;
  update public.events set status_before_removed = status, hidden_before_removed = coalesce(is_hidden, false), status = 'removed', is_hidden = true, removed_at = now(), removed_by = auth.uid()
   where id = p_event_id and removed_at is null;
  get diagnostics n = row_count;
  if n > 0 and public.he_admin_acting_on_other(p_event_id) then
    perform public.he_audit('remove_event', p_event_id,
      (select jsonb_build_object('status', status_before_removed, 'is_hidden', hidden_before_removed) from public.events where id = p_event_id),
      jsonb_build_object('status', 'removed', 'is_hidden', true));
  end if;
end $$;

create or replace function public.restore_event(p_event_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can restore it' using errcode = '42501'; end if;
  update public.events set status = coalesce(nullif(status_before_removed, 'removed'), 'active'), status_before_removed = null,
         is_hidden = coalesce(hidden_before_removed, false), hidden_before_removed = null, removed_at = null, removed_by = null
   where id = p_event_id and removed_at is not null;
  get diagnostics n = row_count;
  if n > 0 and public.he_admin_acting_on_other(p_event_id) then
    perform public.he_audit('restore_event', p_event_id, jsonb_build_object('status', 'removed'),
      (select jsonb_build_object('status', status, 'is_hidden', is_hidden) from public.events where id = p_event_id));
  end if;
end $$;

-- ───────────── 4. hide / discontinue (C) ─────────────
-- null = leave as is. Hidden and discontinued events are already out of the public feed (src/lib/feed.js).
create or replace function public.admin_set_event_visibility(p_event_id uuid, p_hidden boolean default null, p_discontinued boolean default null,
                                                            p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.events; b jsonb; a jsonb; acts text[] := '{}';
begin
  perform public.he_require_admin();
  select * into e from public.events where id = p_event_id;
  if not found then raise exception 'Event not found'; end if;
  if e.removed_at is not null and p_hidden is not null then raise exception 'This event was removed: restore it first'; end if;
  b := jsonb_build_object('is_hidden', coalesce(e.is_hidden, false), 'is_discontinued', coalesce(e.is_discontinued, false), 'hidden_reason', e.hidden_reason);
  update public.events set
    is_hidden       = coalesce(p_hidden, is_hidden),
    is_discontinued = coalesce(p_discontinued, is_discontinued),
    hidden_reason   = case when p_hidden is true then nullif(btrim(coalesce(p_reason, '')), '') when p_hidden is false then null else hidden_reason end,
    hidden_at       = case when p_hidden is true then now() when p_hidden is false then null else hidden_at end,
    hidden_batch    = case when p_hidden is not null then null else hidden_batch end
   where id = p_event_id;
  select jsonb_build_object('is_hidden', coalesce(is_hidden, false), 'is_discontinued', coalesce(is_discontinued, false), 'hidden_reason', hidden_reason)
    into a from public.events where id = p_event_id;
  if p_hidden is true then acts := acts || 'hide'::text; elsif p_hidden is false then acts := acts || 'unhide'::text; end if;
  if p_discontinued is true then acts := acts || 'discontinue'::text; elsif p_discontinued is false then acts := acts || 'undiscontinue'::text; end if;
  if cardinality(acts) > 0 then perform public.he_audit(array_to_string(acts, '+'), p_event_id, b, a, p_reason); end if;
  return a;
end $$;

-- Admin "All events": search + paging. p_query matches title / venue / address (case-insensitive, literal);
-- p_day matches the event day; p_filter: all | live | hidden | discontinued | cancelled | removed | no_owner.
create or replace function public.admin_list_events(p_query text default null, p_day date default null, p_filter text default 'all',
                                                   p_limit integer default 25, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; lim int := least(greatest(coalesce(p_limit, 25), 1), 100);
        off int := greatest(coalesce(p_offset, 0), 0); total int; rows jsonb;
begin
  perform public.he_require_admin();
  if q is not null then pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  with base as (
    select e.* from public.events e
     where (pat is null or e.title ilike pat or e.venue ilike pat or coalesce(e.venue_address, '') ilike pat)
       and (p_day is null or public.he_event_day(e.event_date) = p_day)
       and case coalesce(p_filter, 'all')
             when 'live'         then e.removed_at is null and not coalesce(e.is_hidden, false) and not coalesce(e.is_discontinued, false)
             when 'hidden'       then e.removed_at is null and coalesce(e.is_hidden, false)
             when 'discontinued' then coalesce(e.is_discontinued, false)
             when 'cancelled'    then e.status in ('cancelled', 'postponed')
             when 'removed'      then e.removed_at is not null
             when 'no_owner'     then e.owner_id is null
             else true end)
  select (select count(*) from base),
         coalesce((select jsonb_agg(x.j order by x.d desc nulls last, x.id) from (
            select (to_jsonb(b) - 'primary_extracted' - 'field_sources' - 'legacy_extra' - 'blur_data_url')
                     || jsonb_build_object('owner_email', u.email) as j, b.event_date::text as d, b.id
              from base b left join auth.users u on u.id = b.owner_id
             order by b.event_date desc nulls last, b.id limit lim offset off) x), '[]'::jsonb)
    into total, rows;
  return jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
end $$;

-- ───────────── 5. owner reassign (E) ─────────────
create or replace function public.admin_find_users(p_query text) returns table (user_id uuid, email text, name text, is_admin boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text;
begin
  perform public.he_require_admin();
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select u.id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = u.id order by p.name limit 1),
           exists (select 1 from public.app_admins a where a.user_id = u.id)
      from auth.users u
     where u.email ilike pat or exists (select 1 from public.people p where p.auth_user_id = u.id and p.name ilike pat)
     order by u.email limit 20;
end $$;

create or replace function public.admin_set_event_owner(p_event_id uuid, p_user_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare old_owner uuid;
begin
  perform public.he_require_admin();
  select owner_id into old_owner from public.events where id = p_event_id;
  if not found then raise exception 'Event not found'; end if;
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'No such user'; end if;
  if old_owner is not distinct from p_user_id then return jsonb_build_object('owner_id', p_user_id, 'changed', false); end if;
  update public.events set owner_id = p_user_id where id = p_event_id;
  perform public.he_audit('set_owner', p_event_id, jsonb_build_object('owner_id', old_owner), jsonb_build_object('owner_id', p_user_id), p_reason);
  return jsonb_build_object('owner_id', p_user_id, 'changed', true);
end $$;

-- ───────────── 6. lineup editor (F) ─────────────
create or replace function public.he_lineup_col(p_role text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_role when 'entertainer' then 'performers' when 'host' then 'hosts' when 'sponsor' then 'sponsors' when 'promoter' then 'promoter' end
$$;

-- Drop the name from the text column too (the card falls back to it when no lineup rows of that role are left),
-- unless another row of the same role still carries that name.
create or replace function public.he_lineup_text_drop(p_event_id uuid, p_role text, p_name text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if nullif(btrim(coalesce(p_name, '')), '') is null then return; end if;
  if exists (select 1 from public.event_people ep left join public.people p on p.id = ep.person_id
              where ep.event_id = p_event_id and ep.role = p_role
                and public.normalize_person_name(coalesce(ep.raw_name, p.name)) = public.normalize_person_name(p_name)) then return; end if;
  perform public.he_list_edit(p_event_id, public.he_lineup_col(p_role), null, public.normalize_person_name(p_name), 'person');
end $$;

create or replace function public.list_event_lineup(p_event_id uuid)
returns table (id uuid, person_id uuid, name text, raw_name text, role text, billing_order integer, status text, is_me boolean, can_edit boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare mgr boolean := public.he_can_manage(p_event_id);
begin
  perform public.he_require_user();
  return query
    select ep.id, ep.person_id, p.name, ep.raw_name, ep.role, ep.billing_order, ep.status,
           (p.auth_user_id is not null and p.auth_user_id = auth.uid()), mgr
      from public.event_people ep join public.people p on p.id = ep.person_id
     where ep.event_id = p_event_id and (mgr or coalesce(ep.status, 'confirmed') = 'confirmed' or p.auth_user_id = auth.uid())
     order by ep.role, ep.billing_order nulls last, ep.created_at;
end $$;

create or replace function public.lineup_add(p_event_id uuid, p_role text, p_person_id uuid default null, p_name text default null,
                                             p_billing_order integer default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare pid uuid := p_person_id; nm text := nullif(btrim(coalesce(p_name, '')), ''); rid uuid; ord int;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can change its lineup' using errcode = '42501'; end if;
  if p_role not in ('entertainer', 'promoter', 'sponsor', 'host') then raise exception 'Role must be entertainer, promoter, sponsor or host'; end if;
  if not exists (select 1 from public.events where id = p_event_id and removed_at is null) then raise exception 'Event not found'; end if;
  if pid is not null then
    select coalesce(nm, p.name) into nm from public.people p where p.id = pid;
    if nm is null then raise exception 'No such person'; end if;
  else
    if nm is null then raise exception 'Pick a person or type a name'; end if;
    insert into public.people (name, roles, name_source, verified, source, created_by)
    values (nm, array[p_role], 'lineup_editor', false, 'lineup_editor', auth.uid()) returning id into pid;
  end if;
  ord := coalesce(p_billing_order, (select coalesce(max(billing_order), 0) + 1 from public.event_people where event_id = p_event_id and role = p_role and billing_order < 1000), 1);
  insert into public.event_people (event_id, person_id, role, status, billing_order, raw_name)
  values (p_event_id, pid, p_role, 'confirmed', ord, nm)
  on conflict (event_id, person_id, role) where event_id is not null do nothing
  returning id into rid;
  if rid is null then raise exception '% is already on the lineup as %', nm, p_role; end if;
  perform public.he_list_edit(p_event_id, public.he_lineup_col(p_role), nm, null, 'person');
  if public.he_admin_acting_on_other(p_event_id) then
    perform public.he_audit('lineup_add', p_event_id, null, jsonb_build_object('event_people_id', rid, 'person_id', pid, 'name', nm, 'role', p_role, 'billing_order', ord));
  end if;
  return rid;
end $$;

-- Owner/admin: change role, billing order or the name as printed. null = leave as is.
create or replace function public.lineup_update(p_id uuid, p_role text default null, p_billing_order integer default null, p_raw_name text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare ep public.event_people; nm_old text; nm_new text; role_new text;
begin
  perform public.he_require_actor();
  select * into ep from public.event_people where id = p_id;
  if not found or ep.event_id is null then raise exception 'Lineup entry not found'; end if;
  if not public.he_can_manage(ep.event_id) then raise exception 'Only the event''s owner can change its lineup' using errcode = '42501'; end if;
  role_new := coalesce(p_role, ep.role);
  if role_new not in ('entertainer', 'promoter', 'sponsor', 'host') then raise exception 'Role must be entertainer, promoter, sponsor or host'; end if;
  nm_old := coalesce(ep.raw_name, (select name from public.people where id = ep.person_id));
  nm_new := coalesce(nullif(btrim(coalesce(p_raw_name, '')), ''), nm_old);
  update public.event_people set role = role_new, billing_order = coalesce(p_billing_order, billing_order), raw_name = nm_new where id = p_id;
  if role_new <> ep.role or nm_new is distinct from nm_old then
    perform public.he_lineup_text_drop(ep.event_id, ep.role, nm_old);
    perform public.he_list_edit(ep.event_id, public.he_lineup_col(role_new), nm_new, null, 'person');
  end if;
  if public.he_admin_acting_on_other(ep.event_id) then
    perform public.he_audit('lineup_update', ep.event_id,
      jsonb_build_object('event_people_id', p_id, 'role', ep.role, 'billing_order', ep.billing_order, 'name', nm_old),
      jsonb_build_object('event_people_id', p_id, 'role', role_new, 'billing_order', coalesce(p_billing_order, ep.billing_order), 'name', nm_new));
  end if;
end $$;

-- Owner/admin: p_ids in billing order (1, 2, 3 ...). Ids not on this event are ignored.
create or replace function public.lineup_reorder(p_event_id uuid, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b jsonb;
begin
  perform public.he_require_actor();
  if not public.he_can_manage(p_event_id) then raise exception 'Only the event''s owner can change its lineup' using errcode = '42501'; end if;
  select jsonb_agg(jsonb_build_array(id, billing_order) order by id) into b from public.event_people where event_id = p_event_id and id = any (p_ids);
  update public.event_people ep set billing_order = x.n from unnest(p_ids) with ordinality x(id, n)
   where ep.id = x.id and ep.event_id = p_event_id;
  if public.he_admin_acting_on_other(p_event_id) then
    perform public.he_audit('lineup_reorder', p_event_id, jsonb_build_object('order', b), jsonb_build_object('ids', to_jsonb(p_ids)));
  end if;
end $$;

-- Owner/admin remove anyone; a listed person (people.auth_user_id = me) can remove only their own row.
create or replace function public.lineup_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare ep public.event_people; p public.people; mgr boolean; is_self boolean; nm text;
begin
  perform public.he_require_actor();
  select * into ep from public.event_people where id = p_id;
  if not found or ep.event_id is null then raise exception 'Lineup entry not found'; end if;
  select * into p from public.people where id = ep.person_id;
  mgr := coalesce(public.he_can_manage(ep.event_id), false);
  is_self := coalesce(auth.uid() is not null and p.auth_user_id = auth.uid(), false);  -- null-safe: unlinked people never match
  if not mgr and not is_self then raise exception 'Only the event''s owner can change its lineup' using errcode = '42501'; end if;
  nm := coalesce(ep.raw_name, p.name);
  delete from public.event_people where id = p_id;
  perform public.he_lineup_text_drop(ep.event_id, ep.role, nm);
  if (is_self and not exists (select 1 from public.events where id = ep.event_id and owner_id = auth.uid())) or public.he_admin_acting_on_other(ep.event_id) then
    perform public.he_audit(case when is_self then 'lineup_self_remove' else 'lineup_remove' end, ep.event_id,
      jsonb_build_object('event_people_id', p_id, 'person_id', ep.person_id, 'name', nm, 'role', ep.role, 'billing_order', ep.billing_order),
      null, null, case when is_self and not public.he_is_admin() then 'self' end);
  end if;
end $$;

-- Events where the signed-in user is listed (through a linked person). For the "Listed on" tab.
create or replace function public.my_lineup_events()
returns table (event_people_id uuid, event_id uuid, title text, event_date text, venue text, flyer_url text, role text, name text, is_owner boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_user();
  return query
    select ep.id, e.id, e.title::text, e.event_date::text, e.venue::text, e.flyer_url::text, ep.role, coalesce(ep.raw_name, p.name), e.owner_id = auth.uid()
      from public.event_people ep join public.people p on p.id = ep.person_id join public.events e on e.id = ep.event_id
     where p.auth_user_id = auth.uid() and e.removed_at is null
     order by e.event_date desc nulls last;
end $$;

-- ───────────── 7. merges / undos land in the audit log (D) ─────────────
create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;
create table if not exists he_private.event_merges (
  merged_id uuid primary key, keeper_id uuid not null, batch text not null, merged_at timestamptz not null default now(),
  snapshot jsonb not null, keeper_snapshot jsonb not null, filled jsonb not null default '{}', moved jsonb not null default '{}', undone_at timestamptz);

create or replace function public.he_audit_event_merges() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    perform public.he_audit('merge', new.keeper_id,
      jsonb_build_object('merged_id', new.merged_id, 'merged_title', new.snapshot->>'title', 'merged_event_date', new.snapshot->>'event_date'),
      jsonb_build_object('merged_id', new.merged_id, 'batch', new.batch, 'filled', new.filled), null);
  elsif new.undone_at is not null and old.undone_at is null then
    perform public.he_audit('undo_merge', new.keeper_id, jsonb_build_object('merged_id', new.merged_id, 'batch', new.batch, 'filled', new.filled),
      jsonb_build_object('merged_id', new.merged_id, 'restored', true), null);
  end if;
  return null;
end $$;
drop trigger if exists he_audit_event_merges on he_private.event_merges;
create trigger he_audit_event_merges after insert or update of undone_at on he_private.event_merges
  for each row execute function public.he_audit_event_merges();

-- Backfill merges that ran before this file (once each).
insert into public.admin_audit_log (created_at, actor, actor_kind, action, event_id, before, after)
select m.merged_at, null, 'sql', 'merge', m.keeper_id,
       jsonb_build_object('merged_id', m.merged_id, 'merged_title', m.snapshot->>'title', 'merged_event_date', m.snapshot->>'event_date'),
       jsonb_build_object('merged_id', m.merged_id, 'batch', m.batch, 'filled', m.filled, 'backfilled', true)
  from he_private.event_merges m
 where not exists (select 1 from public.admin_audit_log a where a.action = 'merge' and a.after->>'merged_id' = m.merged_id::text);

-- ───────────── 8. grants ─────────────
revoke all on function public.he_audit(text, uuid, jsonb, jsonb, text, text), public.he_admin_acting_on_other(uuid), public.he_require_admin(),
  public.he_events_default_owner(), public.admin_claim_unowned_events(text, boolean), public.he_events_status_stamp(),
  public.he_notify_savers(uuid, text, text, text), public.he_events_status_notify(), public.he_lineup_col(text),
  public.he_lineup_text_drop(uuid, text, text), public.he_audit_event_merges()
  from public, anon, authenticated;
grant execute on function public.admin_claim_unowned_events(text, boolean) to service_role;
revoke all on function public.update_event(uuid, jsonb), public.remove_event(uuid), public.restore_event(uuid),
  public.admin_set_event_visibility(uuid, boolean, boolean, text), public.admin_list_events(text, date, text, integer, integer),
  public.admin_find_users(text), public.admin_set_event_owner(uuid, uuid, text), public.list_event_lineup(uuid),
  public.lineup_add(uuid, text, uuid, text, integer), public.lineup_update(uuid, text, integer, text), public.lineup_reorder(uuid, uuid[]),
  public.lineup_remove(uuid), public.my_lineup_events()
  from public, anon;
grant execute on function public.update_event(uuid, jsonb), public.remove_event(uuid), public.restore_event(uuid),
  public.admin_set_event_visibility(uuid, boolean, boolean, text), public.admin_list_events(text, date, text, integer, integer),
  public.admin_find_users(text), public.admin_set_event_owner(uuid, uuid, text), public.list_event_lineup(uuid),
  public.lineup_add(uuid, text, uuid, text, integer), public.lineup_update(uuid, text, integer, text), public.lineup_reorder(uuid, uuid[]),
  public.lineup_remove(uuid), public.my_lineup_events()
  to authenticated, service_role;

-- Check (SQL editor): select count(*) from public.admin_audit_log;  -> the number of merges already run (backfill) on first run.
