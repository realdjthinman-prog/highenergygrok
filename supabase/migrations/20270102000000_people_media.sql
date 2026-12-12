-- Entertainer / venue media for concept flyers (round 10 of PR #128). REPO ONLY until the owner OKs it in their own words.
--   people.logo_url            new: an entertainer's saved logo (people.image_url stays their photo; venues.logo_url already exists)
--   person_managers            new: who may manage an entertainer's media besides the entertainer (people.auth_user_id) and admins.
--                              Mirrors the original app's venue_managers idea; no client access (RLS on, no policies) - rows are
--                              added by admins in the SQL editor for now.
--   he_can_edit_person_media(person)        the entertainer themself, a manager, or an admin (he_is_admin(): a signed-in app_admins user)
--   admin_people_media(ids, venue)          admin read for the concept form: saved photo / logo + can_edit per person, the venue logo
--   set_person_media(person, kind, url)     overwrite a saved photo or logo; 'forbidden: ...' (42501) for anyone else -> kept on that flyer only
--   set_venue_logo(venue, url)              admins only
-- URLs must pass he_media_url_ok() (our flyers bucket or the R2 u/<uid>/ path). Undo: supabase/deploy/event-generation/people_media_undo.sql
alter table public.people add column if not exists logo_url text;

create table if not exists public.person_managers (
  person_id uuid not null references public.people(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (person_id, user_id)
);
alter table public.person_managers enable row level security;
revoke all on public.person_managers from public, anon, authenticated;

create or replace function public.he_can_edit_person_media(p_person uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (
       public.he_is_admin()
    or exists (select 1 from public.people p where p.id = p_person and p.auth_user_id = auth.uid())
    or exists (select 1 from public.person_managers m where m.person_id = p_person and m.user_id = auth.uid()))
$$;
revoke all on function public.he_can_edit_person_media(uuid) from public;
grant execute on function public.he_can_edit_person_media(uuid) to authenticated, service_role;

create or replace function public.admin_people_media(p_ids uuid[], p_venue uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'image_url', p.image_url, 'logo_url', p.logo_url,
                          'can_edit', public.he_can_edit_person_media(p.id)) order by u.ord)
                        from unnest(coalesce(p_ids, '{}')) with ordinality u(pid, ord) join public.people p on p.id = u.pid), '[]'::jsonb),
    'venue', (select jsonb_build_object('id', v.id, 'name', v.name, 'logo_url', v.logo_url) from public.venues v where v.id = p_venue));
end $$;
revoke all on function public.admin_people_media(uuid[], uuid) from public;
grant execute on function public.admin_people_media(uuid[], uuid) to authenticated, service_role;

create or replace function public.set_person_media(p_person uuid, p_kind text, p_url text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare r public.people;
begin
  if p_kind not in ('logo', 'photo') then raise exception 'validation: kind is logo or photo'; end if;
  if not exists (select 1 from public.people where id = p_person) then raise exception 'not_found: person'; end if;
  if not public.he_can_edit_person_media(p_person) then
    raise exception 'forbidden: only the entertainer, their manager or an admin can change this' using errcode = '42501';
  end if;
  if not public.he_media_url_ok(p_url) then raise exception 'validation: the picture must be stored in our media storage'; end if;
  if p_kind = 'logo' then update public.people set logo_url = p_url where id = p_person returning * into r;
  else update public.people set image_url = p_url where id = p_person returning * into r; end if;
  return jsonb_build_object('id', r.id, 'image_url', r.image_url, 'logo_url', r.logo_url);
end $$;
revoke all on function public.set_person_media(uuid, text, text) from public;
grant execute on function public.set_person_media(uuid, text, text) to authenticated, service_role;

create or replace function public.set_venue_logo(p_venue uuid, p_url text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.venues;
begin
  perform public.he_require_admin();
  if not public.he_media_url_ok(p_url) then raise exception 'validation: the picture must be stored in our media storage'; end if;
  update public.venues set logo_url = p_url where id = p_venue returning * into v;
  if v.id is null then raise exception 'not_found: venue'; end if;
  return jsonb_build_object('id', v.id, 'logo_url', v.logo_url);
end $$;
revoke all on function public.set_venue_logo(uuid, text) from public;
grant execute on function public.set_venue_logo(uuid, text) to authenticated, service_role;
