-- Personal profile invites (Thinman's invite list): pre-created profiles by phone number + display name, personal /i/<code> links,
-- the "Hi <Name>, Thinman invites you to claim your profile" welcome, the gold VIP badge, and an optional coupled free ticket
-- (a real one-person promoter pass, kind 'person', due $0) e.g. New Year's Eve Ball at Club Caribbean.
-- NOT APPLIED to production by this branch. Safe to re-run (idempotent). Needs: user profiles phase 1 (public.profiles) and promoter passes.
-- Undo: supabase/deploy/profile-invites/profile_invites_undo.sql. Read-only check: supabase/deploy/profile-invites/check_profile_invites.sql.
--
--   public.profile_invites   one row per invited phone number (E.164, unique) with the display name Thinman chose, a random 10-char code,
--                            VIP flag, optional free event + the one-person pass link made for them. RLS on, no client access at all:
--                            only the SECURITY DEFINER functions below read or write it. Phone numbers are never returned to anon.
--   public.profiles.vip_badge  set when an invited person claims; my_profile() reports it (he_profile_json) so the profile page shows VIP.
--   Functions  get_profile_invite_preview (anon: name, inviter, VIP, free-ticket facts; never the phone),
--              get_my_pending_invite (signed in: the invite for MY confirmed phone number),
--              claim_my_profile_invite (signed in: claim by phone, set name + VIP, return the free ticket link),
--              admin_upsert_profile_invites / admin_list_profile_invites (admins only).

do $pre$ begin
  if to_regclass('public.profiles') is null then raise exception 'run the user profiles migration first'; end if;
  if to_regclass('public.ticket_pass_links') is null then raise exception 'run promoter passes first'; end if;
end $pre$;

-- ───────────── 1. table ─────────────
create table if not exists public.profile_invites (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique default public.tkt_rand62(10) check (code ~ '^[0-9A-Za-z]{8,16}$'),
  phone_e164      text not null unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  display_name    text not null check (length(btrim(display_name)) between 1 and 40),
  inviter_name    text not null default 'Thinman' check (length(btrim(inviter_name)) between 1 and 40),
  vip_badge       boolean not null default true,
  free_event_id   uuid references public.events(id) on delete set null,
  free_pass_id    uuid references public.ticket_passes(id) on delete set null,
  free_pass_token text check (free_pass_token is null or free_pass_token ~ '^[0-9A-Za-z]{32}$'),
  claimed_by      uuid references auth.users(id) on delete set null,
  claimed_at      timestamptz,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.profile_invites enable row level security;
revoke all on public.profile_invites from public, anon, authenticated;

alter table public.profiles add column if not exists vip_badge boolean not null default false;

-- ───────────── 2. helpers ─────────────
-- Any spelling -> E.164. 10 digits = US/Canada (+1); 11 digits starting with 1 = +1...; otherwise 8-15 digits with a country code.
create or replace function public.he_invite_phone(p text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) = 10 then d := '1' || d; end if;
  if length(d) < 8 or length(d) > 15 or d ~ '^0' then return null; end if;
  if left(d, 1) = '1' and d !~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$' then return null; end if;
  return '+' || d;
end $$;

-- The signed-in account's confirmed phone, as E.164 (auth.users.phone has no '+'). Null when the account has no confirmed phone.
create or replace function public.he_my_phone() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select public.he_invite_phone(u.phone) from auth.users u
   where u.id = auth.uid() and nullif(btrim(u.phone), '') is not null and u.phone_confirmed_at is not null
$$;

-- The free ticket facts for an invite (null when none). Includes the link path only when asked (the claimed owner).
create or replace function public.he_invite_ticket_json(i public.profile_invites, p_with_link boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when i.free_event_id is null then null else jsonb_build_object(
    'event_id', e.id, 'event_title', e.title, 'event_venue', e.venue, 'event_date', e.event_date,
    'open', l.id is not null and l.status = 'open' and p.status = 'open' and p.expires_at > now(),
    'claimed_by_me', l.id is not null and l.status = 'claimed' and l.claimed_by = auth.uid(),
    'path', case when p_with_link and l.token is not null then '/p/' || l.token end)
  end
  from public.events e
  left join public.ticket_pass_links l on l.token = i.free_pass_token
  left join public.ticket_passes p on p.id = l.pass_id
  where e.id = i.free_event_id
$$;

create or replace function public.he_invite_json(i public.profile_invites, p_with_link boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'code', i.code, 'display_name', i.display_name, 'inviter_name', i.inviter_name, 'vip_badge', i.vip_badge,
    'claimed', i.claimed_at is not null, 'claimed_by_me', i.claimed_by is not null and i.claimed_by = auth.uid(),
    'has_free_ticket', i.free_event_id is not null,
    'free_ticket', public.he_invite_ticket_json(i, p_with_link))
$$;

-- ───────────── 3. public preview (anon) ─────────────
-- Never returns the phone number, the claimer, or the ticket link.
create or replace function public.get_profile_invite_preview(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare i public.profile_invites; t jsonb;
begin
  if p_code is null or p_code !~ '^[0-9A-Za-z]{8,16}$' then return null; end if;
  select * into i from public.profile_invites where code = p_code;
  if not found then return null; end if;
  t := public.he_invite_ticket_json(i, false);
  return jsonb_build_object(
    'display_name', i.display_name, 'inviter_name', i.inviter_name, 'vip_badge', i.vip_badge, 'claimed', i.claimed_at is not null,
    'has_free_ticket', i.free_event_id is not null,
    'event_id', t->>'event_id', 'event_title', t->>'event_title', 'event_venue', t->>'event_venue', 'event_date', t->>'event_date');
end $$;

-- ───────────── 4. signed in ─────────────
-- The invite for my confirmed phone number (claimed or not), or null. The ticket link is included only once I claimed it.
create or replace function public.get_my_pending_invite() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare ph text; i public.profile_invites;
begin
  if auth.uid() is null then return null; end if;
  ph := public.he_my_phone();
  if ph is null then return null; end if;
  select * into i from public.profile_invites where phone_e164 = ph;
  if not found then return null; end if;
  if i.claimed_by is not null and i.claimed_by <> auth.uid() then return null; end if;
  return public.he_invite_json(i, i.claimed_by = auth.uid());
end $$;

-- Claim: ONLY the account whose confirmed phone number is the invited number (a forwarded /i/<code> link never lets another
-- number take the profile). p_code is optional and only used as a hint; the phone decides.
-- Name: p_display_name if given, else the profile's existing display name, else the invited name. VIP if the invite has it.
create or replace function public.claim_my_profile_invite(p_code text default null, p_display_name text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); ph text; i public.profile_invites; pr public.profiles; nm text; v text;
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
  return public.he_invite_json(i, true) || jsonb_build_object('profile', public.he_profile_json(uid));
end $$;

-- ───────────── 5. VIP in my profile ─────────────
create or replace function public.he_profile_json(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'exists', pr.user_id is not null,
    'display_name', pr.display_name, 'avatar_url', pr.avatar_url, 'avatar_status', pr.avatar_status,
    'city', pr.city, 'region', pr.region, 'country', pr.country, 'city_source', pr.city_source,
    'genres', to_jsonb(coalesce(pr.genres, '{}'::text[])), 'intent', pr.intent,
    'age_confirmed', pr.age_confirmed_at is not null, 'onboarded', pr.onboarded_at is not null, 'welcome_skips', coalesce(pr.welcome_skips, 0),
    'vip_badge', coalesce(pr.vip_badge, false),
    'dj_request', (select public.he_role_request_json(r) || jsonb_build_object('person_name', (select pp.name from public.people pp where pp.id = r.person_id))
                   from public.role_requests r where r.user_id = p_uid and r.role = 'dj' order by r.created_at desc limit 1),
    'dj_page', (select jsonb_build_object('person_id', p.id, 'name', p.name, 'handle', p.handle) from public.people p
                 where p.auth_user_id = p_uid order by (p.primary_type in ('dj', 'sound_system', 'artist')) desc nulls last, p.name limit 1),
    'is_dj', exists (select 1 from public.user_roles x where x.user_id = p_uid and x.role = 'dj'))
  from (select p_uid as uid) s left join public.profiles pr on pr.user_id = s.uid
$$;

-- ───────────── 6. admin ─────────────
-- p_rows: [{ "phone": "313...", "display_name": "Chosen Name", "vip_badge": true?, "free_event_id": uuid?, "inviter_name": "Thinman"? }]
-- Existing phone: updates the name / flags (keeps its code). free_event_id: makes ONE one-person free pass (kind 'person', $0 due) on the real
-- promoter-pass engine for that invite, once; the giveaway cap, capacity and tier limits of tkt_pass_create apply and roll the whole call back.
-- -> [{ phone_e164, display_name, code, path, vip_badge, free_ticket_path, claimed, ... }]
create or replace function public.admin_upsert_profile_invites(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb; ph text; nm text; i public.profile_invites; ev uuid; vip boolean; inv text; made jsonb; creator uuid; em text; tier text; out jsonb := '[]'::jsonb;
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
      'claimed', i.claimed_at is not null, 'claimed_at', i.claimed_at));
  end loop;
  return out;
end $$;

create or replace function public.admin_list_profile_invites() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not (public.he_is_admin() or current_setting('role', true) = 'service_role' or (session_user in ('postgres', 'supabase_admin') and coalesce(current_setting('role', true), 'none') in ('none', 'postgres'))) then
    raise exception 'Admins only' using errcode = '42501', detail = 'forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'phone_e164', i.phone_e164, 'display_name', i.display_name, 'code', i.code,
      'path', '/i/' || i.code, 'url', 'https://highenergy.app/i/' || i.code, 'vip_badge', i.vip_badge, 'inviter_name', i.inviter_name,
      'free_event_id', i.free_event_id, 'free_ticket_path', case when i.free_pass_token is not null then '/p/' || i.free_pass_token end,
      'ticket_claimed', exists (select 1 from public.ticket_pass_links l where l.token = i.free_pass_token and l.status = 'claimed'),
      'claimed', i.claimed_at is not null, 'claimed_at', i.claimed_at, 'created_at', i.created_at) order by i.created_at, i.display_name)
    from public.profile_invites i), '[]'::jsonb);
end $$;

-- ───────────── 7. grants ─────────────
revoke all on function public.he_invite_phone(text), public.he_my_phone(), public.he_invite_ticket_json(public.profile_invites, boolean),
  public.he_invite_json(public.profile_invites, boolean), public.get_profile_invite_preview(text), public.get_my_pending_invite(),
  public.claim_my_profile_invite(text, text), public.admin_upsert_profile_invites(jsonb), public.admin_list_profile_invites() from public, anon, authenticated;
grant execute on function public.get_profile_invite_preview(text) to anon, authenticated;
grant execute on function public.get_my_pending_invite(), public.claim_my_profile_invite(text, text) to authenticated;
grant execute on function public.admin_upsert_profile_invites(jsonb), public.admin_list_profile_invites() to authenticated, service_role;
