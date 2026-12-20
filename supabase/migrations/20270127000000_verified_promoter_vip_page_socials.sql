-- Verified promoter requests, VIP profile invites that carry an existing DJ / promoter / venue page (with a public flyer preview),
-- and Instagram / Facebook / TikTok handles on user profiles.
-- NOT APPLIED to production by this branch. Safe to re-run (idempotent). Needs: user profiles phase 1 + 2 and profile invites.
--
--   profiles.instagram / facebook / tiktok       the user's own social handles (normalized, no @)
--   role_requests.facebook / tiktok / home_city  optional extras on a DJ / promoter / venue request (ig_handle may be empty for promoter page requests)
--   profile_invites.page_kind / page_id          the page attached to an invite ('dj' | 'promoter' -> people, 'venue' -> venues)
--   Functions  promoter_page_search, request_promoter_role, my_promoter_request, my_creator_pages, admin_invite_page_search,
--              admin_invite_page_info; extended save_my_profile / he_profile_json / admin_review_role_request /
--              admin_upsert_profile_invites / admin_list_profile_invites / get_profile_invite_preview / get_my_pending_invite /
--              claim_my_profile_invite.

do $pre$ begin
  if to_regclass('public.profiles') is null then raise exception 'run the user profiles migration first'; end if;
  if to_regclass('public.venue_managers') is null then raise exception 'run user profiles phase 2 first'; end if;
  if to_regclass('public.profile_invites') is null then raise exception 'run the profile invites migration first'; end if;
end $pre$;

-- ───────────── 1. columns ─────────────
alter table public.profiles add column if not exists instagram text;
alter table public.profiles add column if not exists facebook text;
alter table public.profiles add column if not exists tiktok text;

alter table public.role_requests add column if not exists facebook text;
alter table public.role_requests add column if not exists tiktok text;
alter table public.role_requests add column if not exists home_city text;
alter table public.role_requests alter column ig_handle drop not null;

alter table public.profile_invites add column if not exists page_kind text;
alter table public.profile_invites add column if not exists page_id uuid;
alter table public.profile_invites drop constraint if exists profile_invites_page_kind_check;
alter table public.profile_invites add constraint profile_invites_page_kind_check
  check ((page_kind is null and page_id is null) or (page_kind in ('dj', 'promoter', 'venue') and page_id is not null));

