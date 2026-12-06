-- Role-gated event creation + access requests + self-added badges (branch feat/role-gated-create).
-- Additive and idempotent: safe to run any number of times. Undo: supabase/deploy/roles-badges/role_gated_create_undo.sql.
-- Run AFTER 20261213000000_admin_event_tools.sql (needs he_require_admin / he_audit) and after 20261209000000_auth_ownership.sql.
-- Independent of 20261214000000_memorial_groups, 20261215000000_admin_social_posting and 20261216000000_multi_date_range.
-- RE-RUN THIS FILE if 20261209000000_auth_ownership.sql is re-run after it: that file re-creates the open he_flyers_insert policy.
--
-- User decisions (2026-12-06):
--   1. Only admins (app_admins) and users holding an approved promoter / venue role may CREATE events.
--   2. Users ask for a role in the app (role, IG handle, note); an admin approves or denies. There is NO self-grant path
--      (the original's POST /api/profile/upgrade inserted roles directly; nothing here lets a user write user_roles).
--   3. Badges (DJ, Artist, MC, ...) are separate from roles: self-added, cosmetic, unlock nothing, no approval.
--
-- What it does
--   1. user_roles (admin-written only), role_requests (written only through the RPCs), badge tables.
--   2. he_can_create(uid): admin, or a promoter / venue role.
--   3. Gate on CREATE only: a BEFORE INSERT trigger on public.events raises 42501 / detail 'he_cannot_create' for a signed-in
--      user who may not create. That covers publish_event, publish_event_gated / _core, submit_flyer's new-event branch and any
--      future insert path without rewriting their bodies. The SQL editor and service_role (importers) are not affected.
--      Updates, removes, restores, edits and media on existing events are untouched; existing events and owners are unchanged.
--   4. Storage: he_flyers_insert (bucket flyers, own u/<uid>/ folder) now also requires he_can_create().
--   5. he_may_analyse(event_id): what the analyse-flyer edge function and /api/media-upload ask before doing any work.
--   6. RPCs: my_access, request_role, cancel_role_request, admin_list_role_requests, admin_review_role_request,
--      admin_set_user_role, my_badges, set_my_badges, badges_for_user, badges_for_users, public_roles_for_people.

-- ───────────── preconditions ─────────────
do $$
begin
  if to_regclass('public.app_admins') is null or to_regprocedure('public.he_session_is_admin()') is null then
    raise exception 'run 20261209000000_auth_ownership.sql first';
  end if;
  if to_regprocedure('public.he_require_admin()') is null or to_regprocedure('public.he_audit(text,uuid,jsonb,jsonb,text,text)') is null then
    raise exception 'run 20261213000000_admin_event_tools.sql first';
  end if;
end $$;

-- ───────────── 1. tables ─────────────
create table if not exists public.user_roles (
  user_id           uuid not null references auth.users(id) on delete cascade,
  role              text not null check (role in ('promoter', 'venue')),
  granted_by        uuid references auth.users(id) on delete set null,   -- null = SQL editor / service role
  granted_at        timestamptz not null default now(),
  source_request_id uuid,                                                -- the role_requests row that granted it, if any
  primary key (user_id, role)
);
alter table public.user_roles enable row level security;
revoke all on public.user_roles from public, anon, authenticated;
grant select on public.user_roles to authenticated;          -- RLS: own rows (admins: all). No client writes at all.
drop policy if exists user_roles_read on public.user_roles;
create policy user_roles_read on public.user_roles for select to authenticated using (user_id = auth.uid() or public.he_is_admin());

create table if not exists public.role_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null check (role in ('promoter', 'venue')),
  ig_handle   text not null check (ig_handle ~ '^[a-z0-9._]{1,30}$'),
  note        text check (note is null or length(note) <= 500),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'cancelled')),
  created_at  timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (review_note is null or length(review_note) <= 500)
);
create unique index if not exists role_requests_one_pending on public.role_requests (user_id, role) where status = 'pending';
create index if not exists role_requests_status_idx on public.role_requests (status, created_at desc);
create index if not exists role_requests_user_idx on public.role_requests (user_id, created_at desc);
alter table public.role_requests enable row level security;
revoke all on public.role_requests from public, anon, authenticated;
grant select on public.role_requests to authenticated;       -- RLS: own rows (admins: all). Writes only via request_role / admin RPCs.
drop policy if exists role_requests_read on public.role_requests;
create policy role_requests_read on public.role_requests for select to authenticated using (user_id = auth.uid() or public.he_is_admin());

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'user_roles_source_request_fkey') then
    alter table public.user_roles add constraint user_roles_source_request_fkey foreign key (source_request_id) references public.role_requests(id) on delete set null;
  end if;
