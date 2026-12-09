-- Undo content_flags.sql (20261222000000). Safe to run more than once. Puts back main's he_can_create and the social-import
-- submit_flyer wrapper; drops the moderation RPCs and tables (the flags, strikes, suspensions and agreements are deleted).
-- Events hidden for review stay hidden: unhide them first from My events > All events (admin) if you want them back.
-- Use it together with putting the web app (and, optionally, the analyse-flyer edge function) back.
do $$
begin
  if to_regprocedure('he_private.submit_flyer_paths(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null then
    drop function if exists public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb);
    alter function he_private.submit_flyer_paths(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) rename to submit_flyer;
    alter function he_private.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) set schema public;
    revoke all on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
    grant execute on function public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated, service_role;
  end if;
end $$;

-- main's he_can_create (20261217000000_role_gated_create.sql)
create or replace function public.he_can_create(p_uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then false
    when p_uid is distinct from auth.uid() and not public.he_session_is_admin() then false
    else exists (select 1 from public.app_admins a where a.user_id = p_uid)
      or exists (select 1 from public.user_roles r where r.user_id = p_uid and r.role in ('promoter', 'venue'))
  end
$$;

drop function if exists public.admin_set_posting(uuid, boolean, text);
drop function if exists public.admin_review_flag(uuid, text, text);
drop function if exists public.admin_list_flags(text, integer, integer);
drop function if exists public.report_event(uuid, text);
drop function if exists public.accept_content_rules();
drop function if exists public.my_content_standing();
drop function if exists public.he_record_flyer_read(uuid, jsonb, integer, text, uuid);
drop function if exists public.he_cf_auto_suspend(uuid);
drop function if exists public.he_cf_notify(uuid, text, uuid, text, text);
drop function if exists public.he_cf_suspended(uuid);
drop function if exists public.he_cf_strikes(uuid);
drop table if exists public.content_flags;
drop table if exists he_private.flyer_reads;
drop table if exists public.user_content_standing;
