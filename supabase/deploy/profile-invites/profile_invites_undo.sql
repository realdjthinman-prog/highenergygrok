-- Undo for profile_invites.sql. Idempotent. Removes the invite table and its functions and puts he_profile_json back exactly as it was
-- on production (read from the live project on Dec 19, 2026). Drops profiles.vip_badge (the VIP flags go with it).
-- Free-ticket passes already made for invites stay as ordinary promoter passes (close them in the passes screens if unwanted).
begin;
drop function if exists public.admin_list_profile_invites();
drop function if exists public.admin_upsert_profile_invites(jsonb);
drop function if exists public.claim_my_profile_invite(text, text);
drop function if exists public.get_my_pending_invite();
drop function if exists public.get_profile_invite_preview(text);
drop function if exists public.he_invite_json(public.profile_invites, boolean);
drop function if exists public.he_invite_ticket_json(public.profile_invites, boolean);
drop function if exists public.he_my_phone();
drop function if exists public.he_invite_phone(text);
drop table if exists public.profile_invites;

CREATE OR REPLACE FUNCTION public.he_profile_json(p_uid uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$
;
alter table public.profiles drop column if exists vip_badge;
commit;
