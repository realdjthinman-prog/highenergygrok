-- Loads the old site's events AS THEY WERE (recurringGroupId, parent id, created_at, hidden flag kept) with the
-- series trigger off, to run the generated-copy report on the real backup. Same prerequisites as eval_run.sql.
select set_config('he.series_auto', 'off', false);
truncate public.event_people, public.events, public.people, public.venues, public.event_series cascade;
insert into public.venues (id, name, address) select id::uuid, name, address from legacy.venues where id ~* '^[0-9a-f-]{36}$';
insert into public.people (id, name, normalized_name)
select id::uuid, coalesce(nullif(display_name, ''), split_part(email, '@', 1)), lower(coalesce(nullif(display_name, ''), split_part(email, '@', 1)))
  from legacy.users where id ~* '^[0-9a-f-]{36}$';
insert into public.events (id, title, description, flyer_url, venue, venue_address, event_date, start_time, end_time,
                           promoter, performers, status, is_hidden, venue_id, legacy_id, parent_legacy_id, recurring_group_id,
                           is_recurring, recurring_frequency, created_at)
select r.id::uuid, r.title, r.description, r.flyer_url, r.venue, r.venue_address, (r.date::timestamp at time zone 'UTC'),
       nullif(r.start_time, ''), nullif(r.end_time, ''), nullif(r.promoter, ''), nullif(r.performers, ''), r.status,
       coalesce(r.is_hidden = 't', false), (select v.id from public.venues v where v.id::text = r.venue_id), r.id,
       nullif(r.parent_event_id, ''), nullif(r.recurring_group_id, ''), coalesce(r.is_recurring = 't', false),
       nullif(r.recurring_frequency, ''), r.created_at::timestamp at time zone 'UTC'
  from legacy.events r;
insert into public.event_people (event_id, person_id, role)
select p.event_id::uuid, p.user_id::uuid, case p.role when 'server_host' then 'host' else p.role end
  from legacy.event_participants p join public.people pp on pp.id::text = p.user_id join public.events e on e.id::text = p.event_id
 where p.role in ('promoter', 'server_host', 'entertainer');
do $$ declare g text; begin
  for g in select distinct recurring_group_id from public.events where recurring_group_id is not null loop perform public.he_series_upsert(g); end loop;
end $$;