end $$;

create table if not exists public.user_badges (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label      text not null,
  kind       text not null default 'custom' check (kind in ('standard', 'custom')),
  sort       smallint not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists user_badges_user_label on public.user_badges (user_id, lower(label));
create index if not exists user_badges_user_sort on public.user_badges (user_id, sort);
alter table public.user_badges enable row level security;
revoke all on public.user_badges from public, anon, authenticated;
grant select on public.user_badges to anon, authenticated;
grant insert, update, delete on public.user_badges to authenticated;
drop policy if exists user_badges_read on public.user_badges;
drop policy if exists user_badges_insert on public.user_badges;
drop policy if exists user_badges_update on public.user_badges;
drop policy if exists user_badges_delete on public.user_badges;
create policy user_badges_read   on public.user_badges for select to anon, authenticated using (true);
create policy user_badges_insert on public.user_badges for insert to authenticated with check (user_id = auth.uid());
create policy user_badges_update on public.user_badges for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy user_badges_delete on public.user_badges for delete to authenticated using (user_id = auth.uid());

-- Words a custom badge may not contain. Admin-managed (SQL editor); not readable by clients.
--   whole_word = true : matches a whole word only ("ass" blocks "Bad Ass", not "Bass Player")
--   whole_word = false: matches anywhere once spaces / punctuation are removed and 0/1/3/4/5/@/$ are read as letters
create table if not exists public.badge_blocklist (
  term       text primary key check (term ~ '^[a-z]{2,30}$'),
  whole_word boolean not null default true
);
alter table public.badge_blocklist enable row level security;
revoke all on public.badge_blocklist from public, anon, authenticated;
insert into public.badge_blocklist (term, whole_word) values
  ('fuck', false), ('fuk', true), ('fck', true), ('shit', false), ('cunt', false), ('nigger', false), ('nigga', false), ('nigg', false),
  ('faggot', false), ('fagot', false), ('fag', true), ('fags', true), ('retard', false), ('whore', false), ('slut', false), ('bitch', false),
  ('motherfucker', false), ('asshole', false), ('ass', true), ('dick', true), ('dicks', true), ('cock', true), ('pussy', true),
  ('twat', false), ('wanker', false), ('bastard', true), ('kike', true), ('spic', true), ('chink', true), ('wetback', false),
  ('tranny', false), ('dyke', true), ('coon', true), ('porn', false), ('rape', true), ('rapist', true), ('nazi', true), ('hitler', false),
  ('cum', true), ('jizz', false), ('tits', true), ('hoe', true), ('hoes', true), ('thot', true), ('pedo', true), ('pedophile', false)
on conflict (term) do nothing;

-- ───────────── 2. helpers ─────────────
-- Admin, or a promoter / venue role. p_uid other than the caller: answered only for admin sessions (false otherwise).
create or replace function public.he_can_create(p_uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then false
    when p_uid is distinct from auth.uid() and not public.he_session_is_admin() then false
    else exists (select 1 from public.app_admins a where a.user_id = p_uid)
      or exists (select 1 from public.user_roles r where r.user_id = p_uid and r.role in ('promoter', 'venue'))
  end
$$;

-- Raises the "may not create" error (42501, detail he_cannot_create) for a signed-in user without access.
-- No JWT (SQL editor) and service_role pass: importers and server jobs keep working.
create or replace function public.he_require_creator() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    if public.he_session_is_admin() then return; end if;
    raise exception 'Sign in to post' using errcode = '42501', detail = 'sign_in';
  end if;
  if public.he_session_is_admin() or public.he_can_create(auth.uid()) then return; end if;
  raise exception 'Only admins and approved promoters or venues can post events'
    using errcode = '42501', detail = 'he_cannot_create', hint = 'Ask for promoter or venue access from your profile (request_role).';
end $$;

create or replace function public.he_events_require_creator() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_creator();
  return new;
end $$;
drop trigger if exists he_events_require_creator on public.events;
create trigger he_events_require_creator before insert on public.events for each row execute function public.he_events_require_creator();

-- What analyse-flyer / media-upload ask (as the caller): may create, or (re-reading a flyer) may manage that event.
create or replace function public.he_may_analyse(p_event_id uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (
    public.he_can_create(auth.uid())
    or (p_event_id is not null and public.he_can_manage(p_event_id)))
$$;

-- IG handle: "@Name", "name", "instagram.com/name/" -> "name"; null when it is not a valid handle.
create or replace function public.he_clean_ig_handle(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when h ~ '^[a-z0-9._]{1,30}$' then h end
    from (select regexp_replace(regexp_replace(lower(btrim(coalesce(p, ''))),
                 '^(https?://)?(www\.)?(instagram\.com|instagr\.am)/', ''), '^@|[/?#].*$', '', 'g') as h) x
$$;

create or replace function public.he_role_request_json(r public.role_requests) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select case when r.id is null then null else jsonb_build_object('id', r.id, 'role', r.role, 'ig_handle', r.ig_handle, 'note', r.note,
    'status', r.status, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'review_note', r.review_note) end
$$;

-- ───────────── 3. access RPCs (users) ─────────────
-- -> {can_create, is_admin, roles: [..], pending_request: {...}|null, pending_requests: [..], latest_request: {...}|null}
create or replace function public.my_access() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); pend jsonb; latest jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  select coalesce(jsonb_agg(public.he_role_request_json(r) order by r.created_at desc), '[]') into pend
    from public.role_requests r where r.user_id = uid and r.status = 'pending';
  select public.he_role_request_json(r) into latest from public.role_requests r where r.user_id = uid order by r.created_at desc limit 1;
  return jsonb_build_object(
    'can_create', public.he_can_create(uid),
    'is_admin', public.he_is_admin(),
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = uid), '[]'),
    'pending_request', case when jsonb_array_length(pend) > 0 then pend->0 end,
    'pending_requests', pend,
    'latest_request', latest);
end $$;

-- -> the new request (same shape as my_access().pending_request)
create or replace function public.request_role(p_role text, p_ig_handle text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); h text := public.he_clean_ig_handle(p_ig_handle); n text := nullif(btrim(coalesce(p_note, '')), ''); r public.role_requests;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if p_role is null or p_role not in ('promoter', 'venue') then raise exception 'Role must be promoter or venue' using errcode = '22023', detail = 'bad_role'; end if;
  if h is null then raise exception 'Enter your Instagram handle (letters, numbers, . and _; up to 30)' using errcode = '22023', detail = 'bad_ig_handle'; end if;
  if length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  if exists (select 1 from public.user_roles where user_id = uid and role = p_role) then
    raise exception 'You already have % access', p_role using errcode = '22023', detail = 'already_has_role';
  end if;
  perform pg_advisory_xact_lock(hashtext('he_role_request:' || uid::text));
  if exists (select 1 from public.role_requests where user_id = uid and role = p_role and status = 'pending') then
    raise exception 'Your % request is already waiting for review', p_role using errcode = '22023', detail = 'request_pending';
  end if;
  insert into public.role_requests (user_id, role, ig_handle, note) values (uid, p_role, h, n) returning * into r;
  -- tell the admins (in-app notifications, when that table exists)
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) select a.user_id, 'role_request', $1 from public.app_admins a$n$
        using format('Access request: %s (@%s)', p_role, h);
    exception when others then null;   -- notifications are a nicety; never block the request
    end;
  end if;
  return public.he_role_request_json(r);
