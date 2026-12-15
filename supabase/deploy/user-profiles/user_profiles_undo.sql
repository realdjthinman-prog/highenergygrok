-- Undo for 20270109000000_user_profiles.sql (supabase/deploy/user-profiles/user_profiles.sql). Idempotent.
-- Puts back the functions exactly as they were on production before (read from the live project on Dec 15, 2026), then drops what the update added.
-- Data it removes: every profile row, the genre list, DJ roles and DJ requests, the claim columns, people.handle, and profile-picture flags
-- (content_flags rows whose subject is not 'event'). People rows a DJ approval created or linked stay (they are ordinary /dj pages).
begin;

-- functions back to their production versions
CREATE OR REPLACE FUNCTION public.he_role_request_json(r role_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case when r.id is null then null else jsonb_build_object('id', r.id, 'role', r.role, 'ig_handle', r.ig_handle, 'note', r.note,
    'status', r.status, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'review_note', r.review_note) end
$function$
;

CREATE OR REPLACE FUNCTION public.admin_review_role_request(p_request_id uuid, p_decision text, p_review_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id uuid, p_role text, p_grant boolean DEFAULT true, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_find_users(p_query text)
 RETURNS TABLE(user_id uuid, email text, name text, is_admin boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text;
begin
  perform public.he_require_admin();
  if q is null or length(q) < 2 then return; end if;
  pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select u.id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = u.id order by p.name limit 1),
           exists (select 1 from public.app_admins a where a.user_id = u.id)
      from auth.users u
     where u.email ilike pat or exists (select 1 from public.people p where p.auth_user_id = u.id and p.name ilike pat)
     order by u.email limit 20;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_search_users(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 20)
 RETURNS TABLE(user_id uuid, email text, name text, is_admin boolean, status text, reason text, status_set_at timestamp with time zone, created_at timestamp with time zone, events_total integer, events_pending integer, events_approved integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare q text := nullif(btrim(coalesce(p_query, '')), ''); pat text; st text := lower(nullif(btrim(coalesce(p_status, '')), '')); lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  perform public.he_require_admin();
  if st is not null and st not in ('active', 'restricted', 'banned') then
    raise exception 'Status must be active, restricted or banned' using errcode = '22023', detail = 'bad_status';
  end if;
  if q is not null and length(q) < 2 then return; end if;
  if q is not null then pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  return query
    select u.id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = u.id order by p.name limit 1),
           exists (select 1 from public.app_admins a where a.user_id = u.id),
           coalesce(r.status, 'active'), r.reason, r.set_at, u.created_at,
           (select count(*)::integer from public.events e where e.owner_id = u.id),
           (select count(*)::integer from public.events e where e.owner_id = u.id and e.moderation_status = 'pending'),
           (select count(*)::integer from public.events e where e.owner_id = u.id and e.moderation_status = 'approved')
      from auth.users u left join public.user_restrictions r on r.user_id = u.id
     where (q is null or u.email ilike pat or exists (select 1 from public.people p where p.auth_user_id = u.id and p.name ilike pat))
       and (st is null or coalesce(r.status, 'active') = st)
     order by (case when q is null and st is null then u.created_at end) desc nulls last, r.set_at desc nulls last, u.email
     limit lim;
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_list_events(p_query text DEFAULT NULL::text, p_day date DEFAULT NULL::date, p_filter text DEFAULT 'all'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
                     || jsonb_build_object('owner_email', u.email) as j, b.event_date::text as d, b.id
              from base b left join auth.users u on u.id = b.owner_id
             order by b.event_date desc nulls last, b.id limit lim offset off) x), '[]'::jsonb)
    into total, rows;
  return jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_list_pending_events(p_status text DEFAULT 'pending'::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(event_id uuid, title text, event_day date, venue text, description text, flyer_url text, flyer_media_type text, moderation_status text, moderation_reason text, created_at timestamp with time zone, owner_id uuid, owner_email text, owner_name text, owner_status text, owner_events_total integer, owner_events_approved integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s text := lower(coalesce(nullif(btrim(p_status), ''), 'pending'));
begin
  perform public.he_require_admin();
  if s not in ('pending', 'rejected', 'all') then raise exception 'status must be pending, rejected or all' using errcode = '22023', detail = 'bad_status'; end if;
  return query
    select e.id, e.title::text, public.he_event_day(e.event_date), e.venue::text, e.description::text, e.flyer_url::text, e.flyer_media_type::text,
           e.moderation_status, e.moderation_reason, e.created_at, e.owner_id, u.email::text,
           (select p.name from public.people p where p.auth_user_id = e.owner_id order by p.name limit 1),
           public.he_user_status(e.owner_id),
           (select count(*)::integer from public.events x where x.owner_id = e.owner_id),
           (select count(*)::integer from public.events x where x.owner_id = e.owner_id and x.moderation_status = 'approved')
      from public.events e left join auth.users u on u.id = e.owner_id
     where e.removed_at is null
       and (case s when 'all' then e.moderation_status <> 'approved' else e.moderation_status = s end)
     order by e.created_at, e.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_review_flag(p_flag_id uuid, p_action text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$
;

drop function if exists public.admin_list_role_requests(text, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_list_role_requests(p_status text DEFAULT 'pending'::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, user_id uuid, email text, name text, role text, ig_handle text, note text, status text, created_at timestamp with time zone, reviewed_by uuid, reviewer_email text, reviewed_at timestamp with time zone, review_note text, current_roles text[], events_posted integer, earlier_requests integer)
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
end $function$
;

drop function if exists public.admin_list_flags(text, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_list_flags(p_status text DEFAULT 'open'::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, source text, severity text, status text, created_at timestamp with time zone, categories jsonb, reason text, event_id uuid, event_title text, event_date timestamp with time zone, flyer_url text, event_hidden boolean, event_removed boolean, user_id uuid, user_email text, user_name text, strikes integer, suspended boolean, reports integer, reviewed_at timestamp with time zone, review_note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end $function$
;

revoke all on function public.admin_list_role_requests(text, integer, integer), public.admin_list_flags(text, integer, integer) from public, anon;
grant execute on function public.admin_list_role_requests(text, integer, integer), public.admin_list_flags(text, integer, integer) to authenticated, service_role;

-- new functions
drop function if exists public.request_dj_role(text, uuid, text, text);
drop function if exists public.dj_page_search(text);
drop function if exists public.profile_cards_for(uuid[]);
drop function if exists public.profile_set_avatar(uuid, text, text, jsonb, text);
drop function if exists public.save_my_profile(jsonb);
drop function if exists public.my_profile();
drop function if exists public.he_profile_json(uuid);
drop function if exists public.he_user_avatar(uuid);
drop function if exists public.he_user_display_name(uuid);
drop function if exists public.he_user_contact(uuid);
drop function if exists public.he_free_handle(text, uuid);
drop function if exists public.he_slugify(text);

-- content_flags.subject (profile-picture flags go with it)
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'content_flags' and column_name = 'subject') then
    execute 'delete from public.content_flags where subject <> ''event''';
  end if;
end $$;
alter table public.content_flags drop constraint if exists content_flags_subject_check;
alter table public.content_flags drop column if exists subject;

-- people.handle
drop index if exists public.people_handle_key;
alter table public.people drop constraint if exists people_handle_check;
alter table public.people drop column if exists handle;

-- roles: no more 'dj'
delete from public.user_roles where role = 'dj';
delete from public.role_requests where role = 'dj';
alter table public.role_requests drop constraint if exists role_requests_new_name_check;
alter table public.role_requests drop column if exists new_name;
alter table public.role_requests drop column if exists person_id;
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check check (role in ('promoter', 'venue'));
alter table public.role_requests drop constraint if exists role_requests_role_check;
alter table public.role_requests add constraint role_requests_role_check check (role in ('promoter', 'venue'));

drop table if exists public.profiles;
drop table if exists public.genre_options;
commit;
