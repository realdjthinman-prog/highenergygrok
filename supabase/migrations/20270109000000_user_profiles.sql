-- User profiles, phase 1 (docs/user-profiles/README.md). Idempotent: safe to run more than once. Undo: supabase/deploy/user-profiles/user_profiles_undo.sql.
-- Read-only check: supabase/deploy/user-profiles/check_user_profiles.sql (before: CHECK|..., after: ok|t|t|t|t|t|t|t|t).
--
-- What it does
--   1. public.profiles       one row per account: display name, small picture (+ its review status), city / state / country (never coordinates),
--                            genres, "what brings you here", when 18+ was confirmed, onboarding progress. RLS on, no client access: only the
--                            functions below read or write it, and other people only ever get the name + an approved picture.
--   2. public.genre_options  the genre chips (Afrobeats, Amapiano, Dancehall, Soca, Reggae). Everyone may read; swap them here, no code change.
--   3. "dj" is a role       user_roles / role_requests accept 'dj'; role_requests gets person_id (the /dj page being claimed) and new_name
--                            ("I'm not listed"). DJ does NOT grant event creation (he_can_create still checks promoter / venue only).
--   4. people.handle         unique, lowercase, filled from the same slug rule the /dj pages use (src/lib/pageUrls.js slugify).
--   5. content_flags.subject 'event' (every existing row) | 'avatar' | 'bio', so profile-picture flags share /admin/flags and the strike rules.
--   6. Functions             my_profile, save_my_profile, profile_set_avatar (service role), profile_cards_for (admins / service role),
--                            dj_page_search, request_dj_role, the DJ branch of admin_review_role_request, 'dj' in admin_set_user_role,
--                            avatar handling in admin_review_flag, and the six admin lists reading the profile name and the phone user's
--                            saved contact (he_user_contact / he_user_display_name) instead of auth.users.email alone.

-- ───────────── 1. tables ─────────────
create table if not exists public.genre_options (
  slug   text primary key check (slug ~ '^[a-z0-9-]{1,30}$'),
  label  text not null check (length(btrim(label)) between 1 and 30),
  sort   smallint not null default 0,
  active boolean not null default true
);
insert into public.genre_options (slug, label, sort) values
  ('afrobeats', 'Afrobeats', 1), ('amapiano', 'Amapiano', 2), ('dancehall', 'Dancehall', 3), ('soca', 'Soca', 4), ('reggae', 'Reggae', 5)
on conflict (slug) do nothing;
alter table public.genre_options enable row level security;
drop policy if exists genre_options_read on public.genre_options;
create policy genre_options_read on public.genre_options for select to anon, authenticated using (active);
revoke all on public.genre_options from anon, authenticated;
grant select on public.genre_options to anon, authenticated;