end $$;

-- The user withdraws their own pending request. -> the request
create or replace function public.cancel_role_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.role_requests;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  update public.role_requests set status = 'cancelled', reviewed_at = now()
   where id = p_request_id and user_id = auth.uid() and status = 'pending' returning * into r;
  if r.id is null then raise exception 'No pending request to cancel' using errcode = '22023', detail = 'not_pending'; end if;
  return public.he_role_request_json(r);
end $$;

-- ───────────── 4. admin RPCs ─────────────
-- p_status: pending (default) | approved | denied | cancelled | all
create or replace function public.admin_list_role_requests(p_status text default 'pending', p_limit int default 100, p_offset int default 0)
returns table (id uuid, user_id uuid, email text, name text, role text, ig_handle text, note text, status text, created_at timestamptz,
               reviewed_by uuid, reviewer_email text, reviewed_at timestamptz, review_note text,
               current_roles text[], events_posted int, earlier_requests int)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s text := lower(coalesce(nullif(btrim(p_status), ''), 'pending'));
begin
  perform public.he_require_admin();
  if s not in ('pending', 'approved', 'denied', 'cancelled', 'all') then
    raise exception 'status must be pending, approved, denied, cancelled or all' using errcode = '22023', detail = 'bad_status';
  end if;
  return query
    select r.id, r.user_id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = r.user_id order by p.name limit 1),
           r.role, r.ig_handle, r.note, r.status, r.created_at, r.reviewed_by, ru.email::text, r.reviewed_at, r.review_note,
           coalesce((select array_agg(x.role order by x.role) from public.user_roles x where x.user_id = r.user_id), '{}'),
           (select count(*)::int from public.events e where e.owner_id = r.user_id and e.removed_at is null),
           (select count(*)::int from public.role_requests o where o.user_id = r.user_id and o.created_at < r.created_at)
      from public.role_requests r
      left join auth.users u on u.id = r.user_id
      left join auth.users ru on ru.id = r.reviewed_by
     where s = 'all' or r.status = s
     order by case when r.status = 'pending' then r.created_at end asc nulls last, r.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- Approve or deny ONE pending request. Approving grants the role in the same transaction.
