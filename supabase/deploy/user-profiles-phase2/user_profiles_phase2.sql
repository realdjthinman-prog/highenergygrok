-- User profiles, phase 2 (docs/user-profiles/README.md). Idempotent: safe to run more than once. Needs phase 1 (20270109000000_user_profiles.sql).
-- Undo: supabase/deploy/user-profiles-phase2/user_profiles_phase2_undo.sql. Read-only check: supabase/deploy/user-profiles-phase2/check_user_profiles_phase2.sql
-- (before: CHECK|f|f|f|f|f|f|f, after: ok|t|t|t|t|t|t|t).
--
-- What it does
--   1. public.venue_managers   who may edit a venue page besides admins (a claim you approve in /admin/access adds a row). RLS on, no client access.
--   2. role_requests           venue_id (the venue being claimed) and new_venue (the details of a venue that isn't listed yet).
--   3. party_requests.user_id  may be empty, and deleting an account empties it instead of deleting the birthday booking (was: ON DELETE CASCADE).
--   4. Venue functions         venue_page_search, request_venue_claim, my_venues, venue_update (managers / admins; same field rules as the claim form),
--                              and the venue branch of admin_review_role_request (links the venue, or creates the one that wasn't listed).
--   5. guest_cards             the display name + approved picture of the guests on a door list, a pass or a birthday package, for the
--                              people who already see that list (the event's owner, the pass maker, the package host, admins).
--   6. Account                 account_delete_check (what would block it, and why), release_my_page, account_anonymize (server only: keeps bookings and
--                              history as "Deleted user", removes profile, contact and links), my_data_export (a JSON copy of your data).
--   Nothing is deleted by this file, no edge function changes, nobody is emailed.

-- ───────────── 1. venue managers ─────────────
create table if not exists public.venue_managers (
  venue_id   uuid not null references public.venues(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  added_by   uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (venue_id, user_id)
);
create index if not exists venue_managers_user_idx on public.venue_managers (user_id);
alter table public.venue_managers enable row level security;
revoke all on public.venue_managers from public, anon, authenticated;

-- ───────────── 2. role_requests: the venue being claimed ─────────────
alter table public.role_requests add column if not exists venue_id uuid references public.venues(id) on delete set null;
alter table public.role_requests add column if not exists new_venue jsonb;
alter table public.role_requests drop constraint if exists role_requests_new_venue_check;
alter table public.role_requests add constraint role_requests_new_venue_check check (new_venue is null or (jsonb_typeof(new_venue) = 'object' and length(new_venue::text) <= 2000));

-- ───────────── 3. a deleted account keeps its birthday bookings ─────────────
alter table public.party_requests alter column user_id drop not null;
alter table public.party_requests drop constraint if exists party_requests_user_id_fkey;
alter table public.party_requests add constraint party_requests_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;

-- ───────────── 4. venues ─────────────
create or replace function public.he_can_manage_venue(p_venue uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.he_session_is_admin()
      or (auth.uid() is not null and exists (select 1 from public.venue_managers m where m.venue_id = p_venue and m.user_id = auth.uid()))
$$;

-- The venue form's rules, shared by the claim ("my venue isn't listed") and the edit: name, address, city, state required; zip, phone,
-- website, Instagram, about optional. -> the cleaned object, or an error with a stable code in DETAIL.
create or replace function public.he_venue_clean(p jsonb) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $$
declare t text; nm text; addr text; city text; st text; zip text; ph text; web text; ig text; bio text;
  clean text[] := array[]::text[];
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Send the venue details' using errcode = '22023', detail = 'venue_missing'; end if;
  nm   := nullif(btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g')), '');
  addr := nullif(btrim(regexp_replace(coalesce(p->>'address', ''), '\s+', ' ', 'g')), '');
  city := nullif(btrim(regexp_replace(coalesce(p->>'city', ''), '\s+', ' ', 'g')), '');
  st   := nullif(btrim(coalesce(p->>'state', '')), '');
  zip  := nullif(btrim(coalesce(p->>'zip', '')), '');
  ph   := nullif(btrim(coalesce(p->>'phone', '')), '');
  web  := nullif(btrim(coalesce(p->>'website', '')), '');
  t    := nullif(btrim(coalesce(p->>'instagram', '')), '');
  bio  := nullif(btrim(coalesce(p->>'bio', '')), '');
  if nm is null or length(nm) < 2 or length(nm) > 80 then raise exception 'Enter the venue name (2 to 80 characters)' using errcode = '22023', detail = 'venue_name'; end if;
  if public.he_badge_blocked(nm) then raise exception 'That name isn''t allowed' using errcode = '22023', detail = 'venue_name'; end if;
  if addr is null or length(addr) < 3 or length(addr) > 200 then raise exception 'Enter the street address' using errcode = '22023', detail = 'venue_address'; end if;
  if city is null or length(city) > 80 then raise exception 'Enter the city' using errcode = '22023', detail = 'venue_city'; end if;
  if st is null or length(st) < 2 or length(st) > 40 then raise exception 'Enter the state' using errcode = '22023', detail = 'venue_state'; end if;
  if zip is not null and zip !~ '^[0-9A-Za-z][0-9A-Za-z -]{1,9}$' then raise exception 'Check the ZIP code' using errcode = '22023', detail = 'venue_zip'; end if;
  if ph is not null and (ph !~ '^[0-9+() .-]{7,24}$' or length(regexp_replace(ph, '\D', '', 'g')) not between 7 and 15) then
    raise exception 'Check the phone number' using errcode = '22023', detail = 'venue_phone'; end if;
  if web is not null then
    if web !~* '^https?://' then web := 'https://' || web; end if;
    web := regexp_replace(web, '^http://', 'https://', 'i');
    if length(web) > 200 or web !~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?(/[^\s<>"]*)?$' then
      raise exception 'Check the website address' using errcode = '22023', detail = 'venue_website'; end if;
  end if;
  if t is not null then
    ig := public.he_clean_ig_handle(t);
    if ig is null then raise exception 'Check the Instagram handle' using errcode = '22023', detail = 'venue_ig'; end if;
  end if;
  if length(bio) > 500 then raise exception 'About can be up to 500 characters' using errcode = '22023', detail = 'venue_bio'; end if;
  return jsonb_build_object('name', nm, 'address', addr, 'city', city, 'state', st, 'zip', zip, 'phone', ph, 'website', web, 'instagram', ig, 'bio', bio);
end $$;

create or replace function public.he_venue_json(v public.venues) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when v.id is null then null else jsonb_build_object('venue_id', v.id, 'name', v.name, 'address', v.address, 'city', v.city, 'state', v.state,
    'zip', v.zip, 'phone', v.phone, 'website', v.website, 'instagram', nullif(coalesce(v.socials, '{}'::jsonb)->>'instagram', ''), 'bio', v.bio, 'logo_url', v.logo_url,
    'events', (select count(*)::int from public.events e where e.venue_id = v.id and e.removed_at is null),
    'managers', (select count(*)::int from public.venue_managers m where m.venue_id = v.id)) end
$$;

create or replace function public.venue_page_search(p_query text) returns table (venue_id uuid, name text, address text, city text, state text, logo_url text,
  events integer, claimed boolean, mine boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select v.id, v.name, v.address, v.city, v.state, v.logo_url,
           (select count(*)::int from public.events e where e.venue_id = v.id and e.removed_at is null),
           exists (select 1 from public.venue_managers m where m.venue_id = v.id),
           exists (select 1 from public.venue_managers m where m.venue_id = v.id and m.user_id = auth.uid())
      from public.venues v
     where lower(v.name) like pat or coalesce(v.normalized_name, '') like pat or coalesce(lower(v.address), '') like pat
        or exists (select 1 from unnest(v.aliases) a where lower(a) like pat)
     order by (lower(v.name) like lower(q) || '%') desc, (select count(*) from public.events e where e.venue_id = v.id) desc, v.name
     limit 20;
end $$;

-- the request json phase 1 returns, plus the venue being claimed
create or replace function public.he_role_request_json(r public.role_requests) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select case when r.id is null then null else jsonb_build_object('id', r.id, 'role', r.role, 'ig_handle', r.ig_handle, 'note', r.note,
    'status', r.status, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'review_note', r.review_note,
    'person_id', r.person_id, 'new_name', r.new_name, 'venue_id', r.venue_id, 'new_venue', r.new_venue) end
$$;

-- "I run a venue": the venue to claim (or the details of one that isn't listed), the Instagram handle, an optional note. You approve it in /admin/access.
create or replace function public.request_venue_claim(p_venue_id uuid default null, p_new_venue jsonb default null, p_ig_handle text default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); h text := public.he_clean_ig_handle(p_ig_handle); n text := nullif(btrim(coalesce(p_note, '')), ''); nv jsonb; r public.role_requests;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if h is null then raise exception 'Enter your Instagram handle (letters, numbers, . and _; up to 30)' using errcode = '22023', detail = 'bad_ig_handle'; end if;
  if length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  if p_venue_id is not null then
    if not exists (select 1 from public.venues where id = p_venue_id) then raise exception 'That venue no longer exists' using errcode = '22023', detail = 'not_found'; end if;
    if exists (select 1 from public.venue_managers where venue_id = p_venue_id and user_id = uid) then
      raise exception 'You already manage that venue' using errcode = '22023', detail = 'already_manager'; end if;
  else
    nv := public.he_venue_clean(p_new_venue);
  end if;
  perform pg_advisory_xact_lock(hashtext('he_role_request:' || uid::text));
  if exists (select 1 from public.role_requests where user_id = uid and role = 'venue' and status = 'pending') then
    raise exception 'Your venue request is already waiting for review' using errcode = '22023', detail = 'request_pending'; end if;
  insert into public.role_requests (user_id, role, ig_handle, note, venue_id, new_venue) values (uid, 'venue', h, n, p_venue_id, nv) returning * into r;
  if to_regclass('public.notifications') is not null then
    begin
      execute $n$insert into public.notifications (user_id, kind, title) select a.user_id, 'role_request', $1 from public.app_admins a$n$
        using format('Venue claim: %s (@%s)', coalesce((select name from public.venues where id = p_venue_id), nv->>'name'), h);
    exception when others then null;
    end;
  end if;
  return public.he_role_request_json(r) || jsonb_build_object('venue_name', coalesce((select name from public.venues where id = p_venue_id), nv->>'name'));
end $$;

-- The venues I manage + my latest venue claim.
create or replace function public.my_venues() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return jsonb_build_object(
    'venues', coalesce((select jsonb_agg(public.he_venue_json(v) order by v.name) from public.venues v
                         where exists (select 1 from public.venue_managers m where m.venue_id = v.id and m.user_id = uid)), '[]'::jsonb),
    'request', (select public.he_role_request_json(r) || jsonb_build_object('venue_name', coalesce(v.name, r.new_venue->>'name'))
                  from public.role_requests r left join public.venues v on v.id = r.venue_id
                 where r.user_id = uid and r.role = 'venue' and (r.venue_id is not null or r.new_venue is not null)
                 order by r.created_at desc limit 1));
end $$;

-- Edit a venue page (its managers and admins). The whole form is sent, with the same rules as the claim form. A new name keeps the
-- old one as an alias, so events that spell it the old way still find the venue.
create or replace function public.venue_update(p_venue_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c jsonb; v public.venues;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  select * into v from public.venues where id = p_venue_id for update;
  if v.id is null then raise exception 'Venue not found' using errcode = '22023', detail = 'not_found'; end if;
  if not public.he_can_manage_venue(p_venue_id) then raise exception 'You don''t manage this venue' using errcode = '42501', detail = 'forbidden'; end if;
  c := public.he_venue_clean(p);
  update public.venues set
         name = c->>'name', address = c->>'address', city = c->>'city', state = c->>'state', zip = c->>'zip', phone = c->>'phone', website = c->>'website', bio = c->>'bio',
         socials = case when c->>'instagram' is null then coalesce(socials, '{}'::jsonb) - 'instagram' else coalesce(socials, '{}'::jsonb) || jsonb_build_object('instagram', c->>'instagram') end,
         aliases = case when lower(v.name) <> lower(c->>'name') and not (v.name = any(coalesce(aliases, '{}'))) then array_append(coalesce(aliases, '{}'), v.name) else aliases end,
         address_missing = false
   where id = p_venue_id returning * into v;
  perform public.he_audit('venue_update', null, null, jsonb_build_object('venue_id', v.id, 'fields', c), null, null);
  return public.he_venue_json(v);
end $$;

-- ───────────── admin: review (DJ branch from phase 1, + the venue branch) ─────────────
create or replace function public.admin_review_role_request(p_request_id uuid, p_decision text, p_review_note text default null::text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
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
end $$;

drop function if exists public.admin_list_role_requests(text, integer, integer);
create or replace function public.admin_list_role_requests(p_status text default 'pending'::text, p_limit integer default 100, p_offset integer default 0)
 returns table(id uuid, user_id uuid, email text, name text, role text, ig_handle text, note text, status text, created_at timestamp with time zone,
   reviewed_by uuid, reviewer_email text, reviewed_at timestamp with time zone, review_note text, current_roles text[], events_posted integer,
   earlier_requests integer, avatar_url text, person_id uuid, person_name text, person_handle text, person_events integer, person_taken boolean, new_name text,
   venue_id uuid, venue_name text, venue_address text, venue_managers integer, new_venue jsonb)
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
           r.new_name,
           r.venue_id, v.name, concat_ws(', ', v.address, v.city, v.state),
           case when v.id is null then null else (select count(*)::int from public.venue_managers m where m.venue_id = v.id and m.user_id <> r.user_id) end,
           r.new_venue
      from public.role_requests r
      left join public.people p on p.id = r.person_id
      left join public.venues v on v.id = r.venue_id
     where s = 'all' or r.status = s
     order by case when r.status = 'pending' then r.created_at end asc nulls last, r.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- ───────────── 5. guest cards ─────────────
-- The display name a guest chose and their approved picture, for a list the caller already sees:
--   'event'    the door list of an event: its owner, admins          'pay_link'  a pay link's door list: admins
--   'pass'     one promoter pass: its maker, the event's owner, admins
--   'passes'   every pass of an event the caller made (all of them for the event's owner, admins)  -> p_id is the event
--   'package'  a birthday package (party_requests id): its host, the event's owner, admins
-- Only guests with a profile name or an approved picture come back; everyone else keeps the name the list already shows.
-- unit_no numbers a pass's seats the way the pass dashboard does (created_at, seat_no).
create or replace function public.guest_cards(p_kind text, p_id uuid) returns table (seat_id uuid, pass_id uuid, unit_no integer, display_name text, avatar_url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); svc boolean := coalesce(auth.role(), '') = 'service_role'; adm boolean; k text := lower(coalesce(p_kind, ''));
        ev uuid; ok boolean := false; pr public.party_requests;
begin
  if uid is null and not svc then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  adm := svc or public.he_session_is_admin();
  if p_id is null then return; end if;
  if k = 'event' then
    ok := adm or exists (select 1 from public.events e where e.id = p_id and e.owner_id = uid);
    if not ok then return; end if;
    return query
      select s.id, s.pass_id, null::int, nullif(btrim(pf.display_name), ''), public.he_user_avatar(s.holder_id)
        from public.ticket_seats s join public.profiles pf on pf.user_id = s.holder_id
       where s.event_id = p_id and s.holder_id is not null and (nullif(btrim(pf.display_name), '') is not null or pf.avatar_status = 'ok')
       limit 3000;
  elsif k = 'pay_link' then
    if not adm then return; end if;
    return query
      select s.id, s.pass_id, null::int, nullif(btrim(pf.display_name), ''), public.he_user_avatar(s.holder_id)
        from public.ticket_seats s join public.profiles pf on pf.user_id = s.holder_id
       where s.pay_link_id = p_id and s.holder_id is not null and (nullif(btrim(pf.display_name), '') is not null or pf.avatar_status = 'ok')
       limit 3000;
  elsif k in ('pass', 'passes') then
    return query
      select q.id, q.pass_id, q.no::int, nullif(btrim(pf.display_name), ''), public.he_user_avatar(q.holder_id)
        from (select s.id, s.pass_id, s.holder_id, row_number() over (partition by s.pass_id order by s.created_at, s.seat_no) as no
                from public.ticket_seats s join public.ticket_passes tp on tp.id = s.pass_id
               where (case when k = 'pass' then tp.id = p_id else tp.event_id = p_id end)
                 and (adm or tp.created_by = uid or exists (select 1 from public.events e where e.id = tp.event_id and e.owner_id = uid))) q
        join public.profiles pf on pf.user_id = q.holder_id
       where q.holder_id is not null and (nullif(btrim(pf.display_name), '') is not null or pf.avatar_status = 'ok')
       limit 3000;
  elsif k = 'package' then
    select * into pr from public.party_requests where id = p_id;
    if pr.id is null or pr.reservation_id is null then return; end if;
    ok := adm or pr.user_id = uid or exists (select 1 from public.events e where e.id = pr.event_id and e.owner_id = uid);
    if not ok then return; end if;
    return query
      select s.id, s.pass_id, null::int, nullif(btrim(pf.display_name), ''), public.he_user_avatar(s.holder_id)
        from public.ticket_seats s join public.profiles pf on pf.user_id = s.holder_id
       where s.order_id = pr.reservation_id and s.holder_id is not null and (nullif(btrim(pf.display_name), '') is not null or pf.avatar_status = 'ok')
       limit 500;
  else
    raise exception 'kind must be event, pay_link, pass, passes or package' using errcode = '22023', detail = 'bad_kind';
  end if;
end $$;

-- ───────────── 6. account: delete (blocked while you're the only one looking after something), export ─────────────
-- What stops an account from being deleted, each with why. [] = nothing.
create or replace function public.he_account_blockers(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare out jsonb := '[]'::jsonb; j jsonb;
begin
  if exists (select 1 from public.app_admins where user_id = p_uid) then
    out := out || jsonb_build_array(jsonb_build_object('kind', 'admin', 'count', 1, 'items', '[]'::jsonb,
      'why', 'You''re an admin. Another admin has to remove your admin access first.'));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.title, 'date', e.event_date) order by e.event_date), '[]') into j
    from (select id, title, event_date from public.events where owner_id = p_uid and removed_at is null and event_date >= now() - interval '1 day' order by event_date limit 20) e;
  if jsonb_array_length(j) > 0 then
    out := out || jsonb_build_array(jsonb_build_object('kind', 'events', 'count', (select count(*) from public.events where owner_id = p_uid and removed_at is null and event_date >= now() - interval '1 day'),
      'items', j, 'why', 'You''re the only one who manages these upcoming events. Remove them, or ask us to hand them to someone else, before you delete your account.'));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.label) order by p.created_at desc), '[]') into j
    from (select id, label, created_at from public.ticket_passes where created_by = p_uid order by created_at desc limit 20) p;
  if jsonb_array_length(j) > 0 then
    out := out || jsonb_build_array(jsonb_build_object('kind', 'passes', 'count', (select count(*) from public.ticket_passes where created_by = p_uid), 'items', j,
      'why', 'You made these promoter passes. Their claims and sales are tied to your account, so ask us to take them over first.'));
  end if;
  if to_regclass('public.pay_links') is not null then
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.title)), '[]') from (select id, title from public.pay_links where creator_id = $1 limit 20) l$q$ into j using p_uid;
    if jsonb_array_length(j) > 0 then
      out := out || jsonb_build_array(jsonb_build_object('kind', 'pay_links', 'count', jsonb_array_length(j), 'items', j,
        'why', 'You made these pay links. Payments are tied to them, so ask us to take them over first.'));
    end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', coalesce(e.title, 'Birthday package'), 'date', e.event_date) order by e.event_date), '[]') into j
    from public.party_requests r join public.events e on e.id = r.event_id
   where r.user_id = p_uid and r.status <> 'closed' and coalesce(r.stage, '') not in ('cancelled', 'refunded') and e.event_date >= now() - interval '12 hours';
  if jsonb_array_length(j) > 0 then
    out := out || jsonb_build_array(jsonb_build_object('kind', 'packages', 'count', jsonb_array_length(j), 'items', j,
      'why', 'You''re the host of these birthday packages, and your guests need you to manage their entries. Cancel them, or wait until after the night.'));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) order by v.name), '[]') into j
    from public.venues v
   where exists (select 1 from public.venue_managers m where m.venue_id = v.id and m.user_id = p_uid)
     and not exists (select 1 from public.venue_managers m where m.venue_id = v.id and m.user_id <> p_uid);
  if jsonb_array_length(j) > 0 then
    out := out || jsonb_build_array(jsonb_build_object('kind', 'venues', 'count', jsonb_array_length(j), 'items', j,
      'why', 'You''re the only manager of these venue pages. Let go of them first (the page stays up; the venue can claim it again).'));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name), '[]') into j
    from public.people p
   where (p.auth_user_id = p_uid or exists (select 1 from public.person_managers m where m.person_id = p.id and m.user_id = p_uid))
     and not exists (select 1 from public.person_managers m where m.person_id = p.id and m.user_id <> p_uid)
     and (p.auth_user_id is null or p.auth_user_id = p_uid);
  if jsonb_array_length(j) > 0 then
    out := out || jsonb_build_array(jsonb_build_object('kind', 'pages', 'count', jsonb_array_length(j), 'items', j,
      'why', 'You''re the only one who manages these DJ pages. Let go of them first (the page and its events stay up).'));
  end if;
  return out;
end $$;

create or replace function public.account_delete_check() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); b jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  b := public.he_account_blockers(uid);
  return jsonb_build_object('ok', jsonb_array_length(b) = 0, 'blockers', b,
    'upcoming_tickets', (select count(*)::int from public.ticket_seats s join public.events e on e.id = s.event_id
                          where s.holder_id = uid and e.event_date >= now() - interval '12 hours' and s.status in ('paid', 'free', 'comp', 'reserved', 'pending')),
    'bookings', (select count(*)::int from public.reservations where user_id = uid));
