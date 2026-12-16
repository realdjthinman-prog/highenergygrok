-- Undo of user_profiles_phase2.sql (user profiles phase 2). Safe to run more than once. Puts back phase 1's versions of he_role_request_json,
-- admin_review_role_request and admin_list_role_requests, and removes everything phase 2 added. Venue claims (role_requests.venue_id /
-- new_venue) and venue manager links are dropped with their columns / table; venues created from a claim stay (they are ordinary venues).
-- party_requests.user_id goes back to ON DELETE CASCADE; it is made NOT NULL again only when no booking of a deleted account is kept.
drop function if exists public.guest_cards(text, uuid);
drop function if exists public.account_delete_check();
drop function if exists public.release_my_page(text, uuid);
drop function if exists public.account_anonymize(uuid);
drop function if exists public.my_data_export();
drop function if exists public.he_account_blockers(uuid);
drop function if exists public.venue_update(uuid, jsonb);
drop function if exists public.my_venues();
drop function if exists public.request_venue_claim(uuid, jsonb, text, text);
drop function if exists public.venue_page_search(text);
drop function if exists public.he_venue_json(public.venues);
drop function if exists public.he_venue_clean(jsonb);
drop function if exists public.he_can_manage_venue(uuid);

-- phase 1's versions
create or replace function public.he_role_request_json(r public.role_requests) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select case when r.id is null then null else jsonb_build_object('id', r.id, 'role', r.role, 'ig_handle', r.ig_handle, 'note', r.note,
    'status', r.status, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at, 'review_note', r.review_note,
    'person_id', r.person_id, 'new_name', r.new_name) end
$$;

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
revoke all on function public.admin_list_role_requests(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_role_requests(text, integer, integer) to authenticated, service_role;

alter table public.role_requests drop constraint if exists role_requests_new_venue_check;
alter table public.role_requests drop column if exists new_venue;
alter table public.role_requests drop column if exists venue_id;
drop table if exists public.venue_managers;

alter table public.party_requests drop constraint if exists party_requests_user_id_fkey;
alter table public.party_requests add constraint party_requests_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
do $$ begin
  if not exists (select 1 from public.party_requests where user_id is null) then
    alter table public.party_requests alter column user_id set not null;
  else
    raise notice 'party_requests.user_id stays nullable: % booking(s) of deleted accounts are kept', (select count(*) from public.party_requests where user_id is null);
  end if;
end $$;
