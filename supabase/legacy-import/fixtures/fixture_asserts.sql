\set ON_ERROR_STOP on
do $$
declare n int;
begin
  -- people from artists: 1+2 merged by IG handle (aliases keep "Kay Slay"), 3 and 4 stay separate (different handles)
  assert (select count(*) from people where legacy_id like 'artists:%') = 6, 'artists -> 6 people (7 rows, one merge): ' || (select count(*) from people where legacy_id like 'artists:%');
  assert (select legacy_ids from people where legacy_id = 'artists:1') = array['artists:2'];
  assert (select aliases from people where legacy_id = 'artists:1') = array['Kay Slay'] and (select instagram_handle from people where legacy_id='artists:1') = 'djkayslay';
  assert (select count(*) from legacy.map_people) = 7, 'map has all 7 legacy keys';
  assert (select person_id from legacy.map_people where legacy_key = 'artists:2') = (select id from people where legacy_id = 'artists:1');
  assert (select roles from people where legacy_id = 'artists:5') @> array['promoter'];
  assert (select roles from people where legacy_id = 'artists:7') @> array['host'];  -- also promoter after part 2 (events.promoter = 'Sunny Host')
  assert (select entertainer_types from people where legacy_id = 'artists:1') = array['DJ'];
  assert (select verified from people where legacy_id = 'artists:1');
  assert (select bio from people where legacy_id = 'artists:6') = E'line1\nline2';
  -- venues: 1+2 same normalized address -> merged
  assert (select count(*) from venues where legacy_id like 'venues:%') = 3, 'venues merged by address';
  assert (select aliases from venues where legacy_id = 'venues:1') = array['The Nokia'];
  assert (select timezone from venues where legacy_id = 'venues:1') = 'America/New_York' and (select address from venues where legacy_id='venues:1') = '123 Main Street';
  assert (select lat from venues where legacy_id = 'venues:3') is null, 'junk lat -> null, not an abort';
  assert (select person_id from legacy.map_people where legacy_key = 'artists:1') is not null;
  -- event_people from event_artists (row for event 99 has no event -> skipped; row 2 duplicates row 1 after the merge)
  assert (select count(*) from event_people where source = 'legacy_event_artists') = 4, 'event_artists linked: ' || (select count(*) from event_people where source = 'legacy_event_artists');
  -- Kay Slay appears twice on event 1 (artists 1 and 2 are the same person, same role) -> one row
  assert (select count(*) from event_people ep join events e on e.id = ep.event_id join people p on p.id = ep.person_id where e.legacy_id = '1' and p.legacy_id = 'artists:1') = 1;
  -- corrections
  assert (select count(*) from flyer_corrections where legacy_id like 'flyer_corrections:%') = 2;
  assert (select corrected_value from flyer_corrections where legacy_id = 'flyer_corrections:1') = 'Club Nokia';
  -- events -> venue_id: event 1 via legacy venueId; event 3 via venueId; event 1's flyer text "Club Nokai" irrelevant
  assert (select venue_id from events where legacy_id = '1') = (select id from venues where legacy_id = 'venues:1');
  assert (select venue_id from events where legacy_id = '3') = (select id from venues where legacy_id = 'venues:3');
  assert (select venue_id from events where legacy_id = '4') is null, 'unknown venue stays unlinked';
  -- text people. Known limitation: "Earth, Wind & Fire" is split into 3 names unless the act already exists in people (test only checks the rest)
  assert (select count(*) from people where normalized_name = 'dj mike') = 2, 'no third DJ Mike created for the ambiguous text name';
  assert exists (select 1 from legacy.text_review where raw_name = 'DJ Mike'), 'ambiguous name logged for review';
  assert exists (select 1 from people where source = 'legacy_text' and normalized_name = 'newcomer mc');
  assert exists (select 1 from people where source = 'legacy_text' and normalized_name = 'dj zed');
  assert exists (select 1 from people where source = 'legacy_text' and normalized_name = 'solo artist');
  assert exists (select 1 from people where source = 'legacy_text' and normalized_name = 'other promo');
  assert not exists (select 1 from people where normalized_name = 'tba'), 'TBA ignored';
  assert (select count(*) from people where normalized_name = 'beyonce') = 1, 'Beyoncé from JSON array linked to the legacy artist, not duplicated';
  assert (select count(*) from people where normalized_name = 'dj kay slay') = 1, 'Kay Slay from text linked to legacy person';
  assert exists (select 1 from event_people ep join events e on e.id = ep.event_id join people p on p.id = ep.person_id
                 where e.legacy_id = '1' and p.normalized_name = 'dj zed' and ep.role = 'entertainer' and ep.billing_order = 3);
  assert exists (select 1 from event_people ep join events e on e.id = ep.event_id join people p on p.id = ep.person_id
                 where e.legacy_id = '4' and p.normalized_name = 'mystery promo' and ep.role = 'promoter');
end $$;
select 'LEGACY IMPORT ASSERTS PASSED' as result;
