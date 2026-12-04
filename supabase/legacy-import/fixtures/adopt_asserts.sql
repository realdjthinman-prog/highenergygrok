\set ON_ERROR_STOP on
do $$
declare kept uuid := '00000000-0000-4000-8000-0000000000e1';
begin
  -- 6 staged events: 1 adopted by slug, 1 adopted by title+date (Gala), 1 failed unique (event 5), 3 inserted (2 reslugged, 4, 6)
  assert (select count(*) from events where legacy_id in ('1','2','3','4','5','6')) = 5, 'five dump events present (event 5 skipped): ' || (select count(*) from events where legacy_id in ('1','2','3','4','5','6'));
  assert not exists (select 1 from events where legacy_id = '5'), 'event 5 was not inserted (unique event_date+title)';
  assert exists (select 1 from legacy.import_errors where stage = 'insert' and legacy_id = '5' and (coalesce(constraint_name,'') ilike '%event_date%' or coalesce(message,'') ilike '%event_date%' or coalesce(detail,'') ilike '%event_date%' or coalesce(message,'') ilike '%unique%')),
         'event 5 logged in import_errors: ' || (select coalesce(string_agg(coalesce(constraint_name,'') || ' ' || message, ' | '), 'none') from legacy.import_errors where stage = 'insert');
  assert exists (select 1 from legacy.import_errors where stage = 'run_report' and data->>'adopted' = '2' and data->>'adopted_by_slug' = '1' and data->>'adopted_by_title_date' = '1' and data->>'errors' = '1'),
         'run_report counts: ' || (select data::text from legacy.import_errors where stage = 'run_report' order by id desc limit 1);
  assert exists (select 1 from legacy.import_errors where stage = 'adopt_fallback' and legacy_id = '3' and message = 'matched_existing_by_title_date');

  -- adopt: same row, live data kept, flyer_original_url filled, note appended once
  assert (select id from events where legacy_id = '1') = kept, 'adopted event kept its live id';
  assert (select title from events where id = kept) = 'LIVE TITLE KEEP ME', 'live title left alone';
  assert (select flyer_url from events where id = kept) = 'https://example.com/keep-me.jpg', 'live flyer_url left alone';
  assert (select flyer_original_url from events where id = kept) = '/storage/flyers/a.jpg', 'flyer_original_url filled because it was null';
  assert (select import_notes from events where id = kept) = array['matched_existing_by_slug'], 'one adopt note, dump flags not written over the live row: ' || (select import_notes::text from events where id = kept);

  -- title+date fallback: Gala kept its live id, title and flyer
  assert (select id from events where legacy_id = '3') = '00000000-0000-4000-8000-0000000000e3', 'title+date adopted event kept its live id';
  assert (select title from events where legacy_id = '3') = 'Gala';
  assert (select flyer_url from events where legacy_id = '3') = 'https://example.com/gala-kept.jpg', 'live flyer_url left alone';
  assert (select slug from events where legacy_id = '3') = 'gala-LIVE-DIFFERENT', 'live slug left alone';
  assert (select import_notes from events where legacy_id = '3') = array['matched_existing_by_title_date'];
  assert (select venue_id from events where legacy_id = '3') = '00000000-0000-4000-8000-0000000000a2', '16 linked venue_id on the title+date adopted row';

  -- reslug: dump event 2 was inserted; the pre-existing row with the original slug is untouched
  assert (select slug from events where legacy_id = 'not-from-dump') = 'brunch-2026-01-02';
  assert (select title from events where legacy_id = '2') = 'Brunch';
  assert (select slug from events where legacy_id = '2') = 'brunch-2026-01-02-2', 'reslug suffix is -<legacy id>: ' || (select slug from events where legacy_id = '2');

  -- 16 linked the adopted row (same live id) to the he-migration venue and event_people
  assert (select venue_id from events where id = kept) = '00000000-0000-4000-8000-0000000000a1', '16 linked venue_id on the adopted row';
  assert (select event_id from event_people where legacy_participant_id = 'ep-1') = kept, '16 pointed event_people at the adopted live id';
  assert (select event_id from event_venue where legacy_event_id = '1') = kept;
  assert (select event_id from flyer_corrections where legacy_id = 'fc-1') = kept;
  -- media attached to the adopted event
  assert (select count(*) from event_media where event_id = kept) = 2;
end $$;
select 'ADOPT ASSERTS PASSED' as result;