-- -> {request: {...}, user_id, granted: bool, roles: [..]}
create or replace function public.admin_review_role_request(p_request_id uuid, p_decision text, p_review_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.role_requests; d text := lower(btrim(coalesce(p_decision, ''))); n text := nullif(btrim(coalesce(p_review_note, '')), ''); g int := 0;
begin
  perform public.he_require_admin();
  if d not in ('approved', 'denied') then raise exception 'decision must be approved or denied' using errcode = '22023', detail = 'bad_decision'; end if;
  if length(n) > 500 then raise exception 'The review note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  select * into r from public.role_requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found' using errcode = '22023', detail = 'not_found'; end if;
  if r.status <> 'pending' then raise exception 'This request was already %', r.status using errcode = '22023', detail = 'not_pending'; end if;
  update public.role_requests set status = d, reviewed_by = auth.uid(), reviewed_at = now(), review_note = n where id = r.id returning * into r;
  if d = 'approved' then
    insert into public.user_roles (user_id, role, granted_by, source_request_id) values (r.user_id, r.role, auth.uid(), r.id)
    on conflict (user_id, role) do nothing;
    get diagnostics g = row_count;
  end if;
  perform public.he_audit('role_request_' || d, null, null,
    jsonb_build_object('request_id', r.id, 'user_id', r.user_id, 'role', r.role, 'ig_handle', r.ig_handle, 'granted', g > 0), n, null);
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) values ($1, 'role_request_reviewed', $2)$n$
        using r.user_id, case when d = 'approved' then format('Your %s access is approved. You can post events now.', r.role)
                              else format('Your %s access request was not approved.', r.role) end;
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('request', public.he_role_request_json(r), 'user_id', r.user_id, 'granted', g > 0,
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = r.user_id), '[]'));
end $$;