create table if not exists public.profiles (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  display_name      text check (display_name is null or length(display_name) between 1 and 40),
  avatar_url        text check (avatar_url is null or (avatar_url ~ '^https://' and length(avatar_url) <= 500)),
  avatar_status     text check (avatar_status is null or avatar_status in ('ok', 'pending', 'removed')),
  avatar_updated_at timestamptz,
  city              text check (city is null or length(city) between 1 and 80),
  region            text check (region is null or length(region) between 1 and 80),
  country           text check (country is null or length(country) between 1 and 56),
  city_source       text check (city_source is null or city_source in ('typed', 'ip', 'browser')),
  genres            text[] not null default '{}',
  intent            text check (intent is null or intent in ('going_out', 'dj', 'promoter', 'venue')),
  age_confirmed_at  timestamptz,
  onboarded_at      timestamptz,
  welcome_skips     smallint not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;

-- ───────────── 2. roles: 'dj', the claimed page ─────────────
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check check (role in ('promoter', 'venue', 'dj'));
alter table public.role_requests drop constraint if exists role_requests_role_check;
alter table public.role_requests add constraint role_requests_role_check check (role in ('promoter', 'venue', 'dj'));
alter table public.role_requests add column if not exists person_id uuid references public.people(id) on delete set null;
alter table public.role_requests add column if not exists new_name text;
alter table public.role_requests drop constraint if exists role_requests_new_name_check;
alter table public.role_requests add constraint role_requests_new_name_check check (new_name is null or length(new_name) between 2 and 60);

-- ───────────── 3. people.handle ─────────────
alter table public.people add column if not exists handle text;
alter table public.people drop constraint if exists people_handle_check;
alter table public.people add constraint people_handle_check check (handle is null or handle ~ '^[a-z0-9][a-z0-9-]{0,79}$');
create unique index if not exists people_handle_key on public.people (handle) where handle is not null;
grant select (handle) on public.people to anon, authenticated;

-- the JS slugify (src/lib/pageUrls.js): accents stripped, lowercase, & -> and, apostrophes dropped, the rest -> '-'
create or replace function public.he_slugify(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select left(btrim(regexp_replace(replace(replace(replace(lower(translate(coalesce(p, ''),
    'ÀÁÂÃÄÅàáâãäåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕÖòóôõöÙÚÛÜùúûüÝýÿÑñÇç',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuYyyNnCc')), '&', ' and '), '''', ''), '’', ''), '[^a-z0-9]+', '-', 'g'), '-'), 80)
$$;

-- a free handle for a name: the slug, else slug-2, slug-3, ...
create or replace function public.he_free_handle(p_name text, p_person uuid default null) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare base text := nullif(public.he_slugify(p_name), ''); h text; i int := 1;
begin
  if base is null then base := 'dj'; end if;
  base := left(base, 74);
  h := base;
  while exists (select 1 from public.people where handle = h and id is distinct from p_person) loop
    i := i + 1; h := base || '-' || i;
  end loop;
  return h;
end $$;

-- fill handles once, the best-known spelling first (verified, most events, oldest)
do $$
declare r record;
begin
  for r in
    select p.id, p.name from public.people p
     where p.handle is null and nullif(public.he_slugify(p.name), '') is not null
     order by p.verified desc, (select count(*) from public.event_people ep where ep.person_id = p.id) desc, p.created_at, p.id
  loop
    update public.people set handle = public.he_free_handle(r.name, r.id) where id = r.id;
  end loop;
end $$;

-- ───────────── 4. content_flags.subject ─────────────
alter table public.content_flags add column if not exists subject text not null default 'event';
alter table public.content_flags drop constraint if exists content_flags_subject_check;
alter table public.content_flags add constraint content_flags_subject_check check (subject in ('event', 'avatar', 'bio'));

-- ───────────── 5. helpers: who is this account ─────────────
-- The best contact for an admin screen: the sign-in email, else the email a phone-only account saved (user_metadata.contact_email), else the phone.
create or replace function public.he_user_contact(p_uid uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(nullif(btrim(u.email::text), ''), nullif(lower(btrim(u.raw_user_meta_data->>'contact_email')), ''),
                  case when nullif(btrim(u.phone::text), '') is not null then '+' || ltrim(btrim(u.phone::text), '+') end)
    from auth.users u where u.id = p_uid
$$;
-- The name to show: the profile's display name, else a linked people row, else the name saved at sign-up / from Google or Facebook.
create or replace function public.he_user_display_name(p_uid uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select nullif(btrim(pr.display_name), '') from public.profiles pr where pr.user_id = p_uid),
    (select p.name from public.people p where p.auth_user_id = p_uid order by p.name limit 1),
    (select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), nullif(btrim(u.raw_user_meta_data->>'name'), '')) from auth.users u where u.id = p_uid))
$$;
-- the approved picture only (a pending or removed one is never shown to others)
create or replace function public.he_user_avatar(p_uid uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select pr.avatar_url from public.profiles pr where pr.user_id = p_uid and pr.avatar_status = 'ok'
$$;

-- ───────────── 6. my profile ─────────────
create or replace function public.he_profile_json(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'exists', pr.user_id is not null,
    'display_name', pr.display_name, 'avatar_url', pr.avatar_url, 'avatar_status', pr.avatar_status,
    'city', pr.city, 'region', pr.region, 'country', pr.country, 'city_source', pr.city_source,
    'genres', to_jsonb(coalesce(pr.genres, '{}'::text[])), 'intent', pr.intent,
    'age_confirmed', pr.age_confirmed_at is not null, 'onboarded', pr.onboarded_at is not null, 'welcome_skips', coalesce(pr.welcome_skips, 0),
    'dj_request', (select public.he_role_request_json(r) || jsonb_build_object('person_name', (select pp.name from public.people pp where pp.id = r.person_id))
                   from public.role_requests r where r.user_id = p_uid and r.role = 'dj' order by r.created_at desc limit 1),
    'dj_page', (select jsonb_build_object('person_id', p.id, 'name', p.name, 'handle', p.handle) from public.people p
                 where p.auth_user_id = p_uid order by (p.primary_type in ('dj', 'sound_system', 'artist')) desc nulls last, p.name limit 1),
    'is_dj', exists (select 1 from public.user_roles x where x.user_id = p_uid and x.role = 'dj'))
  from (select p_uid as uid) s left join public.profiles pr on pr.user_id = s.uid
$$;

create or replace function public.my_profile() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return public.he_profile_json(auth.uid());
end $$;

-- One save for the welcome steps AND the profile editor (edit matches create: same checks, same fields). Only the keys present change.
--   display_name, city, region, country, city_source, genres (slugs), intent, age_confirmed (true only; never un-confirms),
--   onboarded (true), skip_welcome (true: counts a skip; the second skip ends the welcome), remove_avatar (true).
-- The picture itself is set only by profile_set_avatar (the server, after its content check).
create or replace function public.save_my_profile(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); v text; g text[]; bad text; r public.profiles;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Send an object' using errcode = '22023', detail = 'bad_profile'; end if;
  insert into public.profiles (user_id) values (uid) on conflict (user_id) do nothing;
  select * into r from public.profiles where user_id = uid for update;

  if p ? 'display_name' then
    v := nullif(btrim(regexp_replace(coalesce(p->>'display_name', ''), '\s+', ' ', 'g')), '');
    if v is not null then
      if length(v) > 40 then raise exception 'Display names can be up to 40 characters' using errcode = '22023', detail = 'name_too_long'; end if;
      if v !~ '^[[:alnum:]]' or v ~ '[<>{}\[\]\\@#$%^*=|~]' then
        raise exception 'Use letters, numbers, spaces and . '' - & only' using errcode = '22023', detail = 'name_bad_chars'; end if;
      if exists (select 1 from unnest(public.he_badge_reserved()) w
                  where w = any(regexp_split_to_array(lower(regexp_replace(v, '[^[:alnum:]]+', ' ', 'g')), ' '))
                     or lower(regexp_replace(v, '[^[:alnum:]]', '', 'g')) = w) then
        raise exception 'That name is saved for staff and verified accounts' using errcode = '22023', detail = 'name_reserved'; end if;
      if public.he_badge_blocked(v) then raise exception 'That name isn''t allowed' using errcode = '22023', detail = 'name_blocked'; end if;
    end if;
    r.display_name := v;
  end if;

  if p ? 'city' then
    v := nullif(btrim(regexp_replace(coalesce(p->>'city', ''), '\s+', ' ', 'g')), '');
    if v is not null and (length(v) > 80 or v !~ '^[[:alpha:]][[:alpha:] .''-]*$') then
      raise exception 'Enter a city name' using errcode = '22023', detail = 'bad_city'; end if;
    r.city := v;
  end if;
  if p ? 'region' then
    v := nullif(btrim(coalesce(p->>'region', '')), '');
    if v is not null and (length(v) > 80 or v !~ '^[[:alnum:]][[:alnum:] .''-]*$') then raise exception 'Enter a state or region' using errcode = '22023', detail = 'bad_region'; end if;
    r.region := v;
  end if;
  if p ? 'country' then
    v := nullif(btrim(coalesce(p->>'country', '')), '');
    if v is not null and (length(v) > 56 or v !~ '^[[:alpha:]][[:alpha:] .''-]*$') then raise exception 'Enter a country' using errcode = '22023', detail = 'bad_country'; end if;
    r.country := v;
  end if;
  if p ? 'city_source' then
    v := nullif(p->>'city_source', '');
    if v is not null and v not in ('typed', 'ip', 'browser') then raise exception 'Unknown city source' using errcode = '22023', detail = 'bad_city'; end if;
    r.city_source := v;
  end if;
  if r.city is null then r.city_source := null; end if;

  if p ? 'genres' then
    if jsonb_typeof(p->'genres') <> 'array' then raise exception 'genres must be a list' using errcode = '22023', detail = 'bad_genres'; end if;
    select coalesce(array_agg(distinct x), '{}') into g from jsonb_array_elements_text(p->'genres') x;
    select x into bad from unnest(g) x where not exists (select 1 from public.genre_options o where o.slug = x and o.active) limit 1;
    if bad is not null then raise exception 'Unknown genre %', left(bad, 30) using errcode = '22023', detail = 'bad_genres'; end if;
    if cardinality(g) > 10 then raise exception 'Pick up to 10 genres' using errcode = '22023', detail = 'bad_genres'; end if;
    r.genres := (select coalesce(array_agg(o.slug order by o.sort, o.slug), '{}') from public.genre_options o where o.slug = any(g));
  end if;

  if p ? 'intent' then
    v := nullif(p->>'intent', '');
    if v is not null and v not in ('going_out', 'dj', 'promoter', 'venue') then raise exception 'Unknown choice' using errcode = '22023', detail = 'bad_intent'; end if;
    r.intent := v;
  end if;
  if coalesce((p->>'age_confirmed')::boolean, false) then r.age_confirmed_at := coalesce(r.age_confirmed_at, now()); end if;
  if coalesce((p->>'onboarded')::boolean, false) then r.onboarded_at := coalesce(r.onboarded_at, now()); end if;
  if coalesce((p->>'skip_welcome')::boolean, false) then
    r.welcome_skips := least(coalesce(r.welcome_skips, 0) + 1, 100);
    if r.welcome_skips >= 2 then r.onboarded_at := coalesce(r.onboarded_at, now()); end if;
  end if;
  if coalesce((p->>'remove_avatar')::boolean, false) then r.avatar_url := null; r.avatar_status := null; r.avatar_updated_at := now(); end if;

  update public.profiles set display_name = r.display_name, city = r.city, region = r.region, country = r.country, city_source = r.city_source,
         genres = r.genres, intent = r.intent, age_confirmed_at = r.age_confirmed_at, onboarded_at = r.onboarded_at, welcome_skips = r.welcome_skips,
         avatar_url = r.avatar_url, avatar_status = r.avatar_status, avatar_updated_at = r.avatar_updated_at, updated_at = now()
   where user_id = uid;
  return public.he_profile_json(uid);
end $$;

-- The server (api/rsvp/[action].js profile-avatar, service role) after its content check:
--   ok -> the picture is live; pending -> only the owner sees it until an admin keeps it (an 'ai' low flag in /admin/flags);
--   refused -> not saved, a high 'ai' flag with no image kept (a strike, like a refused flyer).
create or replace function public.profile_set_avatar(p_user uuid, p_url text, p_verdict text, p_categories jsonb default '[]'::jsonb, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v text := lower(coalesce(p_verdict, '')); reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
        cats jsonb := case when jsonb_typeof(p_categories) = 'array' then p_categories else '[]'::jsonb end;
begin
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then raise exception 'No such user' using errcode = '22023', detail = 'not_found'; end if;
  if v not in ('ok', 'pending', 'refused') then raise exception 'verdict must be ok, pending or refused' using errcode = '22023', detail = 'bad_verdict'; end if;
  if v <> 'refused' and (p_url is null or p_url !~ '^https://' or length(p_url) > 500) then raise exception 'Bad picture URL' using errcode = '22023', detail = 'bad_url'; end if;
  insert into public.profiles (user_id) values (p_user) on conflict (user_id) do nothing;
  if v = 'refused' then
    insert into public.content_flags (source, severity, user_id, categories, reason, flyer_url, subject)
    values ('ai', 'high', p_user, cats, coalesce(reason, 'Profile picture refused by the content check'), null, 'avatar');
    perform public.he_cf_auto_suspend(p_user);
  else
    update public.profiles set avatar_url = p_url, avatar_status = v, avatar_updated_at = now(), updated_at = now() where user_id = p_user;
    if v = 'pending' then
      insert into public.content_flags (source, severity, user_id, categories, reason, flyer_url, subject)
      values ('ai', 'low', p_user, cats, coalesce(reason, 'Profile picture needs a look'), p_url, 'avatar');
    end if;
  end if;
  return public.he_profile_json(p_user) || jsonb_build_object('verdict', v, 'strikes', public.he_cf_strikes(p_user));
end $$;

-- Name + approved picture for a list of accounts. Admins and the service role only for now (the pass list, DJ send list, door and birthday
-- guest list read it through the server); anyone may look themselves up.
create or replace function public.profile_cards_for(p_user_ids uuid[]) returns table (user_id uuid, display_name text, avatar_url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare admin boolean := public.he_session_is_admin() or coalesce(auth.role(), '') = 'service_role' or auth.uid() is null;
begin
  return query
    select x, public.he_user_display_name(x), public.he_user_avatar(x)
      from (select distinct x from unnest(coalesce(p_user_ids, '{}'::uuid[])) x where x is not null limit 500) ids
     where admin or x = auth.uid();
end $$;

-- ───────────── 7. DJ: search the existing pages, apply ─────────────
create or replace function public.dj_page_search(p_query text) returns table (person_id uuid, name text, handle text, ig_handle text, image_url text,
  primary_type text, city text, events integer, claimed boolean, mine boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; ig text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  ig := public.he_clean_ig_handle(q);
  return query
    select p.id, p.name, p.handle, p.ig_handle, p.image_url, p.primary_type, p.city,
           (select count(*)::int from public.event_people ep where ep.person_id = p.id),
           p.auth_user_id is not null, p.auth_user_id is not distinct from auth.uid()
      from public.people p
     where lower(p.name) like pat or coalesce(p.normalized_name, '') like pat or (ig is not null and p.ig_handle = ig)
        or exists (select 1 from unnest(p.aliases) a where lower(a) like pat)
     order by coalesce(ig is not null and p.ig_handle = ig, false) desc, (p.primary_type in ('dj', 'sound_system')) desc nulls last,
              (select count(*) from public.event_people ep where ep.person_id = p.id) desc, p.name
     limit 20;
end $$;

-- "I'm a DJ": the Instagram handle, the page to claim (or a new name), an optional note. You approve it in /admin/access.
create or replace function public.request_dj_role(p_ig_handle text, p_person_id uuid default null, p_new_name text default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); h text := public.he_clean_ig_handle(p_ig_handle); n text := nullif(btrim(coalesce(p_note, '')), '');
        nm text := nullif(btrim(regexp_replace(coalesce(p_new_name, ''), '\s+', ' ', 'g')), ''); r public.role_requests; owner uuid;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if h is null then raise exception 'Enter your Instagram handle (letters, numbers, . and _; up to 30)' using errcode = '22023', detail = 'bad_ig_handle'; end if;
  if length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  if exists (select 1 from public.user_roles where user_id = uid and role = 'dj') then
    raise exception 'You already have dj access' using errcode = '22023', detail = 'already_has_role'; end if;
  if p_person_id is not null then
    select auth_user_id into owner from public.people where id = p_person_id;
    if not found then raise exception 'That page no longer exists' using errcode = '22023', detail = 'not_found'; end if;
    if owner is not null and owner <> uid then raise exception 'Someone already manages that page' using errcode = '22023', detail = 'page_taken'; end if;
    nm := null;
  elsif nm is null or length(nm) < 2 or length(nm) > 60 then
    raise exception 'Enter your DJ name (2 to 60 characters)' using errcode = '22023', detail = 'bad_name';
  elsif public.he_badge_blocked(nm) then
    raise exception 'That name isn''t allowed' using errcode = '22023', detail = 'name_blocked';
  end if;
  perform pg_advisory_xact_lock(hashtext('he_role_request:' || uid::text));
  if exists (select 1 from public.role_requests where user_id = uid and role = 'dj' and status = 'pending') then
    raise exception 'Your dj request is already waiting for review' using errcode = '22023', detail = 'request_pending'; end if;
  insert into public.role_requests (user_id, role, ig_handle, note, person_id, new_name) values (uid, 'dj', h, n, p_person_id, nm) returning * into r;
  insert into public.profiles (user_id, intent) values (uid, 'dj') on conflict (user_id) do update set intent = coalesce(public.profiles.intent, 'dj');
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) select a.user_id, 'role_request', $1 from public.app_admins a$n$
        using format('DJ request: %s (@%s)', coalesce((select name from public.people where id = p_person_id), nm), h);
    exception when others then null;
    end;
  end if;
  return public.he_role_request_json(r);
end $$;

create or replace function public.he_role_request_json(r public.role_requests) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select case when r.id is null then null else jsonb_build_object('id', r.id, 'role', r.role, 'ig_handle', r.ig_handle, 'note', r.note,
    'status', r.status, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'review_note', r.review_note,
    'person_id', r.person_id, 'new_name', r.new_name) end
$$;

-- ───────────── 8. admin: review (DJ branch links the page), direct grants ─────────────
create or replace function public.admin_review_role_request(p_request_id uuid, p_decision text, p_review_note text default null::text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.role_requests; d text := lower(btrim(coalesce(p_decision, ''))); n text := nullif(btrim(coalesce(p_review_note, '')), ''); g int := 0;
        owner uuid; pid uuid;
begin
  perform public.he_require_admin();
  if d not in ('approved', 'denied') then raise exception 'decision must be approved or denied' using errcode = '22023', detail = 'bad_decision'; end if;
  if length(n) > 500 then raise exception 'The review note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  select * into r from public.role_requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found' using errcode = '22023', detail = 'not_found'; end if;
  if r.status <> 'pending' then raise exception 'This request was already %', r.status using errcode = '22023', detail = 'not_pending'; end if;
  -- a DJ approval links the page in the same transaction: the claimed page (if nobody else holds it), or a new page under the new name
  if d = 'approved' and r.role = 'dj' then
    if r.person_id is not null then
      select auth_user_id into owner from public.people where id = r.person_id for update;
      if owner is not null and owner <> r.user_id then raise exception 'Another account already manages that page' using errcode = '22023', detail = 'page_taken'; end if;
      -- people.ig_handle is unique: the handle is copied only when no other page already has it
      update public.people set auth_user_id = r.user_id,
             ig_handle = coalesce(ig_handle, case when not exists (select 1 from public.people x where x.ig_handle = r.ig_handle and x.id <> r.person_id) then r.ig_handle end),
             handle = coalesce(handle, public.he_free_handle(name, id)), updated_at = now() where id = r.person_id;
      pid := r.person_id;
    else
      insert into public.people (name, normalized_name, ig_handle, primary_type, roles, auth_user_id, created_by, handle, name_source, type_source)
      values (coalesce(r.new_name, 'DJ'), lower(coalesce(r.new_name, 'dj')),
              case when not exists (select 1 from public.people x where x.ig_handle = r.ig_handle) then r.ig_handle end, 'dj', array['dj'], r.user_id, auth.uid(),
              public.he_free_handle(coalesce(r.new_name, 'dj')), 'role_signal', 'role')
      returning id into pid;
      update public.role_requests set person_id = pid where id = r.id;
    end if;
    insert into public.person_managers (person_id, user_id, added_by) values (pid, r.user_id, auth.uid()) on conflict do nothing;
  end if;
  update public.role_requests set status = d, reviewed_by = auth.uid(), reviewed_at = now(), review_note = n where id = r.id returning * into r;
  if d = 'approved' then
    insert into public.user_roles (user_id, role, granted_by, source_request_id) values (r.user_id, r.role, auth.uid(), r.id)
    on conflict (user_id, role) do nothing;
    get diagnostics g = row_count;
  end if;
  perform public.he_audit('role_request_' || d, null, null,
    jsonb_build_object('request_id', r.id, 'user_id', r.user_id, 'role', r.role, 'ig_handle', r.ig_handle, 'granted', g > 0, 'person_id', r.person_id), n, null);
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) values ($1, 'role_request_reviewed', $2)$n$
        using r.user_id, case when d = 'approved' and r.role = 'dj' then 'You''re verified as a DJ. Your page is linked to your account.'
                              when d = 'approved' then format('Your %s access is approved. You can post events now.', r.role)
                              when r.role = 'dj' then 'Your DJ request was not approved.'
                              else format('Your %s access request was not approved.', r.role) end;
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('request', public.he_role_request_json(r), 'user_id', r.user_id, 'granted', g > 0,
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = r.user_id), '[]'));
end $$;

create or replace function public.admin_set_user_role(p_user_id uuid, p_role text, p_grant boolean default true, p_reason text default null::text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c int := 0;
begin
  perform public.he_require_admin();
  if p_role is null or p_role not in ('promoter', 'venue', 'dj') then raise exception 'Role must be promoter, venue or dj' using errcode = '22023', detail = 'bad_role'; end if;
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then raise exception 'No such user' using errcode = '22023', detail = 'not_found'; end if;
  if coalesce(p_grant, true) then
    insert into public.user_roles (user_id, role, granted_by) values (p_user_id, p_role, auth.uid()) on conflict (user_id, role) do nothing;
    get diagnostics c = row_count;
    -- a pending DJ request with a page to link goes through the review (it links the page); other pending requests close here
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

-- ───────────── 9. admin lists: profile name + the phone user's saved contact ─────────────
drop function if exists public.admin_list_role_requests(text, integer, integer);
create function public.admin_list_role_requests(p_status text default 'pending'::text, p_limit integer default 100, p_offset integer default 0)
 returns table(id uuid, user_id uuid, email text, name text, role text, ig_handle text, note text, status text, created_at timestamp with time zone,
   reviewed_by uuid, reviewer_email text, reviewed_at timestamp with time zone, review_note text, current_roles text[], events_posted integer,
   earlier_requests integer, avatar_url text, person_id uuid, person_name text, person_handle text, person_events integer,
   person_taken boolean, new_name text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s text := lower(coalesce(nullif(btrim(p_status), ''), 'pending'));
begin
  perform public.he_require_admin();
  if s not in ('pending', 'approved', 'denied', 'cancelled', 'all') then
    raise exception 'status must be pending, approved, denied, cancelled or all' using errcode = '22023', detail = 'bad_status';
  end if;
  return query
    select r.id, r.user_id, public.he_user_contact(r.user_id), public.he_user_display_name(r.user_id),
           r.role, r.ig_handle, r.note, r.status, r.created_at, r.reviewed_by, public.he_user_contact(r.reviewed_by), r.reviewed_at, r.review_note,
           coalesce((select array_agg(x.role order by x.role) from public.user_roles x where x.user_id = r.user_id), '{}'),
           (select count(*)::int from public.events e where e.owner_id = r.user_id and e.removed_at is null),
           (select count(*)::int from public.role_requests o where o.user_id = r.user_id and o.created_at < r.created_at),
           (select pr.avatar_url from public.profiles pr where pr.user_id = r.user_id and pr.avatar_status in ('ok', 'pending')),
           r.person_id, p.name, p.handle,
           case when p.id is null then null else (select count(*)::int from public.event_people ep where ep.person_id = p.id) end,
           coalesce(p.auth_user_id is not null and p.auth_user_id <> r.user_id, false),
           r.new_name
      from public.role_requests r
      left join public.people p on p.id = r.person_id
     where s = 'all' or r.status = s
     order by case when r.status = 'pending' then r.created_at end asc nulls last, r.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_find_users(p_query text)
 returns table(user_id uuid, email text, name text, is_admin boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text;
begin
  perform public.he_require_admin();
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select u.id, public.he_user_contact(u.id), public.he_user_display_name(u.id),
           exists (select 1 from public.app_admins a where a.user_id = u.id)
      from auth.users u
     where u.email ilike pat or coalesce(u.raw_user_meta_data->>'contact_email', '') ilike pat or coalesce(u.phone::text, '') ilike pat
        or coalesce(public.he_user_display_name(u.id), '') ilike pat
        or exists (select 1 from public.people p where p.auth_user_id = u.id and p.name ilike pat)
     order by public.he_user_contact(u.id) limit 20;
end $$;

create or replace function public.admin_search_users(p_query text default null::text, p_status text default null::text, p_limit integer default 20)
 returns table(user_id uuid, email text, name text, is_admin boolean, status text, reason text, status_set_at timestamp with time zone,
   created_at timestamp with time zone, events_total integer, events_pending integer, events_approved integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; st text := lower(nullif(btrim(coalesce(p_status, '')), '')); lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  perform public.he_require_admin();
  if st is not null and st not in ('active', 'restricted', 'banned') then
    raise exception 'Status must be active, restricted or banned' using errcode = '22023', detail = 'bad_status';
  end if;
  if q is not null and length(q) < 2 then return; end if;
  if q is not null then pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  return query
    select u.id, public.he_user_contact(u.id), public.he_user_display_name(u.id),
           exists (select 1 from public.app_admins a where a.user_id = u.id),
           coalesce(r.status, 'active'), r.reason, r.set_at, u.created_at,
           (select count(*)::integer from public.events e where e.owner_id = u.id),
           (select count(*)::integer from public.events e where e.owner_id = u.id and e.moderation_status = 'pending'),
           (select count(*)::integer from public.events e where e.owner_id = u.id and e.moderation_status = 'approved')
      from auth.users u left join public.user_restrictions r on r.user_id = u.id
     where (q is null or u.email ilike pat or coalesce(u.raw_user_meta_data->>'contact_email', '') ilike pat or coalesce(u.phone::text, '') ilike pat
            or coalesce(public.he_user_display_name(u.id), '') ilike pat
            or exists (select 1 from public.people p where p.auth_user_id = u.id and p.name ilike pat))
       and (st is null or coalesce(r.status, 'active') = st)
     order by (case when q is null and st is null then u.created_at end) desc nulls last, r.set_at desc nulls last, public.he_user_contact(u.id)
     limit lim;
end $$;

create or replace function public.admin_list_events(p_query text default null::text, p_day date default null::date, p_filter text default 'all'::text, p_limit integer default 25, p_offset integer default 0)
 returns jsonb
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
                     || jsonb_build_object('owner_email', public.he_user_contact(b.owner_id), 'owner_name', public.he_user_display_name(b.owner_id)) as j,
                   b.event_date::text as d, b.id
              from base b
             order by b.event_date desc nulls last, b.id limit lim offset off) x), '[]'::jsonb)
    into total, rows;
  return jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
end $$;

create or replace function public.admin_list_pending_events(p_status text default 'pending'::text, p_limit integer default 50, p_offset integer default 0)
 returns table(event_id uuid, title text, event_day date, venue text, description text, flyer_url text, flyer_media_type text, moderation_status text,
   moderation_reason text, created_at timestamp with time zone, owner_id uuid, owner_email text, owner_name text, owner_status text,
   owner_events_total integer, owner_events_approved integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s text := lower(coalesce(nullif(btrim(p_status), ''), 'pending'));
begin
  perform public.he_require_admin();
  if s not in ('pending', 'rejected', 'all') then raise exception 'status must be pending, rejected or all' using errcode = '22023', detail = 'bad_status'; end if;
  return query
    select e.id, e.title::text, public.he_event_day(e.event_date), e.venue::text, e.description::text, e.flyer_url::text, e.flyer_media_type::text,
           e.moderation_status, e.moderation_reason, e.created_at, e.owner_id, public.he_user_contact(e.owner_id),
           public.he_user_display_name(e.owner_id),
           public.he_user_status(e.owner_id),
           (select count(*)::integer from public.events x where x.owner_id = e.owner_id),
           (select count(*)::integer from public.events x where x.owner_id = e.owner_id and x.moderation_status = 'approved')
      from public.events e
     where e.removed_at is null
       and (case s when 'all' then e.moderation_status <> 'approved' else e.moderation_status = s end)
     order by e.created_at, e.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

drop function if exists public.admin_list_flags(text, integer, integer);
create function public.admin_list_flags(p_status text default 'open'::text, p_limit integer default 100, p_offset integer default 0)
 returns table(id uuid, source text, severity text, status text, created_at timestamp with time zone, categories jsonb, reason text, event_id uuid,
   event_title text, event_date timestamp with time zone, flyer_url text, event_hidden boolean, event_removed boolean, user_id uuid, user_email text,
   user_name text, strikes integer, suspended boolean, reports integer, reviewed_at timestamp with time zone, review_note text, subject text)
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
           f.user_id, public.he_user_contact(f.user_id), public.he_user_display_name(f.user_id),
           public.he_cf_strikes(f.user_id), public.he_cf_suspended(f.user_id),
           (select count(*)::int from public.content_flags r where r.event_id = f.event_id and r.source = 'report' and r.status = 'open'),
           f.reviewed_at, f.review_note, f.subject
      from public.content_flags f
      left join public.events e on e.id = f.event_id
     where st = 'all' or f.status = st
     order by (f.severity = 'high') desc, f.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- Keep: the picture goes live. Remove: the picture is taken down (initials show instead), a strike like a removed flyer. Warn: as for events.
create or replace function public.admin_review_flag(p_flag_id uuid, p_action text, p_note text default null::text)
 returns jsonb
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
  if f.subject = 'avatar' then
    if a = 'approve' then
      update public.profiles set avatar_status = 'ok', updated_at = now() where user_id = f.user_id and avatar_url = f.flyer_url and avatar_status = 'pending';
    elsif a = 'remove' then
      update public.profiles set avatar_url = null, avatar_status = 'removed', avatar_updated_at = now(), updated_at = now()
       where user_id = f.user_id and (f.flyer_url is null or avatar_url = f.flyer_url);
      insert into public.content_flags (source, severity, user_id, categories, reason, flyer_url, status, reviewed_by, reviewed_at, review_note, subject)
      values ('admin', 'high', f.user_id, f.categories, coalesce(n, f.reason), f.flyer_url, 'removed', auth.uid(), now(), n, 'avatar');
      perform public.he_cf_notify(f.user_id, 'avatar_removed', null, 'Your profile picture was removed: it breaks the content rules', n);
      perform public.he_cf_auto_suspend(f.user_id);
    else
      insert into public.content_flags (source, severity, user_id, categories, reason, flyer_url, status, reviewed_by, reviewed_at, review_note, subject)
      values ('admin', 'high', f.user_id, f.categories, coalesce(n, f.reason), f.flyer_url, 'warned', auth.uid(), now(), n, 'avatar');
      perform public.he_cf_notify(f.user_id, 'content_warning', null, 'Warning: your profile picture breaks the content rules', 'Repeat violations remove posting access.');
      perform public.he_cf_auto_suspend(f.user_id);
    end if;
  elsif a = 'approve' then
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
    jsonb_build_object('flag_id', f.id, 'status', new_status, 'user_id', f.user_id, 'subject', f.subject), n, null);
  return jsonb_build_object('flag_id', f.id, 'action', a, 'event_id', f.event_id, 'user_id', f.user_id, 'subject', f.subject,
    'strikes', public.he_cf_strikes(f.user_id), 'suspended', public.he_cf_suspended(f.user_id));
end $$;

-- ───────────── 10. grants ─────────────
revoke all on function public.he_slugify(text), public.he_free_handle(text, uuid), public.he_user_contact(uuid), public.he_user_display_name(uuid),
  public.he_user_avatar(uuid), public.he_profile_json(uuid), public.my_profile(), public.save_my_profile(jsonb),
  public.profile_set_avatar(uuid, text, text, jsonb, text), public.profile_cards_for(uuid[]), public.dj_page_search(text),
  public.request_dj_role(text, uuid, text, text), public.admin_list_role_requests(text, integer, integer), public.admin_list_flags(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.my_profile(), public.save_my_profile(jsonb), public.dj_page_search(text), public.request_dj_role(text, uuid, text, text),
  public.profile_cards_for(uuid[]), public.admin_list_role_requests(text, integer, integer), public.admin_list_flags(text, integer, integer)
  to authenticated, service_role;
grant execute on function public.profile_set_avatar(uuid, text, text, jsonb, text), public.he_user_contact(uuid), public.he_user_display_name(uuid),
  public.he_user_avatar(uuid), public.he_profile_json(uuid), public.he_slugify(text), public.he_free_handle(text, uuid) to service_role;
