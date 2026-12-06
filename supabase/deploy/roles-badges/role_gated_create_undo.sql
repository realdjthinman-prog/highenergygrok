-- Undo 20261217000000_role_gated_create.sql. Safe to re-run.
-- Puts event creation back to "any signed-in user", restores the plain he_flyers_insert policy (own u/<uid>/ folder only) and
-- DROPS user_roles, role_requests, user_badges and badge_blocklist (every granted role, request and badge is lost:
-- export them first if you may re-apply: select * from public.user_roles; select * from public.role_requests; ...).
-- Events, owners and the audit log rows written by the role RPCs are kept.
drop trigger if exists he_events_require_creator on public.events;
do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists he_flyers_insert on storage.objects';
  execute $p$create policy he_flyers_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'flyers' and (storage.foldername(name))[1] = 'u' and (storage.foldername(name))[2] = auth.uid()::text)$p$;
end $$;
drop function if exists public.my_access();
drop function if exists public.request_role(text, text, text);
drop function if exists public.cancel_role_request(uuid);
drop function if exists public.admin_list_role_requests(text, int, int);
drop function if exists public.admin_review_role_request(uuid, text, text);
drop function if exists public.admin_set_user_role(uuid, text, boolean, text);
drop function if exists public.set_my_badges(jsonb);
drop function if exists public.my_badges();
drop function if exists public.badges_for_user(uuid);
drop function if exists public.badges_for_users(uuid[]);
drop function if exists public.public_roles_for_people(uuid[]);
drop function if exists public.he_public_badges(uuid);
drop function if exists public.he_public_roles(uuid);
drop function if exists public.he_events_require_creator();
drop function if exists public.he_require_creator();
drop function if exists public.he_may_analyse(uuid);
drop function if exists public.he_can_create(uuid);
drop function if exists public.he_role_request_json(public.role_requests);
drop function if exists public.he_clean_ig_handle(text);
drop table if exists public.user_badges cascade;
drop function if exists public.he_user_badges_check();
drop function if exists public.he_badge_blocked(text);
drop function if exists public.he_badge_reserved();
drop function if exists public.he_badge_standard();
drop table if exists public.badge_blocklist cascade;
drop table if exists public.user_roles cascade;
drop table if exists public.role_requests cascade;