-- Grant (p_grant true) or revoke (false) a role directly. Granting also closes that user's pending request for the role as approved.
-- Revoking never touches events the user already posted (they stay theirs and editable); it only stops new ones.
-- -> {user_id, role, granted: bool (holds it now), changed: bool, roles: [..]}
create or replace function public.admin_set_user_role(p_user_id uuid, p_role text, p_grant boolean default true, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c int := 0;
begin
  perform public.he_require_admin();
  if p_role is null or p_role not in ('promoter', 'venue') then raise exception 'Role must be promoter or venue' using errcode = '22023', detail = 'bad_role'; end if;
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'No such user' using errcode = '22023', detail = 'not_found'; end if;
  if coalesce(p_grant, true) then
    insert into public.user_roles (user_id, role, granted_by) values (p_user_id, p_role, auth.uid()) on conflict (user_id, role) do nothing;
    get diagnostics c = row_count;
    update public.role_requests set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Granted directly by an admin')
     where user_id = p_user_id and role = p_role and status = 'pending';
  else
    delete from public.user_roles where user_id = p_user_id and role = p_role;
    get diagnostics c = row_count;
  end if;
  if c > 0 then
    perform public.he_audit(case when coalesce(p_grant, true) then 'grant_role' else 'revoke_role' end, null, null,
      jsonb_build_object('user_id', p_user_id, 'role', p_role), p_reason, null);
  end if;
  return jsonb_build_object('user_id', p_user_id, 'role', p_role, 'granted', coalesce(p_grant, true), 'changed', c > 0,
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = p_user_id), '[]'));
end $$;

-- ───────────── 5. badges ─────────────
create or replace function public.he_badge_standard() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['DJ', 'Artist', 'MC', 'Singer', 'Poet', 'Dancer', 'Photographer', 'Host']
$$;

-- Words a self-added badge may not use: they would look like an approved role or staff.
create or replace function public.he_badge_reserved() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['admin', 'administrator', 'moderator', 'staff', 'official', 'verified', 'promoter', 'venue', 'owner',
               'support', 'highenergy']
$$;