-- ───────────── 2. social handle cleaning ─────────────
-- Instagram / TikTok: '@name', 'name' or a pasted profile URL -> 'name' (lowercase). Null when empty or not a handle.
create or replace function public.he_clean_social_handle(p_kind text, p text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text := btrim(coalesce(p, '')); m text[];
begin
  if s = '' then return null; end if;
  if p_kind = 'instagram' then
    m := regexp_match(s, '^(?:https?://)?(?:[a-z0-9-]+\.)?(?:instagram\.com|instagr\.am)/([^/?#\s]+)', 'i');
    if m is not null then s := m[1]; elsif s ~ '[/:]' then return null; end if;
    s := lower(regexp_replace(s, '^@+', ''));
    return case when s ~ '^[a-z0-9._]{1,30}$' then s end;
  elsif p_kind = 'tiktok' then
    m := regexp_match(s, '^(?:https?://)?(?:[a-z0-9-]+\.)?tiktok\.com/@?([^/?#\s]+)', 'i');
    if m is not null then s := m[1]; elsif s ~ '[/:]' then return null; end if;
    s := lower(regexp_replace(s, '^@+', ''));
    return case when s ~ '^[a-z0-9._]{1,30}$' then s end;
  elsif p_kind = 'facebook' then
    m := regexp_match(s, '[?&]id=([0-9]+)', 'i');
    if m is not null and s ~* 'facebook\.com|fb\.com' then return m[1]; end if;
    m := regexp_match(s, '^(?:https?://)?(?:[a-z0-9-]+\.)?(?:facebook\.com|fb\.com|fb\.me)/(?:pages/[^/]+/|people/[^/]+/|profile\.php/?)?([^/?#\s]+)', 'i');
    if m is not null then s := m[1]; elsif s ~ '[/:]' then return null; end if;
    s := regexp_replace(s, '^@+', '');
    return case when s ~ '^[A-Za-z0-9.]{1,80}$' and lower(s) not in ('profile.php', 'pages', 'people', 'groups', 'share') then s end;
  end if;
  return null;
end $$;

-- ───────────── 3. profile socials ─────────────
create or replace function public.he_profile_json(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'exists', pr.user_id is not null,
    'display_name', pr.display_name, 'avatar_url', pr.avatar_url, 'avatar_status', pr.avatar_status,
    'city', pr.city, 'region', pr.region, 'country', pr.country, 'city_source', pr.city_source,
    'genres', to_jsonb(coalesce(pr.genres, '{}'::text[])), 'intent', pr.intent,
    'age_confirmed', pr.age_confirmed_at is not null, 'onboarded', pr.onboarded_at is not null, 'welcome_skips', coalesce(pr.welcome_skips, 0),
    'vip_badge', coalesce(pr.vip_badge, false),
    'instagram', pr.instagram, 'facebook', pr.facebook, 'tiktok', pr.tiktok,
    'dj_request', (select public.he_role_request_json(r) || jsonb_build_object('person_name', (select pp.name from public.people pp where pp.id = r.person_id))
                   from public.role_requests r where r.user_id = p_uid and r.role = 'dj' order by r.created_at desc limit 1),
    'dj_page', (select jsonb_build_object('person_id', p.id, 'name', p.name, 'handle', p.handle) from public.people p
                 where p.auth_user_id = p_uid order by (p.primary_type in ('dj', 'sound_system', 'artist')) desc nulls last, p.name limit 1),
    'is_dj', exists (select 1 from public.user_roles x where x.user_id = p_uid and x.role = 'dj'))
  from (select p_uid as uid) s left join public.profiles pr on pr.user_id = s.uid
$$;

create or replace function public.save_my_profile(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); v text; g text[]; bad text; r public.profiles; k text;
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

  -- social handles: a key that is sent replaces the stored handle; empty clears it; junk is refused
  foreach k in array array['instagram', 'facebook', 'tiktok'] loop
    if p ? k then
      v := nullif(btrim(coalesce(p->>k, '')), '');
      if v is null then
        if k = 'instagram' then r.instagram := null; elsif k = 'facebook' then r.facebook := null; else r.tiktok := null; end if;
      else
        v := public.he_clean_social_handle(k, v);
        if v is null then raise exception 'Check your % handle', initcap(k) using errcode = '22023', detail = 'bad_' || k; end if;
        if k = 'instagram' then r.instagram := v; elsif k = 'facebook' then r.facebook := v; else r.tiktok := v; end if;
      end if;
    end if;
  end loop;

  if coalesce((p->>'age_confirmed')::boolean, false) then r.age_confirmed_at := coalesce(r.age_confirmed_at, now()); end if;
  if coalesce((p->>'onboarded')::boolean, false) then r.onboarded_at := coalesce(r.onboarded_at, now()); end if;
  if coalesce((p->>'skip_welcome')::boolean, false) then
    r.welcome_skips := least(coalesce(r.welcome_skips, 0) + 1, 100);
    if r.welcome_skips >= 2 then r.onboarded_at := coalesce(r.onboarded_at, now()); end if;
  end if;
  if coalesce((p->>'remove_avatar')::boolean, false) then r.avatar_url := null; r.avatar_status := null; r.avatar_updated_at := now(); end if;

  update public.profiles set display_name = r.display_name, city = r.city, region = r.region, country = r.country, city_source = r.city_source,
         genres = r.genres, intent = r.intent, age_confirmed_at = r.age_confirmed_at, onboarded_at = r.onboarded_at, welcome_skips = r.welcome_skips,
         avatar_url = r.avatar_url, avatar_status = r.avatar_status, avatar_updated_at = r.avatar_updated_at,
         instagram = r.instagram, facebook = r.facebook, tiktok = r.tiktok, updated_at = now()
   where user_id = uid;
  return public.he_profile_json(uid);
end $$;

-- ───────────── 4. public events of a page ─────────────
-- Only events the public feed shows: approved moderation, not hidden / removed, on the main page, with title, a real date and a venue.
create or replace function public.he_page_event_ids(p_kind text, p_id uuid) returns table(event_id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct e.id
    from public.events e
   where e.removed_at is null and not coalesce(e.is_hidden, false)
     and coalesce(e.moderation_status, 'approved') = 'approved'
     and coalesce(e.main_page_status, 'approved') = 'approved'
     and btrim(coalesce(e.title, '')) <> ''
     and e.event_date is not null and to_char(e.event_date at time zone 'UTC', 'YYYY-MM-DD') <> '1970-01-01'
     and (btrim(coalesce(e.venue, '')) <> '' or btrim(coalesce(e.venue_address, '')) <> '')
     and case
       when p_kind = 'venue' then e.venue_id = p_id
       when p_kind = 'promoter' then exists (select 1 from public.event_people ep where ep.event_id = e.id and ep.person_id = p_id and ep.role = 'promoter')
            or e.owner_id = (select pp.auth_user_id from public.people pp where pp.id = p_id)
       else exists (select 1 from public.event_people ep where ep.event_id = e.id and ep.person_id = p_id and ep.role = 'entertainer')
     end
$$;

-- Basic page info (name, picture, counts, up to 6 flyer thumbnails). Null when the page is gone.
create or replace function public.he_page_info(p_kind text, p_id uuid, p_limit int default 6) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare nm text; img text; n int; nv int; fl jsonb;
begin
  if p_kind is null or p_id is null or p_kind not in ('dj', 'promoter', 'venue') then return null; end if;
  if p_kind = 'venue' then
    select v.name, v.logo_url into nm, img from public.venues v where v.id = p_id;
  else
    select p.name, coalesce(p.image_url, p.logo_url) into nm, img from public.people p where p.id = p_id;
  end if;
  if nm is null then return null; end if;
  select count(*) into n from public.he_page_event_ids(p_kind, p_id);
  select count(distinct lower(btrim(coalesce(nullif(e.venue, ''), e.venue_address)))) into nv
    from public.events e join public.he_page_event_ids(p_kind, p_id) x on x.event_id = e.id;
  select coalesce(jsonb_agg(f.j order by f.d desc), '[]'::jsonb) into fl from (
    select e.event_date d, jsonb_build_object('id', e.id, 'title', e.title, 'date', e.event_date,
             'venue', coalesce(nullif(btrim(e.venue), ''), e.venue_address), 'flyer_url', coalesce(e.flyer_url, e.flyer_original_url)) j
      from public.events e join public.he_page_event_ids(p_kind, p_id) x on x.event_id = e.id
     where coalesce(e.flyer_url, e.flyer_original_url) is not null
     order by e.event_date desc limit greatest(coalesce(p_limit, 6), 0)) f;
  return jsonb_build_object('page_kind', p_kind, 'page_id', p_id, 'name', nm, 'avatar_url', img,
    'event_count', n, 'venue_count', nv, 'flyers', fl);
end $$;

-- ───────────── 5. promoter pages ─────────────
-- Signed in: promoter / organizer pages matching a name or Instagram. Same shape as dj_page_search.
create or replace function public.promoter_page_search(p_query text)
returns table(person_id uuid, name text, handle text, ig_handle text, image_url text, primary_type text, city text, events integer, claimed boolean, mine boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; ig text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  ig := public.he_clean_ig_handle(q);
  return query
    select p.id, p.name, p.handle, p.ig_handle, coalesce(p.image_url, p.logo_url), p.primary_type, p.city,
           (select count(distinct ep.event_id)::int from public.event_people ep where ep.person_id = p.id and ep.role = 'promoter'),
           p.auth_user_id is not null, p.auth_user_id is not distinct from auth.uid()
      from public.people p
     where (lower(p.name) like pat or coalesce(p.normalized_name, '') like pat or (ig is not null and p.ig_handle = ig)
            or exists (select 1 from unnest(p.aliases) a where lower(a) like pat))
       and (p.primary_type = 'promoter' or 'promoter' = any(coalesce(p.roles, '{}'))
            or exists (select 1 from public.event_people ep where ep.person_id = p.id and ep.role = 'promoter'))
     order by coalesce(ig is not null and p.ig_handle = ig, false) desc, (lower(p.name) like lower(q) || '%') desc,
              (select count(*) from public.event_people ep where ep.person_id = p.id and ep.role = 'promoter') desc, p.name
     limit 20;
end $$;

create or replace function public.he_promoter_request_json(r public.role_requests) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when r.id is null then null else public.he_role_request_json(r) || jsonb_build_object(
    'facebook', r.facebook, 'tiktok', r.tiktok, 'home_city', r.home_city,
    'person_name', (select pp.name from public.people pp where pp.id = r.person_id)) end
$$;

-- Become a verified promoter: claim an existing promoter page or start a new one. Socials are optional (Instagram too).
create or replace function public.request_promoter_role(p_person_id uuid default null, p_new_name text default null, p_ig_handle text default null,
  p_facebook text default null, p_tiktok text default null, p_home_city text default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); h text; fb text; tt text; c text := nullif(btrim(regexp_replace(coalesce(p_home_city, ''), '\s+', ' ', 'g')), '');
        n text := nullif(btrim(coalesce(p_note, '')), ''); nm text := nullif(btrim(regexp_replace(coalesce(p_new_name, ''), '\s+', ' ', 'g')), '');
        r public.role_requests; owner uuid;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if nullif(btrim(coalesce(p_ig_handle, '')), '') is not null then
    h := public.he_clean_social_handle('instagram', p_ig_handle);
    if h is null then raise exception 'Check your Instagram handle' using errcode = '22023', detail = 'bad_ig_handle'; end if;
  end if;
  if nullif(btrim(coalesce(p_facebook, '')), '') is not null then
    fb := public.he_clean_social_handle('facebook', p_facebook);
    if fb is null then raise exception 'Check your Facebook handle' using errcode = '22023', detail = 'bad_facebook'; end if;
  end if;
  if nullif(btrim(coalesce(p_tiktok, '')), '') is not null then
    tt := public.he_clean_social_handle('tiktok', p_tiktok);
    if tt is null then raise exception 'Check your TikTok handle' using errcode = '22023', detail = 'bad_tiktok'; end if;
  end if;
  if c is not null and length(c) > 80 then raise exception 'Enter a city name' using errcode = '22023', detail = 'bad_city'; end if;
  if length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  if exists (select 1 from public.user_roles where user_id = uid and role = 'promoter') then
    raise exception 'You already have promoter access' using errcode = '22023', detail = 'already_has_role'; end if;
  if p_person_id is not null then
    select auth_user_id into owner from public.people where id = p_person_id;
    if not found then raise exception 'That page no longer exists' using errcode = '22023', detail = 'not_found'; end if;
    if owner is not null and owner <> uid then raise exception 'Someone already manages that page' using errcode = '22023', detail = 'page_taken'; end if;
    nm := null;
  elsif nm is null or length(nm) < 2 or length(nm) > 60 then
    raise exception 'Enter your promoter name (2 to 60 characters)' using errcode = '22023', detail = 'bad_name';
  elsif public.he_badge_blocked(nm) then
    raise exception 'That name isn''t allowed' using errcode = '22023', detail = 'name_blocked';
  end if;
  perform pg_advisory_xact_lock(hashtext('he_role_request:' || uid::text));
  if exists (select 1 from public.role_requests where user_id = uid and role = 'promoter' and status = 'pending') then
    raise exception 'Your promoter request is already waiting for review' using errcode = '22023', detail = 'request_pending'; end if;
  insert into public.role_requests (user_id, role, ig_handle, note, person_id, new_name, facebook, tiktok, home_city)
  values (uid, 'promoter', h, n, p_person_id, nm, fb, tt, c) returning * into r;
  insert into public.profiles (user_id, intent) values (uid, 'promoter') on conflict (user_id) do update set intent = coalesce(public.profiles.intent, 'promoter');
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) select a.user_id, 'role_request', $1 from public.app_admins a$n$
        using format('Promoter request: %s', coalesce((select name from public.people where id = p_person_id), nm));
    exception when others then null;
    end;
  end if;
  return public.he_promoter_request_json(r);
end $$;

-- The signed-in user's latest promoter request (any status) with its page, plus the promoter page they hold.
create or replace function public.my_promoter_request() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return jsonb_build_object(
    'request', (select public.he_promoter_request_json(r) from public.role_requests r where r.user_id = uid and r.role = 'promoter' order by r.created_at desc limit 1),
    'is_promoter', exists (select 1 from public.user_roles x where x.user_id = uid and x.role = 'promoter'),
    'page', (select jsonb_build_object('person_id', p.id, 'name', p.name, 'handle', p.handle) from public.people p
              where (p.auth_user_id = uid or exists (select 1 from public.person_managers m where m.person_id = p.id and m.user_id = uid))
              order by (p.primary_type = 'promoter') desc nulls last, p.name limit 1));
end $$;

-- Create Event defaults for the signed-in creator: their promoter page, their venue page(s), and recent venues they posted at.
create or replace function public.my_creator_pages() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return jsonb_build_object(
    'roles', coalesce((select jsonb_agg(x.role order by x.role) from public.user_roles x where x.user_id = uid), '[]'::jsonb),
    'promoter_page', (select jsonb_build_object('person_id', p.id, 'name', p.name, 'image_url', coalesce(p.image_url, p.logo_url))
                        from public.people p
                       where (p.auth_user_id = uid or exists (select 1 from public.person_managers m where m.person_id = p.id and m.user_id = uid))
                       order by (p.primary_type = 'promoter') desc nulls last,
                                exists (select 1 from public.event_people ep where ep.person_id = p.id and ep.role = 'promoter') desc, p.name limit 1),
    'venues', coalesce((select jsonb_agg(jsonb_build_object('venue_id', v.id, 'name', v.name, 'address', v.address, 'city', v.city, 'state', v.state) order by v.name)
                          from public.venues v where exists (select 1 from public.venue_managers m where m.venue_id = v.id and m.user_id = uid)), '[]'::jsonb),
    'recent_venues', coalesce((select jsonb_agg(jsonb_build_object('venue_id', x.venue_id, 'name', x.name, 'address', coalesce(x.venue_address, v.address),
                                       'city', v.city, 'state', v.state) order by x.last_at desc)
                          from (select * from (select distinct on (lower(btrim(e.venue))) e.venue_id, btrim(e.venue) as name, e.venue_address, e.created_at as last_at
                                  from public.events e
                                 where (e.owner_id = uid or e.created_by = uid) and e.removed_at is null and btrim(coalesce(e.venue, '')) <> ''
                                 order by lower(btrim(e.venue)), e.created_at desc) d order by d.last_at desc limit 6) x
                          left join public.venues v on v.id = x.venue_id), '[]'::jsonb));
end $$;

-- ───────────── 6. admin approval links promoter pages ─────────────
create or replace function public.admin_review_role_request(p_request_id uuid, p_decision text, p_review_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r public.role_requests; d text := lower(btrim(coalesce(p_decision, ''))); n text := nullif(btrim(coalesce(p_review_note, '')), ''); g int := 0;
        owner uuid; pid uuid; vid uuid;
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
  -- a promoter page request links the page: the claimed page becomes theirs when nobody else holds it (otherwise they join its managers),
  -- or a new promoter page is created under the new name
  if d = 'approved' and r.role = 'promoter' and (r.person_id is not null or r.new_name is not null) then
    if r.person_id is not null then
      select auth_user_id into owner from public.people where id = r.person_id for update;
      if not found then raise exception 'That page no longer exists' using errcode = '22023', detail = 'not_found'; end if;
      if owner is null then
        update public.people set auth_user_id = r.user_id,
               ig_handle = coalesce(ig_handle, case when r.ig_handle is not null and not exists (select 1 from public.people x where x.ig_handle = r.ig_handle and x.id <> r.person_id) then r.ig_handle end),
               handle = coalesce(handle, public.he_free_handle(name, id)), updated_at = now() where id = r.person_id;
      end if;
      pid := r.person_id;
    else
      insert into public.people (name, normalized_name, ig_handle, primary_type, roles, auth_user_id, created_by, handle, name_source, type_source, city)
      values (r.new_name, lower(r.new_name),
              case when r.ig_handle is not null and not exists (select 1 from public.people x where x.ig_handle = r.ig_handle) then r.ig_handle end,
              'promoter', array['promoter'], r.user_id, auth.uid(), public.he_free_handle(r.new_name), 'role_signal', 'role', r.home_city)
      returning id into pid;
      update public.role_requests set person_id = pid where id = r.id;
    end if;
    insert into public.person_managers (person_id, user_id, added_by) values (pid, r.user_id, auth.uid()) on conflict do nothing;
  end if;
  -- a venue claim links the venue (more than one manager is allowed), or creates the venue that wasn't listed
  if d = 'approved' and r.role = 'venue' and (r.venue_id is not null or r.new_venue is not null) then
    if r.venue_id is not null then
      vid := r.venue_id;
      if not exists (select 1 from public.venues where id = vid) then raise exception 'That venue no longer exists' using errcode = '22023', detail = 'not_found'; end if;
    else
      insert into public.venues (name, address, city, state, zip, phone, website, bio, socials, source)
      select c->>'name', c->>'address', c->>'city', c->>'state', c->>'zip', c->>'phone', c->>'website', c->>'bio',
             case when c->>'instagram' is null then '{}'::jsonb else jsonb_build_object('instagram', c->>'instagram') end, 'claim'
        from (select public.he_venue_clean(r.new_venue) as c) x
      returning id into vid;
      update public.role_requests set venue_id = vid where id = r.id;
    end if;
    insert into public.venue_managers (venue_id, user_id, added_by) values (vid, r.user_id, auth.uid()) on conflict do nothing;
  end if;
  update public.role_requests set status = d, reviewed_by = auth.uid(), reviewed_at = now(), review_note = n where id = r.id returning * into r;
  if d = 'approved' then
    insert into public.user_roles (user_id, role, granted_by, source_request_id) values (r.user_id, r.role, auth.uid(), r.id)
    on conflict (user_id, role) do nothing;
    get diagnostics g = row_count;
  end if;
  perform public.he_audit('role_request_' || d, null, null,
    jsonb_build_object('request_id', r.id, 'user_id', r.user_id, 'role', r.role, 'ig_handle', r.ig_handle, 'granted', g > 0, 'person_id', r.person_id, 'venue_id', r.venue_id), n, null);
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) values ($1, 'role_request_reviewed', $2)$n$
        using r.user_id, case when d = 'approved' and r.role = 'dj' then 'You''re verified as a DJ. Your page is linked to your account.'
                              when d = 'approved' and r.role = 'venue' and r.venue_id is not null then 'Your venue is linked to your account. You can edit its page from your profile.'
                              when d = 'approved' then format('Your %s access is approved. You can post events now.', r.role)
                              when r.role = 'dj' then 'Your DJ request was not approved.'
                              when r.role = 'venue' and (r.venue_id is not null or r.new_venue is not null) then 'Your venue claim was not approved.'
                              else format('Your %s access request was not approved.', r.role) end;
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('request', public.he_role_request_json(r), 'user_id', r.user_id, 'granted', g > 0,
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = r.user_id), '[]'));
end $function$;

