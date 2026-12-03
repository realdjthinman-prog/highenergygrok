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
  -- ── events (15) ──
  assert (select count(*) from events where legacy_id is not null) = 6, 'six events imported';
  assert (select count(*) from events where legacy_id is not null and legacy_extra::text like '%1234%') = 0 and not exists (select 1 from legacy.raw where data::text like '%1234%'), 'scanner_pin never copied';
  -- event 1: flyer path -> old-site URL, times parsed, tz from venue, UTC instants, ticketing downgraded, city/state from venue, genres deduped
  assert (select flyer_url from events where legacy_id = '1') = 'https://highenergy.app/storage/flyers/a.jpg';
  assert (select flyer_original_url from events where legacy_id = '1') = '/storage/flyers/a.jpg';
  assert (select start_time from events where legacy_id = '1') = '21:00' and (select end_time from events where legacy_id = '1') = '02:00';
  assert (select event_tz from events where legacy_id = '1') = 'America/New_York';
  assert (select starts_at from events where legacy_id = '1') = timestamptz '2026-01-02 02:00+00', 'starts_at 9pm EST = 02:00Z: ' || (select starts_at::text from events where legacy_id = '1');
  assert (select ends_at from events where legacy_id = '1') = timestamptz '2026-01-02 07:00+00', 'ends_at 2am next day';
  assert (select event_date from events where legacy_id = '1') = date '2026-01-01';
  assert (select ticketing_mode from events where legacy_id = '1') = 'display' and (select legacy_extra->>'legacy_ticketing_mode' from events where legacy_id = '1') = 'in_app';
  assert (select city || '/' || state from events where legacy_id = '1') = 'Atlanta/GA';
  assert (select genre_tags from events where legacy_id = '1') = array['afrobeats','dancehall'];
  assert (select performers from events where legacy_id = '1') = '[{"name": "DJ Kay Slay"}, {"name": "Newcomer MC"}, {"name": "DJ Zed"}]'::jsonb, 'performers jsonb: ' || (select performers::text from events where legacy_id = '1');
  assert (select ticket_pricing_tiers from events where legacy_id = '1') = '[{"label": "GA", "price": 20}]'::jsonb;
  assert not (select needs_review from events where legacy_id = '1'), 'event 1 is clean';
  assert (select created_at from events where legacy_id = '1') = timestamp '2026-01-01 10:00' ;
  -- event 2: no start time -> null (not flagged), /objects path, JSON-array performers
  assert (select start_time from events where legacy_id = '2') is null and (select starts_at from events where legacy_id = '2') is null;
  assert (select import_notes from events where legacy_id = '2') @> array['no_start_time','no_legacy_venue_id'];
  assert (select performers->0->>'name' from events where legacy_id = '2') = 'Beyoncé', 'json-escaped performer name';
  assert (select flyer_url from events where legacy_id = '2') = 'https://highenergy.app/objects/uploads/11111111-2222-3333-4444-555555555555';
  -- event 3: TBD time, 2001 date, dead dev host rewritten, hidden, venue tz default not needed (venue 3 has none -> default)
  assert (select needs_review from events where legacy_id = '3') and (select import_notes from events where legacy_id = '3') @> array['start_time_unparseable','date_out_of_range','tz_default'] and (select import_notes::text from events where legacy_id = '3') like '%flyer_dev_host%';
  assert (select flyer_url from events where legacy_id = '3') = 'https://highenergy.app/objects/uploads/abc' and (select is_hidden from events where legacy_id = '3');
  assert (select event_tz from events where legacy_id = '3') = 'America/Detroit';
  -- event 4: gs:// rewrite + flag, overnight end
  assert (select flyer_url from events where legacy_id = '4') = 'https://storage.googleapis.com/my-bucket/flyers/z.png' and (select needs_review from events where legacy_id = '4');
  assert (select ends_at - starts_at from events where legacy_id = '4') = interval '6 hours', 'overnight end = +1 day';
  -- event 5: signed URL kept as is but flagged for review; event 6: no flyer
  assert (select flyer_url from events where legacy_id = '5') like '%X-Goog-Signature%' and (select needs_review from events where legacy_id = '5');
  assert (select import_notes from events where legacy_id = '6') @> array['flyer_missing'] and (select flyer_url from events where legacy_id = '6') is null;
  -- media: the row for a missing event is skipped; urls normalized
  assert (select count(*) from event_media) = 2, 'two media rows (third has no event)';
  assert (select url from event_media where legacy_id = 'event_media:m1') = 'https://highenergy.app/objects/uploads/m1.mp4' and (select status from event_media where legacy_id = 'event_media:m2') = 'pending';
  -- ── links (16) ──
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