-- True when the label contains a blocklisted word (see badge_blocklist).
create or replace function public.he_badge_blocked(p_label text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare l text := translate(lower(coalesce(p_label, '')), '013457@$!|', 'oieastasii'); squashed text; words text[];
begin
  squashed := regexp_replace(l, '[^a-z]', '', 'g');
  words := regexp_split_to_array(btrim(regexp_replace(l, '[^a-z]+', ' ', 'g')), ' ');
  return exists (select 1 from public.badge_blocklist b
                  where (not b.whole_word and strpos(squashed, b.term) > 0)
                     or (b.whole_word and b.term = any(words)));
end $$;

-- Cleans and checks every badge row (also direct table writes): trims, canonical standard spelling, length, characters,
-- reserved words, blocklist, at most 10 per user.
create or replace function public.he_user_badges_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare std text; n int;
begin
  new.label := btrim(regexp_replace(coalesce(new.label, ''), '[[:space:][:cntrl:]]+', ' ', 'g'));
  if new.label = '' then raise exception 'A badge needs a name' using errcode = '22023', detail = 'badge_empty'; end if;
  select s into std from unnest(public.he_badge_standard()) s where lower(s) = lower(new.label);
  if std is not null then
    new.label := std; new.kind := 'standard';
  else
    if new.kind = 'standard' then raise exception '"%" is not one of the standard badges', new.label using errcode = '22023', detail = 'badge_not_standard'; end if;
    new.kind := 'custom';
    if length(new.label) > 24 then raise exception 'Badges can be up to 24 characters' using errcode = '22023', detail = 'badge_too_long'; end if;
    if new.label !~ '^[[:alnum:]][[:alnum:] &''.+#/!-]*$' then
      raise exception 'Badges can use letters, numbers, spaces and & '' . + # / ! -' using errcode = '22023', detail = 'badge_bad_chars';
    end if;
    if regexp_replace(lower(new.label), '[^a-z]', '', 'g') = any(public.he_badge_reserved())
       or exists (select 1 from unnest(regexp_split_to_array(lower(new.label), '[^a-z]+')) w where w = any(public.he_badge_reserved())) then
      raise exception '"%" is reserved for approved roles and staff', new.label using errcode = '22023', detail = 'badge_reserved';
    end if;
    if public.he_badge_blocked(new.label) then raise exception 'That badge isn''t allowed' using errcode = '22023', detail = 'badge_blocked'; end if;
  end if;
  if tg_op = 'INSERT' or new.user_id is distinct from old.user_id then
    perform pg_advisory_xact_lock(hashtext('he_badges:' || new.user_id::text));
    select count(*) into n from public.user_badges where user_id = new.user_id and id is distinct from new.id;
    if n >= 10 then raise exception 'Up to 10 badges' using errcode = '22023', detail = 'badge_limit'; end if;
  end if;
  return new;
end $$;
drop trigger if exists he_user_badges_check on public.user_badges;
create trigger he_user_badges_check before insert or update on public.user_badges for each row execute function public.he_user_badges_check();

create or replace function public.my_badges() returns table (id uuid, label text, kind text, sort smallint)
language sql stable security definer set search_path = public, pg_temp as $$
  select b.id, b.label, b.kind, b.sort from public.user_badges b where b.user_id = auth.uid() order by b.sort, b.created_at
$$;

-- Replaces ALL of the caller's badges, in the given order. p_badges: [{label, kind?}, ...] or ["DJ", "Sound Engineer"].
-- A standard name ("dj") becomes the standard badge ("DJ"); repeats (any case) are dropped. [] clears. -> my_badges()
create or replace function public.set_my_badges(p_badges jsonb) returns table (id uuid, label text, kind text, sort smallint)
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); it jsonb; l text; k text; i int := 0; seen text[] := '{}'; norm text;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if p_badges is null or jsonb_typeof(p_badges) <> 'array' then raise exception 'badges must be a list' using errcode = '22023', detail = 'bad_badges'; end if;
  perform pg_advisory_xact_lock(hashtext('he_badges:' || uid::text));
  delete from public.user_badges b where b.user_id = uid;
  for it in select value from jsonb_array_elements(p_badges) loop
    if jsonb_typeof(it) = 'string' then l := it #>> '{}'; k := null;
    elsif jsonb_typeof(it) = 'object' then l := it->>'label'; k := it->>'kind';
    else raise exception 'Each badge needs a label' using errcode = '22023', detail = 'bad_badges'; end if;
    norm := lower(btrim(regexp_replace(coalesce(l, ''), '[[:space:][:cntrl:]]+', ' ', 'g')));
    if norm <> '' and norm = any(seen) then continue; end if;
    seen := seen || norm;
    if k is not null and k not in ('standard', 'custom') then raise exception 'kind must be standard or custom' using errcode = '22023', detail = 'bad_badges'; end if;
    if i >= 10 then raise exception 'Up to 10 badges' using errcode = '22023', detail = 'badge_limit'; end if;
    insert into public.user_badges (user_id, label, kind, sort) values (uid, coalesce(l, ''), coalesce(k, 'custom'), i);
    i := i + 1;
  end loop;
  return query select * from public.my_badges();
end $$;

-- Public (anon too). One user, or up to 500 users at once (event cards: send every owner / lineup user id in one call).
-- Each call also returns that user's current promoter / venue roles (verified mark). Only the role names: never
-- granted_by, dates, request data, notes or emails. Admin is not a public role. Revoked roles are absent (the row is gone).
-- Return types changed after b24c8fb (see CONTRACT.md): drop the old table functions first (CREATE OR REPLACE cannot change them).
drop function if exists public.badges_for_user(uuid);
drop function if exists public.badges_for_users(uuid[]);

-- Internal: current role names, alphabetically. Not granted to clients.
create or replace function public.he_public_roles(p_user_id uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(r.role order by r.role), '{}'::text[])
    from public.user_roles r where r.user_id = p_user_id
$$;
create or replace function public.he_public_badges(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('label', b.label, 'kind', b.kind, 'sort', b.sort) order by b.sort, b.created_at), '[]'::jsonb)
    from public.user_badges b where b.user_id = p_user_id
$$;