end $$;

-- "Let go" of a venue or DJ page you manage (the page stays; you stop managing it).
create or replace function public.release_my_page(p_kind text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); k text := lower(coalesce(p_kind, '')); c int := 0; c2 int := 0;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  if k = 'venue' then
    delete from public.venue_managers where venue_id = p_id and user_id = uid;
    get diagnostics c = row_count;
  elsif k in ('page', 'dj') then
    update public.people set auth_user_id = null, updated_at = now() where id = p_id and auth_user_id = uid;
    get diagnostics c = row_count;
    delete from public.person_managers where person_id = p_id and user_id = uid;
    get diagnostics c2 = row_count;
    c := c + c2;
  else
    raise exception 'kind must be venue or page' using errcode = '22023', detail = 'bad_kind';
  end if;
  if c = 0 then raise exception 'You don''t manage that page' using errcode = '22023', detail = 'not_found'; end if;
  perform public.he_audit('release_page', null, null, jsonb_build_object('kind', k, 'id', p_id, 'user_id', uid), null, null);
  return public.account_delete_check();
end $$;

-- Server only (api/rsvp/account-delete, after the person confirmed): keeps every booking, ticket, pass claim and birthday package as
-- "Deleted user" with no contact, removes the profile, contact and links. Refuses while anything blocks it. The server then deletes the
-- picture files it returns and the sign-in account itself. Safe to run again.
create or replace function public.account_anonymize(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare b jsonb; em text; av text; keys text[] := '{}'; n int; t jsonb := '{}'::jsonb;
begin
  if p_user is null then raise exception 'No user' using errcode = '22023', detail = 'not_found'; end if;
  perform pg_advisory_xact_lock(hashtext('he_account_delete:' || p_user::text));
  b := public.he_account_blockers(p_user);
  if jsonb_array_length(b) > 0 then raise exception 'Something still needs you' using errcode = '22023', detail = 'blocked'; end if;
  select lower(nullif(btrim(u.email::text), '')) into em from auth.users u where u.id = p_user;
  select avatar_url into av from public.profiles where user_id = p_user;
  select coalesce(array_agg(k), '{}') into keys from (
    select photo_key as k from public.party_requests where user_id = p_user and photo_key is not null
    union select photo_thumb_key from public.party_requests where user_id = p_user and photo_thumb_key is not null
    union select key from public.party_uploads where user_id = p_user) x;

  update public.reservations set name = 'Deleted user', email = 'deleted@invalid', user_id = null where user_id = p_user;
  get diagnostics n = row_count; t := t || jsonb_build_object('reservations', n);
  update public.ticket_seats set holder_name = 'Deleted user', holder_id = null where holder_id = p_user;
  get diagnostics n = row_count; t := t || jsonb_build_object('seats', n);
  update public.ticket_seats set original_holder_id = null where original_holder_id = p_user;
  update public.ticket_seats set pass_holder_id = null where pass_holder_id = p_user;
  update public.ticket_seats set pass_from = null where pass_from = p_user;
  update public.ticket_pass_links set claimed_name = 'Deleted user', claimed_by = null where claimed_by = p_user;
  update public.ticket_pass_links set from_name = 'Deleted user', from_user = null where from_user = p_user;
  update public.party_requests set name = 'Deleted user', email = 'deleted@invalid', honoree_name = null, honoree_birthday = null, party_names = null,
         note = null, host_note = null, photo_key = null, photo_thumb_key = null, photo_name = null, photo_deleted_at = coalesce(photo_deleted_at, now()), user_id = null
   where user_id = p_user;
  get diagnostics n = row_count; t := t || jsonb_build_object('packages', n);
  delete from public.party_uploads where user_id = p_user;
  update public.people set auth_user_id = null, updated_at = now() where auth_user_id = p_user;
  delete from public.person_managers where user_id = p_user;
  delete from public.venue_managers where user_id = p_user;
  update public.events set owner_id = null where owner_id = p_user;
  delete from public.role_requests where user_id = p_user;
  delete from public.profiles where user_id = p_user;
  if to_regclass('public.notifications') is not null then execute 'delete from public.notifications where user_id = $1' using p_user; end if;
  if to_regclass('public.tickets') is not null then execute 'update public.tickets set user_id = null where user_id = $1' using p_user; end if;
  if to_regclass('he_private.email_consent') is not null then
    execute 'delete from he_private.email_consent where user_id = $1 or ($2 is not null and email = $2)' using p_user, em;
  end if;
  if to_regclass('he_private.email_sends') is not null then
    execute 'delete from he_private.email_sends where (user_id = $1 or ($2 is not null and lower(email) = $2)) and sent_at is null' using p_user, em;
    -- one address per row: email_sends has unique (campaign_id, email) and (event_id, email) indexes
    execute 'update he_private.email_sends set email = ''deleted+'' || id::text || ''@invalid'', name = null, user_id = null where user_id = $1 or ($2 is not null and lower(email) = $2)' using p_user, em;
  end if;
  perform public.he_audit('account_deleted', null, null, jsonb_build_object('user_id', p_user, 'kept', t), null, null);
  return jsonb_build_object('ok', true, 'avatar_url', av, 'private_keys', to_jsonb(keys), 'kept', t);
end $$;

-- A copy of everything the site keeps about you (Profile -> Download my data).
create or replace function public.my_data_export() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  return jsonb_build_object(
    'exported_at', now(),
    'user_id', uid,
    'profile', public.he_profile_json(uid),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'since', r.granted_at) order by r.role) from public.user_roles r where r.user_id = uid), '[]'),
    'role_requests', coalesce((select jsonb_agg(public.he_role_request_json(r) order by r.created_at) from public.role_requests r where r.user_id = uid), '[]'),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('event', e.title, 'event_date', e.event_date, 'name', x.name, 'email', x.email, 'party_size', x.party_size,
        'ticket', x.tier_name, 'pay_status', x.pay_status, 'amount_total', x.amount_total, 'currency', x.currency, 'checked_in_at', x.checked_in_at, 'created_at', x.created_at) order by x.created_at)
        from public.reservations x left join public.events e on e.id = x.event_id where x.user_id = uid), '[]'),
    'tickets', coalesce((select jsonb_agg(jsonb_build_object('event', e.title, 'event_date', e.event_date, 'ticket', s.tier_name, 'status', s.status, 'price_cents', s.price_cents,
        'paid_cents', s.paid_cents, 'refunded_cents', s.refunded_cents, 'name_on_ticket', s.holder_name, 'entries', s.entries, 'first_entry_at', s.first_entry_at, 'created_at', s.created_at) order by s.created_at)
        from public.ticket_seats s left join public.events e on e.id = s.event_id where s.holder_id = uid), '[]'),
    'birthday_packages', coalesce((select jsonb_agg(jsonb_build_object('event', e.title, 'event_date', e.event_date, 'honoree', r.honoree_name, 'guests', r.guests, 'stage', r.stage,
        'amount_cents', r.amount_cents, 'note', r.note, 'created_at', r.created_at) order by r.created_at)
        from public.party_requests r left join public.events e on e.id = r.event_id where r.user_id = uid), '[]'),
    'passes_made', coalesce((select jsonb_agg(jsonb_build_object('label', p.label, 'event', e.title, 'event_date', e.event_date, 'kind', p.kind, 'qty', p.qty, 'status', p.status, 'created_at', p.created_at) order by p.created_at)
        from public.ticket_passes p left join public.events e on e.id = p.event_id where p.created_by = uid), '[]'),
    'passes_claimed', coalesce((select jsonb_agg(jsonb_build_object('pass', p.label, 'event', e.title, 'event_date', e.event_date, 'claimed_name', l.claimed_name, 'claimed_at', l.claimed_at) order by l.claimed_at)
        from public.ticket_pass_links l join public.ticket_passes p on p.id = l.pass_id left join public.events e on e.id = p.event_id where l.claimed_by = uid), '[]'),
    'events_posted', coalesce((select jsonb_agg(jsonb_build_object('title', e.title, 'event_date', e.event_date, 'venue', e.venue) order by e.event_date) from public.events e where e.owner_id = uid), '[]'),
    'follows', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'name', f.target_name, 'since', f.created_at) order by f.created_at) from public.user_follows f where f.user_id = uid), '[]'),
    'badges', coalesce((select jsonb_agg(jsonb_build_object('label', b.label, 'kind', b.kind) order by b.sort) from public.user_badges b where b.user_id = uid), '[]'),
    'venues_managed', coalesce((select jsonb_agg(public.he_venue_json(v) order by v.name) from public.venues v join public.venue_managers m on m.venue_id = v.id and m.user_id = uid), '[]'),
    'pages_managed', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'handle', p.handle) order by p.name) from public.people p
        where p.auth_user_id = uid or exists (select 1 from public.person_managers m where m.person_id = p.id and m.user_id = uid)), '[]'));
end $$;

-- ───────────── 7. grants ─────────────
revoke all on function public.he_can_manage_venue(uuid), public.he_venue_clean(jsonb), public.he_venue_json(public.venues), public.venue_page_search(text),
  public.request_venue_claim(uuid, jsonb, text, text), public.my_venues(), public.venue_update(uuid, jsonb), public.guest_cards(text, uuid),
  public.he_account_blockers(uuid), public.account_delete_check(), public.release_my_page(text, uuid), public.account_anonymize(uuid), public.my_data_export(),
  public.admin_list_role_requests(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.venue_page_search(text), public.request_venue_claim(uuid, jsonb, text, text), public.my_venues(), public.venue_update(uuid, jsonb),
  public.guest_cards(text, uuid), public.account_delete_check(), public.release_my_page(text, uuid), public.my_data_export(),
  public.admin_list_role_requests(text, integer, integer), public.he_venue_clean(jsonb)
  to authenticated, service_role;
grant execute on function public.he_can_manage_venue(uuid), public.he_venue_json(public.venues), public.he_account_blockers(uuid), public.account_anonymize(uuid) to service_role;
