-- These inserts stand in for publish_event, so arm auto-link and do not stamp legacy_id.
select set_config('he.series_auto', 'on', false);
-- Replays the old site's events through the matcher in upload order with the true series ids hidden.
--   PGOPTIONS='-c he.skip_copies=1'  skips the old site's script-generated copies (see below), i.e. replays only
--                                     events a person really uploaded - the only thing the new system will ever see.
-- Needs schema "legacy" (legacy_extract.py), eval_schema.sql and the series migration applied first.
truncate public.event_people, public.events, public.people, public.venues, public.event_series cascade;
insert into public.venues (id, name, address)
select id::uuid, name, address from legacy.venues where id ~* '^[0-9a-f-]{36}$';
insert into public.people (id, name, normalized_name)
select id::uuid, coalesce(nullif(display_name, ''), split_part(email, '@', 1)), lower(coalesce(nullif(display_name, ''), split_part(email, '@', 1)))
  from legacy.users where id ~* '^[0-9a-f-]{36}$';

-- old-site copy rule used only to build the "real uploads only" replay: cloned from a parent and sharing its flyer or description
create or replace view legacy.copies as
select c.id from legacy.events c join legacy.events p on p.id = c.parent_event_id
 where nullif(c.parent_event_id, '') is not null and (c.flyer_url = p.flyer_url or c.description = p.description);

do $$
declare r record; skip boolean := coalesce(current_setting('he.skip_copies', true), '') = '1';
begin
  for r in select * from legacy.events order by created_at::timestamp, date::timestamp, id loop
    if skip and exists (select 1 from legacy.copies where id = r.id) then continue; end if;
    insert into public.events (id, title, description, flyer_url, venue, venue_address, event_date, start_time, end_time,
                               promoter, performers, status, is_hidden, venue_id, parent_legacy_id, created_at)
    values (r.id::uuid, r.title, r.description, r.flyer_url, r.venue, r.venue_address, (r.date::timestamp at time zone 'UTC'),
            nullif(r.start_time, ''), nullif(r.end_time, ''), nullif(r.promoter, ''), nullif(r.performers, ''), r.status,
            false,    -- hiding is an admin action after the fact, not part of an upload
            (select v.id from public.venues v where v.id::text = r.venue_id), nullif(r.parent_event_id, ''),
            r.created_at::timestamp at time zone 'UTC');
    insert into public.event_people (event_id, person_id, role)
    select r.id::uuid, p.user_id::uuid, case p.role when 'server_host' then 'host' else p.role end
      from legacy.event_participants p join public.people pp on pp.id::text = p.user_id
     where p.event_id = r.id and p.role in ('promoter', 'server_host', 'entertainer');
    set constraints all immediate;   -- fire the deferred series trigger now, so later uploads see this one
    set constraints all deferred;
  end loop;
end $$;