-- -> {badges: [{label, kind, sort}, ...], roles: ["promoter"|"venue", ...]}  (both arrays; empty when there are none)
create or replace function public.badges_for_user(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('badges', public.he_public_badges(p_user_id), 'roles', to_jsonb(public.he_public_roles(p_user_id)))
$$;

-- One row per distinct requested id (up to 500; nulls ignored), even when both arrays are empty. Ordered by user_id.
create or replace function public.badges_for_users(p_user_ids uuid[])
returns table (user_id uuid, badges jsonb, roles text[])
language sql stable security definer set search_path = public, pg_temp as $$
  select x, public.he_public_badges(x), public.he_public_roles(x)
    from (select distinct x from unnest(coalesce(p_user_ids, '{}'::uuid[])) x where x is not null limit 500) s(x)
   order by x
$$;

-- Event cards: lineup people come from event_people/people, and people.auth_user_id is not public, so the client
-- cannot call badges_for_users for them. This RPC is keyed by person id.
--   -> one row per distinct requested id that EXISTS in public.people (unknown / deleted ids are omitted), up to 500.
--   roles / badges come from the linked account (people.auth_user_id) with the same rules as badges_for_users:
--     current promoter/venue names only, alphabetical, revoked roles gone, admin never listed, nothing private.
--   A person with no linked account, or a linked account with no role / badges, gets roles = '{}' and badges = '[]'.
--   There is no merged_into / canonical_id / removed_at on people (aliases and legacy_user_ids are name / old-user
--   history on the keeper row). A requested id is resolved as itself; two rows that share an auth_user_id both show
--   that account's roles; a person deleted after a merge is simply omitted. people.roles (flyer types) is ignored.
create or replace function public.public_roles_for_people(p_person_ids uuid[])
returns table (person_id uuid, roles text[], badges jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, public.he_public_roles(p.auth_user_id), public.he_public_badges(p.auth_user_id)
    from public.people p
   where p.id in (select distinct x from unnest(coalesce(p_person_ids, '{}'::uuid[])) x where x is not null limit 500)
   order by p.id
$$;

-- ───────────── 6. storage: only creators upload flyers ─────────────
do $$
begin
  if to_regclass('storage.objects') is null then raise notice 'storage.objects not found: storage policy skipped'; return; end if;
  execute 'drop policy if exists he_flyers_insert on storage.objects';
  execute $p$create policy he_flyers_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'flyers' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text
                and public.he_can_create())$p$;
end $$;

-- ───────────── 7. grants ─────────────
revoke all on function public.he_can_create(uuid), public.he_require_creator(), public.he_events_require_creator(), public.he_may_analyse(uuid),
  public.he_clean_ig_handle(text), public.he_role_request_json(public.role_requests), public.my_access(), public.request_role(text, text, text),
  public.cancel_role_request(uuid), public.admin_list_role_requests(text, int, int), public.admin_review_role_request(uuid, text, text),
  public.admin_set_user_role(uuid, text, boolean, text), public.he_badge_standard(), public.he_badge_reserved(), public.he_badge_blocked(text),
  public.he_user_badges_check(), public.he_public_roles(uuid), public.he_public_badges(uuid),
  public.my_badges(), public.set_my_badges(jsonb), public.badges_for_user(uuid), public.badges_for_users(uuid[]),
  public.public_roles_for_people(uuid[])
  from public, anon, authenticated;
grant execute on function public.he_can_create(uuid), public.he_may_analyse(uuid), public.my_access(), public.request_role(text, text, text),
  public.cancel_role_request(uuid), public.admin_list_role_requests(text, int, int), public.admin_review_role_request(uuid, text, text),
  public.admin_set_user_role(uuid, text, boolean, text), public.my_badges(), public.set_my_badges(jsonb), public.he_badge_standard()
  to authenticated, service_role;
grant execute on function public.badges_for_user(uuid), public.badges_for_users(uuid[]), public.public_roles_for_people(uuid[]), public.he_badge_standard() to anon;
grant execute on function public.badges_for_user(uuid), public.badges_for_users(uuid[]), public.public_roles_for_people(uuid[]) to authenticated, service_role;
-- policy / trigger helpers run inside RLS and triggers as the caller: they need EXECUTE but are harmless (boolean / no-op for others)
grant execute on function public.he_require_creator() to authenticated, service_role;
