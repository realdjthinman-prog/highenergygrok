-- Content flags: AI moderation during the flyer read, strikes + automatic posting suspension, user reports, admin review,
-- and the content-rules agreement (branch feat/content-flags). Additive and idempotent: safe to run any number of times.
-- Undo: supabase/deploy/content-flags/content_flags_undo.sql.
-- Run AFTER 20261217000000_role_gated_create.sql (he_can_create), 20261219000000_social_flyer_import.sql (the submit_flyer wrapper
-- and he_private.submit_flyer_core) and 20261213000000_admin_event_tools.sql (he_require_admin / he_audit / remove_event).
-- Independent of 20261220000000_rsvp.sql and 20261221000000_rsvp_login.sql.
-- RE-RUN THIS FILE if 20261217000000_role_gated_create.sql or 20261219000000_social_flyer_import.sql is re-run after it: those files
-- re-create he_can_create and public.submit_flyer without the checks added here (check_content_flags.sql then shows f).
--
-- What it does
--   1. user_content_standing    one row per user: content_rules_accepted_at, suspended_at / _by / _reason, strikes_reset_at.
--                                Users read their own row (admins: all). No client writes: accept_content_rules / admin RPCs only.
--   2. he_private.flyer_reads   one row per flyer read (written by the analyse-flyer edge function with the service role):
--                                the user, the moderation level (none | low | high) and categories. No client access at all.
--   3. content_flags            AI flags (source ai), reports (source report) and admin warnings (source admin). No client access:
--                                RPCs only, so a reporter's identity never reaches the event owner.
--   4. Strikes = high flags (ai + admin warnings) not approved, since strikes_reset_at. 3 strikes -> posting suspended
--      automatically (reversible: admin_set_posting). A suspended account fails he_can_create (so the create gate, the storage
--      policy, analyse-flyer and media-upload all refuse it) and submit_flyer refuses it too (promo flyers on own events).
--   5. submit_flyer (same 7-arg signature): the social-import wrapper moves to he_private.submit_flyer_paths and a new
--      public.submit_flyer checks, for signed-in non-admins: not suspended (posting_suspended), content rules accepted
--      (rules_not_accepted), and the flyer read's moderation level. The read is p_event->>'moderation_read_id' (must be the
--      caller's own) or, when none is sent, the caller's latest new-upload read (not a re-read / not yet used) in the last 30 minutes.
--        high -> refused (42501, detail content_blocked). The strike was already recorded when the read happened.
--        low  -> published hidden ("Under review: content check") with a low flag; the answer carries review: true.
--      Admin sessions, the SQL editor and service_role are not checked.
--   6. report_event: signed-in users, one report per user per event, optional reason; at 3 distinct open reports the event hides
--      ("Under review: reported") and the owner is told.
--   7. Admin RPCs: admin_list_flags, admin_review_flag (approve | remove | warn), admin_set_posting (suspend | restore).
-- Errors follow the role-gated-create convention: SQLSTATE + a stable code in error.details (PostgREST "details").

do $$
begin
  if to_regprocedure('public.he_can_create(uuid)') is null then raise exception 'run 20261217000000_role_gated_create.sql first'; end if;
  if to_regprocedure('he_private.submit_flyer_core(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is null then
    raise exception 'run 20261219000000_social_flyer_import.sql first (submit_flyer wrapper)';
  end if;
  if to_regprocedure('public.he_require_admin()') is null or to_regprocedure('public.he_audit(text,uuid,jsonb,jsonb,text,text)') is null
     or to_regprocedure('public.remove_event(uuid)') is null then
    raise exception 'run 20261213000000_admin_event_tools.sql first';
  end if;
end $$;

-- ───────────── 1. tables ─────────────
create table if not exists public.user_content_standing (
  user_id                   uuid primary key references auth.users(id) on delete cascade,
  content_rules_accepted_at timestamptz,
  suspended_at              timestamptz,
  suspended_by              uuid references auth.users(id) on delete set null,   -- null = automatic (3 strikes) / SQL editor
  suspended_reason          text check (suspended_reason is null or length(suspended_reason) <= 300),
  strikes_reset_at          timestamptz,                                         -- set when an admin restores posting
  updated_at                timestamptz not null default now()
);
alter table public.user_content_standing enable row level security;
revoke all on public.user_content_standing from public, anon, authenticated;
grant select on public.user_content_standing to authenticated;
drop policy if exists user_content_standing_read on public.user_content_standing;
create policy user_content_standing_read on public.user_content_standing for select to authenticated using (user_id = auth.uid() or public.he_is_admin());

create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;
create table if not exists he_private.flyer_reads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  level       text not null check (level in ('none', 'low', 'high')),
  flagged     jsonb not null default '[]'::jsonb,     -- [{category, severity, reason}] (severity low / high only)
  frames      smallint,
  media_kind  text,
  event_id    uuid,                                   -- the event it was published as (low) / re-read for
  created_at  timestamptz not null default clock_timestamp()
);
create index if not exists flyer_reads_user_idx on he_private.flyer_reads (user_id, created_at desc);
alter table he_private.flyer_reads enable row level security;
revoke all on he_private.flyer_reads from public, anon, authenticated;

