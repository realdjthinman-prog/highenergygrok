-- Read-only. Run BEFORE testing: confirms the matcher functions are installed and nothing was created from flyers yet.
-- Expected single row: functions_found = 2, venues_from_flyers = 0, people_from_flyers = 0
select
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('match_entities', 'publish_event')) as functions_found,
  (select count(*) from public.venues where source = 'flyer') as venues_from_flyers,
  (select count(*) from public.people where source = 'flyer') as people_from_flyers;
