-- Read-only. Run AFTER publishing a test flyer from the Create Event page: shows the newest event made in the app.
-- Expected single row: your test event's title, venue = the saved venue it was matched to (not blank),
-- people_linked = number of entertainers/hosts/promoters on the flyer, event_tz / starts_at filled like before,
-- and venues_from_flyers still 0 when the venue was matched (it goes up by 1 only when you chose "New venue").
select e.title, e.event_date, e.start_time, e.event_tz, e.starts_at,
       v.name as venue,
       (select count(*) from public.event_people ep where ep.event_id = e.id) as people_linked,
       (select count(*) from public.venues where source = 'flyer') as venues_from_flyers,
       (select count(*) from public.people where source = 'flyer') as people_from_flyers
  from public.events e
  left join public.venues v on v.id = e.venue_id
 where e.legacy_id is null
 order by e.created_at desc nulls last
 limit 1;