create table if not exists public.content_flags (
  id          uuid primary key default gen_random_uuid(),
  source      text not null check (source in ('ai', 'report', 'admin')),
  severity    text not null check (severity in ('low', 'high')),
  event_id    uuid references public.events(id) on delete set null,
  user_id     uuid references auth.users(id) on delete set null,     -- the uploader / event owner (gets the strike)
  reporter_id uuid references auth.users(id) on delete set null,     -- reports only
  read_id     uuid,
  categories  jsonb not null default '[]'::jsonb,
  reason      text check (reason is null or length(reason) <= 300),
  flyer_url   text,                                                   -- snapshot; null for a refused upload (no image is kept)
  status      text not null default 'open' check (status in ('open', 'approved', 'removed', 'warned')),
  created_at  timestamptz not null default clock_timestamp(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (review_note is null or length(review_note) <= 500)
);
create unique index if not exists content_flags_one_report on public.content_flags (event_id, reporter_id) where source = 'report';
create index if not exists content_flags_status_idx on public.content_flags (status, created_at desc);
create index if not exists content_flags_user_idx on public.content_flags (user_id, created_at desc);
create index if not exists content_flags_event_idx on public.content_flags (event_id);
alter table public.content_flags enable row level security;
revoke all on public.content_flags from public, anon, authenticated;

-- ───────────── 2. helpers ─────────────
create or replace function public.he_cf_strikes(p_uid uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from public.content_flags f
   where f.user_id = p_uid and f.severity = 'high' and f.source in ('ai', 'admin') and f.status <> 'approved'
     and f.created_at > coalesce((select s.strikes_reset_at from public.user_content_standing s where s.user_id = p_uid), '-infinity'::timestamptz)
$$;

create or replace function public.he_cf_suspended(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.user_content_standing s where s.user_id = p_uid and s.suspended_at is not null)
$$;

-- in-app notice to the user (the notifications table from 20261209010000; he_notify skips the caller, this does not)
create or replace function public.he_cf_notify(p_user uuid, p_kind text, p_event_id uuid, p_title text, p_body text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_user is null or to_regclass('public.notifications') is null then return; end if;
  begin
    execute 'insert into public.notifications (user_id, kind, event_id, title, body) values ($1, $2, $3, $4, $5)' using p_user, p_kind, p_event_id, p_title, p_body;
  exception when others then null;   -- a notice never blocks moderation
  end;
end $$;

-- 3 strikes -> suspend (once). -> true when this call suspended the account
create or replace function public.he_cf_auto_suspend(p_uid uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if p_uid is null or exists (select 1 from public.app_admins a where a.user_id = p_uid) then return false; end if;
  if public.he_cf_strikes(p_uid) < 3 then return false; end if;
  insert into public.user_content_standing (user_id) values (p_uid) on conflict (user_id) do nothing;
  update public.user_content_standing set suspended_at = now(), suspended_by = null, suspended_reason = '3 content strikes', updated_at = now()
   where user_id = p_uid and suspended_at is null;
  get diagnostics n = row_count;
  if n > 0 then
    perform public.he_cf_notify(p_uid, 'posting_suspended', null, 'Posting paused: 3 uploads broke the content rules', 'An admin can restore it.');
    perform public.he_audit('posting_suspended', null, null, jsonb_build_object('user_id', p_uid, 'auto', true), '3 content strikes', 'sql');
  end if;
  return n > 0;
end $$;

-- ───────────── 3. posting gate: suspended accounts cannot create ─────────────
-- Same as 20261217000000 plus "and not suspended" for promoter / venue roles (admins are never suspended).
create or replace function public.he_can_create(p_uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then false
    when p_uid is distinct from auth.uid() and not public.he_session_is_admin() then false
    else exists (select 1 from public.app_admins a where a.user_id = p_uid)
      or (exists (select 1 from public.user_roles r where r.user_id = p_uid and r.role in ('promoter', 'venue'))
          and not exists (select 1 from public.user_content_standing s where s.user_id = p_uid and s.suspended_at is not null))
  end
$$;

-- ───────────── 4. flyer reads (analyse-flyer, service_role only) ─────────────
-- p_moderation: {level: none|low|high, flagged: [{category, severity, reason}]} (built by _shared/moderation.ts).
-- high -> a flag row (the strike) right away, so an upload that is never published still counts; 3 strikes -> suspended.
-- p_event_id set (an owner re-reading a flyer already on that event): low or high -> one open low flag for review, no strike.
-- -> {read_id, level, flag_id, strikes, suspended}
create or replace function public.he_record_flyer_read(p_user uuid, p_moderation jsonb, p_frames integer default 1, p_media_kind text default 'image',
                                                       p_event_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare lvl text := lower(coalesce(p_moderation->>'level', 'none')); fl jsonb := p_moderation->'flagged'; rid uuid; fid uuid; adm boolean;
begin
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then raise exception 'No such user' using errcode = '22023', detail = 'not_found'; end if;
  if lvl not in ('none', 'low', 'high') then lvl := 'none'; end if;
  if fl is null or jsonb_typeof(fl) <> 'array' then fl := '[]'::jsonb; end if;
  adm := exists (select 1 from public.app_admins a where a.user_id = p_user);
  insert into he_private.flyer_reads (user_id, level, flagged, frames, media_kind, event_id)
  values (p_user, lvl, fl, least(greatest(coalesce(p_frames, 1), 1), 32), left(p_media_kind, 20), p_event_id) returning id into rid;
  if p_event_id is not null and lvl <> 'none' and not adm then
    -- a re-read of a flyer that is already on an event: flag it for review (no strike, nothing hidden), once while open
    if not exists (select 1 from public.content_flags where event_id = p_event_id and source = 'ai' and status = 'open') then
      insert into public.content_flags (source, severity, event_id, user_id, read_id, categories, reason, flyer_url)
      values ('ai', 'low', p_event_id, (select owner_id from public.events where id = p_event_id), rid, fl,
              left((select string_agg(x->>'reason', '; ') from jsonb_array_elements(fl) x), 300), (select flyer_url from public.events where id = p_event_id))
      returning id into fid;
    end if;
  elsif lvl = 'high' and not adm then
    insert into public.content_flags (source, severity, event_id, user_id, read_id, categories, reason)
    values ('ai', 'high', null, p_user, rid, fl, left((select string_agg(x->>'reason', '; ') from jsonb_array_elements(fl) x where x->>'severity' = 'high'), 300))
    returning id into fid;
    perform public.he_cf_notify(p_user, 'content_blocked', p_event_id, 'Upload blocked: it breaks the content rules', 'Repeat violations remove posting access.');
    perform public.he_cf_auto_suspend(p_user);
  end if;
  return jsonb_build_object('read_id', rid, 'level', lvl, 'flag_id', fid, 'strikes', public.he_cf_strikes(p_user), 'suspended', public.he_cf_suspended(p_user));
end $$;

-- ───────────── 5. users ─────────────
create or replace function public.accept_content_rules() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  insert into public.user_content_standing (user_id, content_rules_accepted_at) values (uid, now())
  on conflict (user_id) do update set content_rules_accepted_at = coalesce(public.user_content_standing.content_rules_accepted_at, now()), updated_at = now();
  return public.my_content_standing();
end $$;

-- -> {rules_accepted_at, strikes, suspended, suspended_at, suspended_reason, under_review}
create or replace function public.my_content_standing() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); s public.user_content_standing;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  select * into s from public.user_content_standing where user_id = uid;
  return jsonb_build_object('rules_accepted_at', s.content_rules_accepted_at, 'strikes', public.he_cf_strikes(uid),
    'suspended', s.suspended_at is not null, 'suspended_at', s.suspended_at, 'suspended_reason', s.suspended_reason,
    'under_review', (select count(*)::int from public.events e where e.owner_id = uid and e.removed_at is null and coalesce(e.is_hidden, false)
                       and e.hidden_reason like 'Under review%'));
end $$;

-- One report per user per event. p_reason: one of the chips, or null. -> {reported, already, hidden}
create or replace function public.report_event(p_event_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); e record; r text := nullif(lower(btrim(coalesce(p_reason, ''))), ''); n int; reps int; hid boolean := false;
begin
  if uid is null then raise exception 'Sign in to report' using errcode = '42501', detail = 'sign_in'; end if;
  if r is not null and r not in ('nudity', 'violence', 'hate', 'drugs_weapons', 'minors', 'not_event', 'spam', 'other') then
    raise exception 'Unknown reason' using errcode = '22023', detail = 'bad_reason';
  end if;
  select id, owner_id, flyer_url, is_hidden, hidden_reason, removed_at into e from public.events where id = p_event_id;
  if e.id is null or e.removed_at is not null then raise exception 'Event not found' using errcode = '22023', detail = 'not_found'; end if;
  if e.owner_id = uid then raise exception 'You can''t report your own event' using errcode = '22023', detail = 'own_event'; end if;
  if (select count(*) from public.content_flags where reporter_id = uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many reports today' using errcode = '22023', detail = 'too_many';
  end if;
  perform pg_advisory_xact_lock(hashtext('he_report:' || p_event_id::text));
  insert into public.content_flags (source, severity, event_id, user_id, reporter_id, categories, reason, flyer_url)
  values ('report', 'low', p_event_id, e.owner_id, uid, case when r is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('category', r)) end, r, e.flyer_url)
  on conflict (event_id, reporter_id) where source = 'report' do nothing;
  get diagnostics n = row_count;
  select count(distinct reporter_id)::int into reps from public.content_flags where event_id = p_event_id and source = 'report' and status = 'open';
  if n > 0 and reps >= 3 and not coalesce(e.is_hidden, false) then
    update public.events set is_hidden = true, hidden_reason = 'Under review: reported', hidden_at = now() where id = p_event_id;
    hid := true;
    perform public.he_cf_notify(e.owner_id, 'event_under_review', p_event_id, 'Your event is under review', 'It was reported and is hidden until an admin checks it.');
  end if;
  return jsonb_build_object('reported', true, 'already', n = 0, 'hidden', hid);
end $$;

-- ───────────── 6. submit_flyer: moderation, suspension, content rules ─────────────
do $$
begin
  if to_regprocedure('he_private.submit_flyer_paths(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is null then
    alter function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) set schema he_private;
    alter function he_private.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) rename to submit_flyer_paths;
  end if;
end $$;

create or replace function public.submit_flyer(
  p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb,
  p_fp jsonb default null, p_extracted jsonb default null, p_choice jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); s public.user_content_standing; rd he_private.flyer_reads; rid uuid; v jsonb; eid uuid; ev jsonb := p_event;
begin
  if jsonb_typeof(ev) = 'object' then
    if coalesce(ev->>'moderation_read_id', '') ~ '^[0-9a-fA-F-]{36}$' then rid := (ev->>'moderation_read_id')::uuid; end if;
    ev := ev - 'moderation_read_id';
  end if;
  if uid is not null and not public.he_session_is_admin() then
    select * into s from public.user_content_standing where user_id = uid;
    if s.suspended_at is not null then
      raise exception 'Posting is paused on your account' using errcode = '42501', detail = 'posting_suspended', hint = coalesce(s.suspended_reason, '');
    end if;
    if s.content_rules_accepted_at is null then
      raise exception 'Agree to the content rules first' using errcode = '42501', detail = 'rules_not_accepted';
    end if;
    if rid is not null then select * into rd from he_private.flyer_reads where id = rid and user_id = uid; end if;
    if rd.id is null then
      select * into rd from he_private.flyer_reads where user_id = uid and event_id is null and created_at > now() - interval '30 minutes'
       order by created_at desc limit 1;
    end if;
    if rd.level = 'high' then
      raise exception 'This upload breaks the content rules' using errcode = '42501', detail = 'content_blocked';
    end if;
  end if;
  v := he_private.submit_flyer_paths(ev, p_venue, p_people, p_corrections, p_fp, p_extracted, p_choice);
  if rd.level = 'low' and v->>'action' in ('created', 'replaced', 'replaced_flyer', 'added_promo', 'pending') and coalesce(v->>'event_id', '') <> '' then
    eid := (v->>'event_id')::uuid;
    if v->>'action' in ('created', 'replaced', 'replaced_flyer') then
      update public.events set is_hidden = true, hidden_reason = 'Under review: content check', hidden_at = now()
       where id = eid and not coalesce(is_hidden, false);
    end if;
    insert into public.content_flags (source, severity, event_id, user_id, read_id, categories, reason, flyer_url)
    values ('ai', 'low', eid, uid, rd.id, rd.flagged,
            left((select string_agg(x->>'reason', '; ') from jsonb_array_elements(rd.flagged) x), 300), (select flyer_url from public.events where id = eid));
    update he_private.flyer_reads set event_id = eid where id = rd.id;
    v := v || jsonb_build_object('review', true);
  end if;
  return v;
end $$;

-- ───────────── 7. admin ─────────────
-- p_status: open (default) | approved | removed | warned | all. One row per flag; the app groups reports by event.
create or replace function public.admin_list_flags(p_status text default 'open', p_limit integer default 100, p_offset integer default 0)
returns table (id uuid, source text, severity text, status text, created_at timestamptz, categories jsonb, reason text,
               event_id uuid, event_title text, event_date timestamptz, flyer_url text, event_hidden boolean, event_removed boolean,
               user_id uuid, user_email text, user_name text, strikes integer, suspended boolean, reports integer,
               reviewed_at timestamptz, review_note text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare st text := lower(coalesce(nullif(btrim(p_status), ''), 'open'));
begin
  perform public.he_require_admin();
  if st not in ('open', 'approved', 'removed', 'warned', 'all') then
    raise exception 'status must be open, approved, removed, warned or all' using errcode = '22023', detail = 'bad_status';
  end if;
  return query
    select f.id, f.source, f.severity, f.status, f.created_at, f.categories, f.reason,
           f.event_id, e.title, e.event_date, coalesce(e.flyer_url, f.flyer_url), coalesce(e.is_hidden, false), e.removed_at is not null,
           f.user_id, u.email::text, (select p.name from public.people p where p.auth_user_id = f.user_id order by p.name limit 1),
           public.he_cf_strikes(f.user_id), public.he_cf_suspended(f.user_id),
           (select count(*)::int from public.content_flags r where r.event_id = f.event_id and r.source = 'report' and r.status = 'open'),
           f.reviewed_at, f.review_note
      from public.content_flags f
      left join public.events e on e.id = f.event_id
      left join auth.users u on u.id = f.user_id
     where st = 'all' or f.status = st
     order by (f.severity = 'high') desc, f.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- p_action: approve (unhide + clear every open flag of that event) | remove (remove the event, closed to an owner restore)
--           | warn (a strike for the uploader + a notice; 3 strikes suspend). -> {flag_id, action, event_id, user_id, strikes, suspended}
create or replace function public.admin_review_flag(p_flag_id uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.content_flags; a text := lower(btrim(coalesce(p_action, ''))); n text := nullif(btrim(coalesce(p_note, '')), '');
        new_status text;
begin
  perform public.he_require_admin();
  if a not in ('approve', 'remove', 'warn') then raise exception 'action must be approve, remove or warn' using errcode = '22023', detail = 'bad_action'; end if;
  if length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  select * into f from public.content_flags where id = p_flag_id for update;
  if f.id is null then raise exception 'Flag not found' using errcode = '22023', detail = 'not_found'; end if;
  new_status := case a when 'approve' then 'approved' when 'remove' then 'removed' else 'warned' end;
  if a = 'approve' then
    if f.event_id is not null then
      update public.events set is_hidden = false, hidden_reason = null, hidden_at = null
       where id = f.event_id and coalesce(is_hidden, false) and hidden_reason like 'Under review%' and removed_at is null;
    end if;
  elsif a = 'remove' then
    if f.event_id is not null then
      perform public.remove_event(f.event_id);
      -- an owner "Restore" puts back hidden_before_removed: keep it hidden so only an admin can bring it back
      update public.events set hidden_before_removed = true, hidden_reason = 'Removed: content rules' where id = f.event_id;
      perform public.he_cf_notify(f.user_id, 'event_removed', f.event_id, 'Your event was removed: it breaks the content rules', n);
    end if;
  else
    insert into public.content_flags (source, severity, event_id, user_id, categories, reason, flyer_url, status, reviewed_by, reviewed_at, review_note)
    values ('admin', 'high', f.event_id, f.user_id, f.categories, coalesce(n, f.reason), f.flyer_url, 'warned', auth.uid(), now(), n);
    perform public.he_cf_notify(f.user_id, 'content_warning', f.event_id, 'Warning: your upload breaks the content rules', 'Repeat violations remove posting access.');
    perform public.he_cf_auto_suspend(f.user_id);
  end if;
  update public.content_flags set status = new_status, reviewed_by = auth.uid(), reviewed_at = now(), review_note = n
   where status = 'open' and (id = f.id or (f.event_id is not null and event_id = f.event_id and source <> 'admin'));
  perform public.he_audit('flag_' || a, f.event_id, jsonb_build_object('flag_id', f.id, 'status', f.status),
    jsonb_build_object('flag_id', f.id, 'status', new_status, 'user_id', f.user_id), n, null);
  return jsonb_build_object('flag_id', f.id, 'action', a, 'event_id', f.event_id, 'user_id', f.user_id,
    'strikes', public.he_cf_strikes(f.user_id), 'suspended', public.he_cf_suspended(f.user_id));
end $$;

-- Suspend (true) or restore (false) posting. Restoring also resets the strike count. -> {user_id, suspended, strikes}
create or replace function public.admin_set_posting(p_user_id uuid, p_suspend boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r text := nullif(btrim(coalesce(p_reason, '')), ''); c int;
begin
  perform public.he_require_admin();
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'No such user' using errcode = '22023', detail = 'not_found'; end if;
  if length(r) > 300 then raise exception 'The reason can be up to 300 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  insert into public.user_content_standing (user_id) values (p_user_id) on conflict (user_id) do nothing;
  if coalesce(p_suspend, true) then
    update public.user_content_standing set suspended_at = now(), suspended_by = auth.uid(), suspended_reason = coalesce(r, 'Content rules'), updated_at = now()
     where user_id = p_user_id and suspended_at is null;
    get diagnostics c = row_count;
    if c > 0 then perform public.he_cf_notify(p_user_id, 'posting_suspended', null, 'Posting paused: your uploads broke the content rules', r); end if;
  else
    update public.user_content_standing set suspended_at = null, suspended_by = null, suspended_reason = null, strikes_reset_at = clock_timestamp(), updated_at = now()
     where user_id = p_user_id and suspended_at is not null;
    get diagnostics c = row_count;
    if c > 0 then perform public.he_cf_notify(p_user_id, 'posting_restored', null, 'Posting is back on for your account', null); end if;
  end if;
  if c > 0 then
    perform public.he_audit(case when coalesce(p_suspend, true) then 'posting_suspended' else 'posting_restored' end, null, null,
      jsonb_build_object('user_id', p_user_id), r, null);
  end if;
  return jsonb_build_object('user_id', p_user_id, 'suspended', public.he_cf_suspended(p_user_id), 'strikes', public.he_cf_strikes(p_user_id), 'changed', c > 0);
end $$;

-- ───────────── 8. grants ─────────────
revoke all on function public.he_cf_strikes(uuid), public.he_cf_suspended(uuid), public.he_cf_notify(uuid, text, uuid, text, text),
  public.he_cf_auto_suspend(uuid), public.he_record_flyer_read(uuid, jsonb, integer, text, uuid), public.accept_content_rules(),
  public.my_content_standing(), public.report_event(uuid, text), public.admin_list_flags(text, integer, integer),
  public.admin_review_flag(uuid, text, text), public.admin_set_posting(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.accept_content_rules(), public.my_content_standing(), public.report_event(uuid, text),
  public.admin_list_flags(text, integer, integer), public.admin_review_flag(uuid, text, text), public.admin_set_posting(uuid, boolean, text)
  to authenticated, service_role;
grant execute on function public.he_record_flyer_read(uuid, jsonb, integer, text, uuid) to service_role;
-- he_can_create keeps its grants (create or replace); submit_flyer is new in public: same grants as before
revoke all on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated, service_role;