-- ───────────── 7. VIP invites carry a page ─────────────
create or replace function public.admin_upsert_profile_invites(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r jsonb; ph text; nm text; i public.profile_invites; ev uuid; vip boolean; inv text; made jsonb; creator uuid; em text; tier text; out jsonb := '[]'::jsonb; pk text; pid uuid;
begin
  if not (public.he_is_admin() or current_setting('role', true) = 'service_role' or (session_user in ('postgres', 'supabase_admin') and coalesce(current_setting('role', true), 'none') in ('none', 'postgres'))) then
    raise exception 'Admins only' using errcode = '42501', detail = 'forbidden';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Send a list of up to 500 invites' using errcode = '22023', detail = 'bad_rows';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    ph := public.he_invite_phone(r->>'phone');
    if ph is null then raise exception 'Bad phone number: %', coalesce(r->>'phone', '') using errcode = '22023', detail = 'bad_phone'; end if;
    nm := nullif(btrim(regexp_replace(coalesce(r->>'display_name', ''), '\s+', ' ', 'g')), '');
    if nm is null or length(nm) > 40 then raise exception 'Each invite needs a display name (up to 40 characters)' using errcode = '22023', detail = 'bad_name'; end if;
    vip := coalesce((r->>'vip_badge')::boolean, true);
    inv := coalesce(nullif(btrim(r->>'inviter_name'), ''), 'Thinman');
    ev := nullif(r->>'free_event_id', '')::uuid;
    insert into public.profile_invites (phone_e164, display_name, inviter_name, vip_badge, created_by)
    values (ph, nm, inv, vip, auth.uid())
    on conflict (phone_e164) do update set display_name = excluded.display_name, inviter_name = excluded.inviter_name,
      vip_badge = excluded.vip_badge, updated_at = now();
    select * into i from public.profile_invites where phone_e164 = ph for update;

    -- optional attached page: "page_kind" + "page_id" in the row. Both null (or empty) removes it; a missing key leaves it as it is.
    if r ? 'page_kind' or r ? 'page_id' then
      pk := nullif(lower(btrim(coalesce(r->>'page_kind', ''))), '');
      pid := nullif(r->>'page_id', '')::uuid;
      if pk is null and pid is null then
        update public.profile_invites set page_kind = null, page_id = null, updated_at = now() where id = i.id;
      else
        if pk is null or pid is null or pk not in ('dj', 'promoter', 'venue') then
          raise exception 'Pick a DJ, promoter or venue page' using errcode = '22023', detail = 'bad_page'; end if;
        if (pk = 'venue' and not exists (select 1 from public.venues v where v.id = pid))
           or (pk <> 'venue' and not exists (select 1 from public.people p where p.id = pid)) then
          raise exception 'That page no longer exists' using errcode = '22023', detail = 'page_not_found'; end if;
        update public.profile_invites set page_kind = pk, page_id = pid, updated_at = now() where id = i.id;
      end if;
      select * into i from public.profile_invites where id = i.id;
    end if;

    if r ? 'free_event_id' and ev is null and i.claimed_at is null then
      update public.profile_invites set free_event_id = null, free_pass_id = null, free_pass_token = null, updated_at = now() where id = i.id;
    elsif ev is not null and (i.free_pass_token is null or i.free_event_id is distinct from ev) then
      creator := coalesce(auth.uid(), (select a.user_id from public.app_admins a join auth.users u on u.id = a.user_id where nullif(u.email, '') is not null order by a.user_id limit 1));
      select lower(btrim(u.email)) into em from auth.users u where u.id = creator;
      -- tier: the one given, else the event's cheapest ticket that isn't a package (NYE Ball: ADM), so the comp is priced against it
      tier := nullif(r->>'tier_id', '');
      if tier is null then
        select x.v->>'id' into tier from public.events e, jsonb_array_elements(case when jsonb_typeof(e.ticket_pricing_tiers) = 'array' then e.ticket_pricing_tiers else '[]'::jsonb end) x(v)
         where e.id = ev and jsonb_typeof(x.v) = 'object' and jsonb_typeof(x.v->'package') is distinct from 'object' and x.v->>'id' is not null
         order by coalesce((x.v->>'price')::numeric, 0), x.v->>'id' limit 1;
      end if;
      made := public.tkt_pass_create(ev, creator, true, 'person', left('Invite: ' || nm, 40), tier, 0, 1, true, null, null,
                                     'Thinman', em, null);
      update public.profile_invites set free_event_id = ev, free_pass_token = made->'links'->0->>'token',
        free_pass_id = (select l.pass_id from public.ticket_pass_links l where l.token = made->'links'->0->>'token'), updated_at = now()
       where id = i.id;
    end if;
    select * into i from public.profile_invites where phone_e164 = ph;
    out := out || jsonb_build_array(jsonb_build_object('id', i.id, 'phone_e164', i.phone_e164, 'display_name', i.display_name, 'code', i.code,
      'path', '/i/' || i.code, 'url', 'https://highenergy.app/i/' || i.code, 'vip_badge', i.vip_badge, 'inviter_name', i.inviter_name,
      'free_event_id', i.free_event_id, 'free_ticket_path', case when i.free_pass_token is not null then '/p/' || i.free_pass_token end,
      'claimed', i.claimed_at is not null, 'claimed_at', i.claimed_at,
      'page_kind', i.page_kind, 'page_id', i.page_id, 'page', public.he_page_info(i.page_kind, i.page_id, 6)));
  end loop;
  return out;
end $function$;


create or replace function public.admin_list_profile_invites()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not (public.he_is_admin() or current_setting('role', true) = 'service_role' or (session_user in ('postgres', 'supabase_admin') and coalesce(current_setting('role', true), 'none') in ('none', 'postgres'))) then
    raise exception 'Admins only' using errcode = '42501', detail = 'forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'phone_e164', i.phone_e164, 'display_name', i.display_name, 'code', i.code,
      'path', '/i/' || i.code, 'url', 'https://highenergy.app/i/' || i.code, 'vip_badge', i.vip_badge, 'inviter_name', i.inviter_name,
      'free_event_id', i.free_event_id, 'free_ticket_path', case when i.free_pass_token is not null then '/p/' || i.free_pass_token end,
      'ticket_claimed', exists (select 1 from public.ticket_pass_links l where l.token = i.free_pass_token and l.status = 'claimed'),
      'claimed', i.claimed_at is not null, 'claimed_at', i.claimed_at, 'created_at', i.created_at,
      'page_kind', i.page_kind, 'page_id', i.page_id, 'page', public.he_page_info(i.page_kind, i.page_id, 6)) order by i.created_at, i.display_name)
    from public.profile_invites i), '[]'::jsonb);
end $function$;


create or replace function public.get_profile_invite_preview(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare i public.profile_invites; t jsonb;
begin
  if p_code is null or p_code !~ '^[0-9A-Za-z]{8,16}$' then return null; end if;
  select * into i from public.profile_invites where code = p_code;
  if not found then return null; end if;
  t := public.he_invite_ticket_json(i, false);
  return jsonb_build_object(
    'display_name', i.display_name, 'inviter_name', i.inviter_name, 'vip_badge', i.vip_badge, 'claimed', i.claimed_at is not null,
    'has_free_ticket', i.free_event_id is not null,
    'event_id', t->>'event_id', 'event_title', t->>'event_title', 'event_venue', t->>'event_venue', 'event_date', t->>'event_date',
    'page', public.he_page_info(i.page_kind, i.page_id, 6));
end $function$;


create or replace function public.get_my_pending_invite()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ph text; i public.profile_invites;
begin
  if auth.uid() is null then return null; end if;
  ph := public.he_my_phone();
  if ph is null then return null; end if;
  select * into i from public.profile_invites where phone_e164 = ph;
  if not found then return null; end if;
  if i.claimed_by is not null and i.claimed_by <> auth.uid() then return null; end if;
  return public.he_invite_json(i, i.claimed_by = auth.uid());
end $function$;


create or replace function public.claim_my_profile_invite(p_code text DEFAULT NULL::text, p_display_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare uid uuid := auth.uid(); ph text; i public.profile_invites; pr public.profiles; nm text; v text; pg jsonb; linked text := null;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  ph := public.he_my_phone();
  if ph is null then raise exception 'Sign in with your phone number to claim your invite' using errcode = '42501', detail = 'phone_required'; end if;
  select * into i from public.profile_invites where phone_e164 = ph for update;
  if not found then raise exception 'There is no invite for this phone number' using errcode = 'P0002', detail = 'no_invite'; end if;
  if i.claimed_by is not null and i.claimed_by <> uid then raise exception 'This invite was already claimed' using errcode = '42501', detail = 'claimed_other'; end if;

  insert into public.profiles (user_id) values (uid) on conflict (user_id) do nothing;
  select * into pr from public.profiles where user_id = uid for update;

  v := nullif(btrim(regexp_replace(coalesce(p_display_name, ''), '\s+', ' ', 'g')), '');
  nm := coalesce(v, nullif(btrim(pr.display_name), ''), i.display_name);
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

  update public.profiles set display_name = nm, vip_badge = vip_badge or i.vip_badge, updated_at = now() where user_id = uid;
  update public.profile_invites set claimed_by = uid, claimed_at = coalesce(claimed_at, now()), updated_at = now() where id = i.id returning * into i;
  -- keep the name on the account too, so tickets and the old screens show it
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('full_name', nm)
   where id = uid and nullif(btrim(coalesce(raw_user_meta_data->>'full_name', '')), '') is null;
  -- the attached page: link it to this account and grant the matching role. Events stay on the page, so they come along.
  if i.page_kind is not null and i.page_id is not null then
    if i.page_kind = 'venue' then
      if exists (select 1 from public.venues v where v.id = i.page_id) then
        insert into public.venue_managers (venue_id, user_id, added_by) values (i.page_id, uid, i.created_by) on conflict do nothing;
        insert into public.user_roles (user_id, role, granted_by) values (uid, 'venue', i.created_by) on conflict (user_id, role) do nothing;
        linked := 'venue';
      end if;
    elsif exists (select 1 from public.people p where p.id = i.page_id) then
      update public.people set auth_user_id = uid, handle = coalesce(handle, public.he_free_handle(name, id)), updated_at = now()
       where id = i.page_id and auth_user_id is null;
      insert into public.person_managers (person_id, user_id, added_by) values (i.page_id, uid, i.created_by) on conflict do nothing;
      insert into public.user_roles (user_id, role, granted_by) values (uid, case when i.page_kind = 'dj' then 'dj' else 'promoter' end, i.created_by)
      on conflict (user_id, role) do nothing;
      linked := i.page_kind;
    end if;
  end if;
  pg := public.he_page_info(i.page_kind, i.page_id, 6);
  return public.he_invite_json(i, true) || jsonb_build_object('profile', public.he_profile_json(uid), 'page', pg, 'page_linked', linked);

end $function$;


create or replace function public.he_invite_json(i profile_invites, p_with_link boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'code', i.code, 'display_name', i.display_name, 'inviter_name', i.inviter_name, 'vip_badge', i.vip_badge,
    'claimed', i.claimed_at is not null, 'claimed_by_me', i.claimed_by is not null and i.claimed_by = auth.uid(),
    'has_free_ticket', i.free_event_id is not null,
    'free_ticket', public.he_invite_ticket_json(i, p_with_link),
    'page', public.he_page_info(i.page_kind, i.page_id, 6))
$function$;


drop function if exists public.admin_invite_page_search(text, text);
-- Admins: find a DJ / promoter / venue page to attach to an invite, with its public event count.
create or replace function public.admin_invite_page_search(p_kind text, p_query text)
returns table(page_id uuid, page_kind text, name text, ig_handle text, image_url text, city text, events integer, flyers jsonb)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare k text := lower(btrim(coalesce(p_kind, ''))); q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; ig text;
begin
  if not (public.he_is_admin() or current_setting('role', true) = 'service_role') then
    raise exception 'Admins only' using errcode = '42501', detail = 'forbidden'; end if;
  if k not in ('dj', 'promoter', 'venue') then raise exception 'Kind must be dj, promoter or venue' using errcode = '22023', detail = 'bad_kind'; end if;
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  ig := public.he_clean_ig_handle(q);
  if k = 'venue' then
    return query
      select v.id, 'venue'::text, v.name, nullif(coalesce(v.socials, '{}'::jsonb)->>'instagram', ''), v.logo_url, v.city,
             (select count(*)::int from public.he_page_event_ids('venue', v.id)), public.he_page_info('venue', v.id, 6)->'flyers'
        from public.venues v
       where lower(v.name) like pat or coalesce(v.normalized_name, '') like pat or exists (select 1 from unnest(v.aliases) a where lower(a) like pat)
       order by (lower(v.name) like lower(q) || '%') desc, (select count(*) from public.he_page_event_ids('venue', v.id)) desc, v.name
       limit 12;
  else
    return query
      select p.id, k, p.name, p.ig_handle, coalesce(p.image_url, p.logo_url), p.city,
             (select count(*)::int from public.he_page_event_ids(k, p.id)), public.he_page_info(k, p.id, 6)->'flyers'
        from public.people p
       where (lower(p.name) like pat or coalesce(p.normalized_name, '') like pat or (ig is not null and p.ig_handle = ig)
              or exists (select 1 from unnest(p.aliases) a where lower(a) like pat))
         and (k = 'dj' or p.primary_type = 'promoter' or 'promoter' = any(coalesce(p.roles, '{}'))
              or exists (select 1 from public.event_people ep where ep.person_id = p.id and ep.role = 'promoter'))
       order by coalesce(ig is not null and p.ig_handle = ig, false) desc, (lower(p.name) like lower(q) || '%') desc,
                (select count(*) from public.he_page_event_ids(k, p.id)) desc, p.name
       limit 12;
  end if;
end $$;

-- ───────────── grants ─────────────
revoke all on function public.he_clean_social_handle(text, text), public.he_page_event_ids(text, uuid), public.he_page_info(text, uuid, int),
  public.he_promoter_request_json(public.role_requests), public.promoter_page_search(text), public.request_promoter_role(uuid, text, text, text, text, text, text),
  public.my_promoter_request(), public.my_creator_pages(), public.admin_invite_page_search(text, text) from public, anon, authenticated;
grant execute on function public.promoter_page_search(text), public.request_promoter_role(uuid, text, text, text, text, text, text),
  public.my_promoter_request(), public.my_creator_pages() to authenticated;
grant execute on function public.admin_invite_page_search(text, text) to authenticated, service_role;

-- ───────────── 8. admin list shows the optional promoter extras ─────────────
drop function if exists public.admin_list_role_requests(text, integer, integer);
create or replace function public.admin_list_role_requests(p_status text DEFAULT 'pending'::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, user_id uuid, email text, name text, role text, ig_handle text, note text, status text, created_at timestamp with time zone, reviewed_by uuid, reviewer_email text, reviewed_at timestamp with time zone, review_note text, current_roles text[], events_posted integer, earlier_requests integer, avatar_url text, person_id uuid, person_name text, person_handle text, person_events integer, person_taken boolean, new_name text, venue_id uuid, venue_name text, venue_address text, venue_managers integer, new_venue jsonb, facebook text, tiktok text, home_city text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
           r.new_name,
           r.venue_id, v.name, concat_ws(', ', v.address, v.city, v.state),
           case when v.id is null then null else (select count(*)::int from public.venue_managers m where m.venue_id = v.id and m.user_id <> r.user_id) end,
           r.new_venue, r.facebook, r.tiktok, r.home_city
      from public.role_requests r
      left join public.people p on p.id = r.person_id
      left join public.venues v on v.id = r.venue_id
     where s = 'all' or r.status = s
     order by case when r.status = 'pending' then r.created_at end asc nulls last, r.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $function$;
revoke all on function public.admin_list_role_requests(text, integer, integer) from public, anon;
grant execute on function public.admin_list_role_requests(text, integer, integer) to authenticated, service_role;
